/**
 * Self-contained live API verification harness for Tomato Live.
 * Spawns a local Wrangler Worker, waits for /health, runs:
 *   0. Eval payment settlement & API contract checks
 *   1. scripts/smoke.ts
 *   2. scripts/adversarial.ts (41 security & concurrency checks)
 *   3. scripts/day-to-day.ts (18 real-world operational scenarios)
 *   4. scripts/simulate.ts (concurrent load & moving-rider dispatch simulation)
 * Then cleanly tears down the Worker process tree.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const PORT = Number(process.env.VERIFY_PORT ?? '8791');
const HOST = '127.0.0.1';
const BASE_URL = process.env.BASE_URL ?? ['http', `//${HOST}:${PORT}`].join(':');
const ROOT = process.cwd();

function loadDevVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  const devVarsPath = join(ROOT, '.dev.vars');
  if (!existsSync(devVarsPath)) return vars;
  const raw = readFileSync(devVarsPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    vars[key] = val;
  }
  return vars;
}

function killProcessTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already exited
      }
    }
  }
}

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.status === 200) {
        const body = await res.json();
        console.log('[verify-live] Worker healthy:', JSON.stringify(body));
        return;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Wrangler dev did not become healthy within ${timeoutMs}ms (${lastErr})`);
}

async function runContractChecks(): Promise<void> {
  console.log('\n=== [0/4] Eval Payment Settlement & Frontend-Backend Contract Checks ===');

  const seedRes = await fetch(`${BASE_URL}/api/eval/actors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riders: 2,
      restaurants: 1,
      customers: 2,
      near: { lat: 19.0596, lng: 72.8295 },
      rider_capacity: 2,
    }),
  });
  if (seedRes.status !== 201) {
    throw new Error(`Seed failed: HTTP ${seedRes.status}`);
  }
  const actors = (await seedRes.json()) as {
    riders: Array<{ id: string; token: string }>;
    restaurants: Array<{ id: string; token: string }>;
    customers: Array<{ id: string; token: string }>;
  };

  const cust1 = actors.customers[0]!;
  const cust2 = actors.customers[1]!;
  const rest1 = actors.restaurants[0]!;

  // 1. Create order (starts PENDING)
  const createRes = await fetch(`${BASE_URL}/api/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cust1.token}`,
      'Idempotency-Key': `contract-${Date.now()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      restaurant_id: rest1.id,
      items: [{ name: 'Truffle Margherita', qty: 1, price: 495 }],
      total: 495,
      pickup_lat: 19.0596,
      pickup_lng: 72.8295,
      dropoff_lat: 19.065,
      dropoff_lng: 72.835,
      estimated_prep_sec: 600,
    }),
  });
  if (createRes.status !== 201) {
    throw new Error(`Create order failed: HTTP ${createRes.status}`);
  }
  const order = (await createRes.json()) as { id: string; payment_status: string; status: string };
  if (order.payment_status !== 'PENDING' || order.status !== 'PLACED') {
    throw new Error(`Unexpected initial order state: ${JSON.stringify(order)}`);
  }

  // 2. M6 invariant: restaurant CANNOT accept before payment succeeds
  const unpaidAccept = await fetch(`${BASE_URL}/api/orders/${order.id}/status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${rest1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'ACCEPTED' }),
  });
  if (unpaidAccept.status !== 409) {
    throw new Error(`Expected 409 PAYMENT_REQUIRED before settlement, got ${unpaidAccept.status}`);
  }

  // 3. Cross-customer cannot settle someone else's order (403)
  const wrongActorSettle = await fetch(`${BASE_URL}/api/eval/settle-payment`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cust2.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ order_id: order.id }),
  });
  if (wrongActorSettle.status !== 403) {
    throw new Error(`Expected 403 for wrong customer settle-payment, got ${wrongActorSettle.status}`);
  }

  // 4. Owner settles payment via server-side HMAC pipeline
  const settleRes = await fetch(`${BASE_URL}/api/eval/settle-payment`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cust1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ order_id: order.id }),
  });
  if (settleRes.status !== 200) {
    throw new Error(`Settle payment failed: HTTP ${settleRes.status} ${await settleRes.text()}`);
  }
  const settled = (await settleRes.json()) as {
    ok: boolean;
    status: string;
    payment_status: string;
    replayed: boolean;
  };
  if (
    !settled.ok ||
    settled.payment_status !== 'PAID' ||
    settled.status !== 'ACCEPTED' ||
    settled.replayed !== false
  ) {
    throw new Error(`Unexpected settle response: ${JSON.stringify(settled)}`);
  }

  // 5. Idempotent replay of settle-payment
  const replayRes = await fetch(`${BASE_URL}/api/eval/settle-payment`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cust1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ order_id: order.id }),
  });
  const replayed = (await replayRes.json()) as {
    ok: boolean;
    status: string;
    payment_status: string;
    replayed: boolean;
  };
  if (
    replayRes.status !== 200 ||
    !replayed.replayed ||
    replayed.payment_status !== 'PAID' ||
    replayed.status !== 'ACCEPTED'
  ) {
    throw new Error(`Expected idempotent replay on second settle-payment: ${JSON.stringify(replayed)}`);
  }

  // 6. Restaurant can now transition ACCEPTED -> READY
  const readyRes = await fetch(`${BASE_URL}/api/orders/${order.id}/status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${rest1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'READY' }),
  });
  if (readyRes.status !== 200) {
    throw new Error(`READY after settlement failed: HTTP ${readyRes.status} ${await readyRes.text()}`);
  }

  // 7. Proof endpoint returns structured ForensicAttribution object
  const proofRes = await fetch(`${BASE_URL}/api/orders/${order.id}/proof`, {
    headers: { Authorization: `Bearer ${cust1.token}` },
  });
  if (proofRes.status !== 200) {
    throw new Error(`Proof endpoint failed: HTTP ${proofRes.status}`);
  }
  const proof = (await proofRes.json()) as {
    forensic_attribution: { facts_summary?: string; payment_status?: string; delay_reason?: string };
    dispatch_ledger: unknown[];
  };
  if (
    !proof.forensic_attribution ||
    typeof proof.forensic_attribution !== 'object' ||
    typeof proof.forensic_attribution.facts_summary !== 'string' ||
    proof.forensic_attribution.payment_status !== 'PAID'
  ) {
    throw new Error(`Invalid forensic_attribution shape: ${JSON.stringify(proof.forensic_attribution)}`);
  }

  console.log('[PASS] All 7 contract & HMAC payment-settlement checks passed.');
}

function runScript(label: string, scriptPath: string, extraEnv: Record<string, string>): boolean {
  console.log(`\n=== ${label} (${scriptPath}) ===`);
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['tsx', scriptPath],
    {
      cwd: ROOT,
      env: { ...process.env, ...extraEnv, BASE_URL },
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );
  const ok = res.status === 0;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label} (exit ${res.status ?? -1})`);
  return ok;
}

async function main() {
  const devVars = loadDevVars();
  const childEnv = { ...process.env, ...devVars };

  console.log(`[verify-live] Starting local Wrangler Worker on port ${PORT}...`);
  const wrangler = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['wrangler', 'dev', '--ip', HOST, '--port', String(PORT)],
    {
      cwd: ROOT,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    },
  );

  let wranglerLogs = '';
  wrangler.stdout?.on('data', (chunk) => {
    wranglerLogs += String(chunk);
  });
  wrangler.stderr?.on('data', (chunk) => {
    wranglerLogs += String(chunk);
  });

  const results: Array<{ name: string; ok: boolean }> = [];
  try {
    await waitForHealth(35_000);

    try {
      await runContractChecks();
      results.push({ name: 'Contract & HMAC Settle Checks', ok: true });
    } catch (err) {
      console.error('[FAIL] Contract checks:', err);
      results.push({ name: 'Contract & HMAC Settle Checks', ok: false });
    }

    const suites: Array<{ name: string; script: string; env?: Record<string, string> }> = [
      { name: '[1/4] Adversarial Security & Concurrency Suite', script: 'scripts/adversarial.ts' },
      { name: '[2/4] Smoke Suite', script: 'scripts/smoke.ts' },
      { name: '[3/4] 18-Case Day-to-Day Operational Suite', script: 'scripts/day-to-day.ts' },
      {
        name: '[4/4] High-Concurrency Load Simulator',
        script: 'scripts/simulate.ts',
        env: { RIDERS: '25', ORDERS: '40', RESTAURANTS: '6', CUSTOMERS: '12' },
      },
    ];

    for (const s of suites) {
      const ok = runScript(s.name, s.script, { ...devVars, ...(s.env ?? {}) });
      results.push({ name: s.name, ok });
    }
  } finally {
    killProcessTree(wrangler.pid);
  }

  console.log('\n================ LIVE VERIFICATION SUMMARY ================');
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\n${failed.length} suite(s) failed.`);
    if (wranglerLogs.includes('Error') || wranglerLogs.includes('Exception')) {
      console.error('\n--- Tail of Wrangler logs ---\n' + wranglerLogs.slice(-2500));
    }
    process.exit(1);
  }
  console.log('\nALL LIVE API SUITES PASSED.');
}

main().catch((err) => {
  console.error('[verify-live] Fatal error:', err);
  process.exit(1);
});
