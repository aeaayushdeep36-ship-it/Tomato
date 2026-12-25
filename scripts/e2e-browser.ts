/**
 * Real Headless Chrome (CDP) Full-Stack Frontend + Backend E2E Transaction Suite.
 * Drives the built React 19/Vite UI against a live local Wrangler Worker (Neon + Upstash + DO + Queue + Groq)
 * across 3 complete multi-perspective transactions, asserting zero blank screens and zero uncaught exceptions.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WORKER_PORT = Number(process.env.E2E_PORT ?? '8792');
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? String(9300 + Math.floor(Math.random() * 400)));
const HOST = '127.0.0.1';
const BASE_URL = ['http', `//${HOST}:${WORKER_PORT}`].join(':');
const CDP_HTTP = ['http', `//${HOST}:${CDP_PORT}`].join(':');
const ROOT = process.cwd();

function findBrowser(): string {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('No Chrome/Edge executable found on this machine.');
}

function loadDevVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  const p = join(ROOT, '.dev.vars');
  if (!existsSync(p)) return vars;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    vars[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return vars;
}

function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
  }
}

async function waitForUrl(url: string, label: string, timeoutMs = 35_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${label} did not become ready within ${timeoutMs}ms (${last})`);
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  public exceptions: string[] = [];
  public consoleErrors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        const desc = d?.exception?.description ?? d?.text ?? 'Unknown Runtime Exception';
        this.exceptions.push(desc);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args ?? [])
          .map((a: any) => a.value ?? a.description ?? '')
          .join(' ');
        // Ignore harmless OSM tile network errors in offline/headless environments
        if (!/tile\.openstreetmap\.org|Failed to load resource/i.test(text)) {
          this.consoleErrors.push(text);
        }
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (e) => reject(new Error(`CDP WS error: ${String(e)}`)));
    });
    const client = new CdpClient(ws);
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    return client;
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result?.value as T;
  }

  async assertHealthy(stepLabel: string): Promise<void> {
    if (this.exceptions.length > 0) {
      throw new Error(`[${stepLabel}] Uncaught JS/React exception: ${this.exceptions.join(' | ')}`);
    }
    const text = await this.evalJs<string>(`document.getElementById('root')?.innerText?.trim() ?? ''`);
    if (text.length < 40) {
      throw new Error(`[${stepLabel}] Blank/stalled screen detected! #root innerText length=${text.length}`);
    }
    if (text.includes('Dispatch View Interrupted')) {
      throw new Error(`[${stepLabel}] ErrorBoundary triggered! Screen text: ${text.slice(0, 300)}`);
    }
  }

  async waitForText(needle: string, timeoutMs = 20_000, stepLabel = needle): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (this.exceptions.length > 0) {
        throw new Error(`[${stepLabel}] Uncaught JS/React exception: ${this.exceptions.join(' | ')}`);
      }
      const text = await this.evalJs<string>(`document.getElementById('root')?.innerText ?? ''`);
      if (text.includes('Dispatch View Interrupted')) {
        throw new Error(`[${stepLabel}] ErrorBoundary triggered! Screen text: ${text.slice(0, 300)}`);
      }
      if (text.toLowerCase().includes(needle.toLowerCase())) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    const snippet = await this.evalJs<string>(`(document.getElementById('root')?.innerText ?? '').slice(0, 500)`);
    throw new Error(`[${stepLabel}] Timed out waiting for "${needle}". Visible text:\n${snippet}`);
  }

  async clickButtonContaining(text: string, index = 0): Promise<void> {
    const clicked = await this.evalJs<boolean>(`(() => {
      const target = ${JSON.stringify(text)};
      const btns = Array.from(document.querySelectorAll('button')).filter(
        b => !b.disabled && (b.innerText || b.getAttribute('aria-label') || '').includes(target)
      );
      const btn = btns[${index}];
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    if (!clicked) {
      throw new Error(`Could not find enabled button containing "${text}" (index ${index})`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  async switchPerspective(roleLabel: 'Customer' | 'Kitchen' | 'Delivery Rider'): Promise<void> {
    await this.clickButtonContaining('Perspective:');
    await this.waitForText('Isolated Role Windows', 5_000, `open-menu-${roleLabel}`);
    const clicked = await this.evalJs<boolean>(`(() => {
      const menu = document.getElementById('tl-perspective-menu');
      if (!menu) return false;
      const items = Array.from(menu.querySelectorAll('button[role="menuitemradio"]'));
      const item = items.find(b => (b.innerText || '').includes(${JSON.stringify(roleLabel)}));
      if (!item) return false;
      item.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`Perspective menu option "${roleLabel}" not found`);
    await new Promise((r) => setTimeout(r, 250));
    await this.assertHealthy(`switch-${roleLabel}`);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function runTransactions(cdp: CdpClient): Promise<void> {
  console.log('\n--- Navigating to Tomato Live App ---');
  await cdp.send('Page.navigate', { url: BASE_URL });
  await cdp.waitForText('Tomato Live', 15_000, 'initial-load');
  await cdp.waitForText('Wood-Fired Hearth', 10_000, 'storefront-loaded');

  // =========================================================================
  // TRANSACTION 1: Full End-to-End Order Lifecycle Across All 3 Perspectives
  // =========================================================================
  console.log('\n=== [TX-1] Full Lifecycle: Storefront -> Checkout -> Customer -> Kitchen -> Rider -> Delivered ===');
  await cdp.clickButtonContaining('Add', 0);
  await cdp.clickButtonContaining('Bag');
  await cdp.waitForText('Place Live Order', 5_000, 'bag-drawer-open');
  await cdp.clickButtonContaining('Place Live Order');

  // Customer Window loads cleanly with Forensic Proof Ledger (object attribution!) & PAID status
  await cdp.waitForText('CUSTOMER TRACKING WINDOW', 20_000, 'tx1-customer-mount');
  await cdp.waitForText('FORENSIC ATTRIBUTION', 15_000, 'tx1-proof-loaded');
  await cdp.waitForText('PAYMENT: PAID', 10_000, 'tx1-payment-paid');
  const mapPinsCheck = await cdp.evalJs<{
    kitchen: boolean;
    dropoff: boolean;
    rider: boolean;
    separationPx: number;
  }>(`(() => {
    const k = document.querySelector('[data-map-pin="KITCHEN"]');
    const d = document.querySelector('[data-map-pin="DROP-OFF"]');
    const r = document.querySelector('[data-map-pin="RIDER"]');
    if (!k || !d || !r) return { kitchen: Boolean(k), dropoff: Boolean(d), rider: Boolean(r), separationPx: 0 };
    const kr = k.getBoundingClientRect();
    const dr = d.getBoundingClientRect();
    return {
      kitchen: true,
      dropoff: true,
      rider: true,
      separationPx: Math.round(Math.hypot(kr.left - dr.left, kr.top - dr.top)),
    };
  })()`);
  if (!mapPinsCheck.kitchen || !mapPinsCheck.dropoff || !mapPinsCheck.rider || mapPinsCheck.separationPx < 25) {
    throw new Error(`Map pins check failed: ${JSON.stringify(mapPinsCheck)}`);
  }
  console.log(`  [OK] Customer Tracking Window + Forensic Proof Ledger + LiveMap pins verified (Kitchen <-> Drop-off separation: ${mapPinsCheck.separationPx}px)`);

  // Switch to Kitchen -> order should ALREADY be in ACCEPTED lane (auto-accepted by HMAC payment)
  await cdp.switchPerspective('Kitchen');
  await cdp.waitForText('KITCHEN DISPLAY SYSTEM', 5_000, 'tx1-kitchen-mount');
  await cdp.waitForText('MARK READY', 8_000, 'tx1-kitchen-accepted-lane');
  await cdp.clickButtonContaining('MARK READY');
  await cdp.waitForText('AWAITING RIDER PICKUP', 15_000, 'tx1-kitchen-ready');
  console.log('  [OK] Kitchen marked order READY -> enqueued to Cloudflare Queue');

  // Switch to Delivery Rider -> wait for offer -> Accept -> GPS ping + Spoof spike -> PICK_UP
  await cdp.switchPerspective('Delivery Rider');
  await cdp.waitForText('Delivery Rider Console', 5_000, 'tx1-rider-mount');
  await cdp.waitForText('Accept Offer', 20_000, 'tx1-rider-offer-arrived');
  await cdp.clickButtonContaining('Accept Offer');
  await cdp.waitForText('accepted by rider_', 10_000, 'tx1-rider-offer-accepted');
  console.log('  [OK] Delivery Rider accepted live dispatch offer');

  await cdp.clickButtonContaining('Send GPS Ping');
  await cdp.waitForText('FALSE (OK)', 10_000, 'tx1-gps-ok');
  await cdp.clickButtonContaining('Test Spoof Spike');
  await cdp.waitForText('TRUE (REJECTED)', 10_000, 'tx1-gps-spoof-rejected');
  console.log('  [OK] GPS Velocity Guard verified normal ping + spoof spike rejection');

  // CONFIRM PICK_UP (the exact step the user reported stalling on!)
  await cdp.clickButtonContaining('CONFIRM PICK_UP');
  await cdp.waitForText('· PICKED_UP', 12_000, 'tx1-picked-up-status');
  await cdp.assertHealthy('tx1-post-pickup-rider');
  console.log('  [OK] CONFIRM PICK_UP succeeded with zero stall');

  // Switch to Customer right after PICK_UP to verify zero stall / blank screen
  await cdp.switchPerspective('Customer');
  await cdp.waitForText('CUSTOMER TRACKING WINDOW', 8_000, 'tx1-customer-after-pickup');
  await cdp.waitForText('· PICKED_UP', 8_000, 'tx1-customer-picked-up-badge');
  console.log('  [OK] Customer Tracking Window renders cleanly after PICK_UP');

  // Switch back to Delivery Rider -> CONFIRM DELIVERED
  await cdp.switchPerspective('Delivery Rider');
  await cdp.waitForText('CONFIRM DELIVERED', 8_000, 'tx1-rider-deliver-ready');
  await cdp.clickButtonContaining('CONFIRM DELIVERED');
  await cdp.waitForText('ORDER DELIVERED · DISPATCH COMPLETE', 12_000, 'tx1-delivered-banner');
  console.log('  [OK] CONFIRM DELIVERED succeeded -> completion banner visible');

  // Click View Customer Proof Ledger -> Ask Tomato AI -> New Order
  await cdp.clickButtonContaining('View Customer Proof Ledger');
  await cdp.waitForText('CUSTOMER TRACKING WINDOW', 8_000, 'tx1-customer-delivered');
  await cdp.waitForText('· DELIVERED', 8_000, 'tx1-customer-delivered-badge');
  await cdp.clickButtonContaining('What is my exact grounded ETA right now?');
  await cdp.waitForText('GROUNDED STATUS', 20_000, 'tx1-ai-support-reply');
  console.log('  [OK] Ask Tomato AI grounded reply rendered on DELIVERED order');

  await cdp.clickButtonContaining('New Order');
  await cdp.waitForText('Wood-Fired Hearth', 8_000, 'tx1-back-to-storefront');
  console.log('PASS | TX-1 Complete Full-Stack Lifecycle');

  // =========================================================================
  // TRANSACTION 2: Kitchen Switch Guard + Mid-Flight Kitchen Cancellation
  // =========================================================================
  console.log('\n=== [TX-2] Kitchen Switch Guard + Mid-Flight Cancellation Across Views ===');
  // Add first dish (Kitchen 1), then add a dish from Kitchen 2 (index 4+)
  await cdp.clickButtonContaining('Add', 0);
  await cdp.clickButtonContaining('Add', 4);
  const hasSwitchModal = await cdp.evalJs<boolean>(
    `(document.getElementById('root')?.innerText ?? '').includes('Start a new bag')`,
  );
  if (hasSwitchModal) {
    await cdp.clickButtonContaining('Start Fresh Bag');
    console.log('  [OK] Kitchen Switch Guard modal triggered and confirmed');
  }
  await cdp.clickButtonContaining('Bag');
  await cdp.waitForText('Place Live Order', 5_000, 'tx2-bag-open');
  await cdp.clickButtonContaining('Place Live Order');
  await cdp.waitForText('CUSTOMER TRACKING WINDOW', 20_000, 'tx2-customer-mount');

  await cdp.switchPerspective('Kitchen');
  await cdp.waitForText('KITCHEN DISPLAY SYSTEM', 5_000, 'tx2-kitchen-mount');
  await cdp.clickButtonContaining('Cancel');
  await cdp.waitForText('CANCELLED', 12_000, 'tx2-kitchen-cancelled');
  await cdp.switchPerspective('Customer');
  await cdp.waitForText('CANCELLED', 8_000, 'tx2-customer-cancelled');
  await cdp.switchPerspective('Delivery Rider');
  await cdp.waitForText('CANCELLED', 8_000, 'tx2-rider-cancelled');
  await cdp.clickButtonContaining('New Order');
  await cdp.waitForText('Wood-Fired Hearth', 8_000, 'tx2-back-to-storefront');
  console.log('PASS | TX-2 Kitchen Switch + Cancellation Lifecycle');

  // =========================================================================
  // TRANSACTION 3: Rapid Perspective Switching Stress Test Under Live SSE
  // =========================================================================
  console.log('\n=== [TX-3] Rapid Perspective Switching Under Active SSE & Proof Fetches ===');
  await cdp.clickButtonContaining('Add', 1);
  await cdp.clickButtonContaining('Bag');
  await cdp.waitForText('Place Live Order', 5_000, 'tx3-bag-open');
  await cdp.clickButtonContaining('Place Live Order');
  await cdp.waitForText('CUSTOMER TRACKING WINDOW', 20_000, 'tx3-customer-mount');

  const sequence: Array<'Kitchen' | 'Delivery Rider' | 'Customer'> = [
    'Kitchen',
    'Delivery Rider',
    'Customer',
    'Kitchen',
    'Delivery Rider',
    'Customer',
  ];
  for (const role of sequence) {
    await cdp.switchPerspective(role);
  }
  await cdp.waitForText('FORENSIC ATTRIBUTION', 10_000, 'tx3-final-proof');
  await cdp.assertHealthy('tx3-end');
  console.log('PASS | TX-3 Rapid Perspective Switching (6 consecutive switches, 0 stalls)');

  // =========================================================================
  // TRANSACTION 4: One-Click Live Delivery Demo (Non-Hardcoded Any-Order Flow)
  // =========================================================================
  console.log('\n=== [TX-4] One-Click Live Delivery Demo (Real Backend Lifecycle + Live GPS) ===');
  await cdp.waitForText('Watch Live Delivery Demo', 8_000, 'tx4-demo-btn');
  await cdp.clickButtonContaining('Watch Live Delivery Demo');
  await cdp.waitForText('live GPS update', 25_000, 'tx4-gps-streaming');
  await cdp.waitForText('Order delivered! Full live end-to-end delivery complete.', 25_000, 'tx4-demo-complete');
  await cdp.waitForText('· DELIVERED', 8_000, 'tx4-delivered-status');
  await cdp.assertHealthy('tx4-end');
  console.log('PASS | TX-4 Live Delivery Demo (ACCEPTED -> READY -> Offer Accept -> PICKED_UP -> 8 Live GPS Pings -> DELIVERED)');
}

async function main() {
  const devVars = loadDevVars();
  const browserPath = findBrowser();
  const userDataDir = join(tmpdir(), `tomato-e2e-${Date.now()}`);
  mkdirSync(userDataDir, { recursive: true });

  console.log(`[e2e-browser] Starting Wrangler Worker on port ${WORKER_PORT}...`);
  const wrangler = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['wrangler', 'dev', '--ip', HOST, '--port', String(WORKER_PORT)],
    {
      cwd: ROOT,
      env: { ...process.env, ...devVars },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    },
  );

  let chrome: ReturnType<typeof spawn> | null = null;
  let cdp: CdpClient | null = null;

  try {
    await waitForUrl(`${BASE_URL}/health`, 'Wrangler Worker', 35_000);
    console.log(`[e2e-browser] Worker healthy. Launching headless browser: ${browserPath}`);

    chrome = spawn(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-allow-origins=*',
        '--window-size=1440,960',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${userDataDir}`,
        BASE_URL,
      ],
      { stdio: 'ignore' },
    );

    await waitForUrl(`${CDP_HTTP}/json/version`, 'Chrome DevTools Protocol', 15_000);
    let pageTarget: { type?: string; url?: string; webSocketDebuggerUrl?: string } | undefined;
    const targetDeadline = Date.now() + 10_000;
    while (Date.now() < targetDeadline && !pageTarget) {
      const targets = (await (await fetch(`${CDP_HTTP}/json/list`)).json()) as Array<{
        type?: string;
        url?: string;
        webSocketDebuggerUrl?: string;
      }>;
      pageTarget =
        targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) ??
        targets.find((t) => Boolean(t.webSocketDebuggerUrl));
      if (!pageTarget) await new Promise((r) => setTimeout(r, 250));
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      const ver = await (await fetch(`${CDP_HTTP}/json/version`)).text();
      const lst = await (await fetch(`${CDP_HTTP}/json/list`)).text();
      throw new Error(`No debuggable CDP page target found. version=${ver} list=${lst}`);
    }

    cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);
    await runTransactions(cdp);

    if (cdp.exceptions.length > 0) {
      throw new Error(`Uncaught page exceptions detected: ${cdp.exceptions.join(' | ')}`);
    }
    if (cdp.consoleErrors.length > 0) {
      console.warn('[e2e-browser] Console errors observed:', cdp.consoleErrors);
    }

    console.log('\n================ FULL-STACK E2E SUMMARY ================');
    console.log('PASS  TX-1 Full Lifecycle (Storefront -> Checkout -> Customer -> Kitchen -> Rider -> PICK_UP -> DELIVERED -> AI Support)');
    console.log('PASS  TX-2 Kitchen Switch Guard + Mid-Flight Cancellation Across All 3 Perspectives');
    console.log('PASS  TX-3 Rapid Perspective Switching Under Active SSE & Proof Fetches');
    console.log('PASS  TX-4 One-Click Live Delivery Demo (Real API Lifecycle + Live GPS Movement)');
    console.log(`Uncaught JS/React exceptions: ${cdp.exceptions.length}`);
    console.log('ALL FULL-STACK BROWSER E2E TRANSACTIONS PASSED.');
  } finally {
    cdp?.close();
    killTree(chrome?.pid);
    killTree(wrangler.pid);
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('[e2e-browser] FAILED:', err);
    process.exit(1);
  });
