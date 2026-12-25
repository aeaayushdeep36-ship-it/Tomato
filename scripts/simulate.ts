/**
 * G2 Load & Concurrency Simulator: 200 orders + 100 moving riders.
 * Usage: BASE_URL=<your-deployment-url> npx tsx scripts/simulate.ts
 */
import { signWebhookPayload } from '../src/lib/crypto.ts';

const RAW_BASE_URL = process.env.BASE_URL;
if (!RAW_BASE_URL) {
  console.error('BASE_URL environment variable is required (e.g. your local wrangler dev or Workers URL).');
  process.exit(1);
}
const BASE_URL = RAW_BASE_URL.replace(/\/$/, '');
const NUM_RIDERS = Number(process.env.RIDERS ?? '100');
const NUM_ORDERS = Number(process.env.ORDERS ?? '200');
const NUM_RESTAURANTS = Number(process.env.RESTAURANTS ?? '15');
const NUM_CUSTOMERS = Number(process.env.CUSTOMERS ?? '40');
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
const CENTER = { lat: 19.2056, lng: 72.8698 };

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

async function run() {
  console.log(`Starting Tomato Live simulator against ${BASE_URL} (${NUM_ORDERS} orders, ${NUM_RIDERS} riders)...`);

  const seed = await api<{
    riders: Array<{ id: string; token: string; capacity: number }>;
    restaurants: Array<{ id: string; token: string }>;
    customers: Array<{ id: string; token: string }>;
  }>('/api/eval/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riders: NUM_RIDERS,
      restaurants: NUM_RESTAURANTS,
      customers: NUM_CUSTOMERS,
      near: CENTER,
      rider_capacity: 2,
    }),
  });

  if (seed.status !== 201) {
    throw new Error(`Actor seed failed (${seed.status}): ${JSON.stringify(seed.body)}`);
  }
  const { riders, restaurants, customers } = seed.body;
  console.log(`Seeded ${riders.length} riders, ${restaurants.length} restaurants, ${customers.length} customers.`);

  const riderCoords = new Map<string, { lat: number; lng: number }>();
  for (const r of riders) {
    riderCoords.set(r.id, {
      lat: CENTER.lat + (Math.random() - 0.5) * 0.02,
      lng: CENTER.lng + (Math.random() - 0.5) * 0.02,
    });
  }

  let running = true;
  const moveLoop = (async () => {
    while (running) {
      await Promise.all(
        riders.map((r) => {
          const pos = riderCoords.get(r.id)!;
          pos.lat += (Math.random() - 0.5) * 0.0005;
          pos.lng += (Math.random() - 0.5) * 0.0005;
          return api(`/api/riders/${r.id}/location`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${r.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(pos),
          });
        }),
      );
      await new Promise((r) => setTimeout(r, 5000));
    }
  })();

  const orderIds: string[] = [];
  for (let i = 0; i < NUM_ORDERS; i += 20) {
    const batch = Array.from({ length: Math.min(20, NUM_ORDERS - i) }, (_, idx) => i + idx);
    await Promise.all(
      batch.map(async (n) => {
        const cust = customers[n % customers.length]!;
        const rest = restaurants[n % restaurants.length]!;
        const idemKey = `sim-order-${Date.now()}-${n}`;

        const created = await api<{ id: string; total: number }>('/api/orders', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cust.token}`,
            'Idempotency-Key': idemKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            restaurant_id: rest.id,
            items: [{ name: 'Signature Bowl', qty: 1, price: 320 }],
          }),
        });
        if (created.status !== 201) return;
        const orderId = created.body.id;
        orderIds.push(orderId);

        const webhookPayload = JSON.stringify({
          id: `wh_sim_${orderId}`,
          type: 'payment.succeeded',
          data: { order_id: orderId, amount: created.body.total },
        });
        const sig = await signWebhookPayload(webhookPayload, WEBHOOK_SECRET);
        await api('/api/payments/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Signature': sig },
          body: webhookPayload,
        });

        const readyRes = await api(`/api/orders/${orderId}/status`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rest.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'READY' }),
        });
        if (readyRes.status !== 200) {
          console.error(`Order ${orderId} READY failed (${readyRes.status}):`, readyRes.body);
          return;
        }
      }),
    );
  }
  console.log(`Dispatched ${orderIds.length} READY orders. Polling & accepting offers...`);

  const orderToRider = new Map<string, string>();
  const riderLoad = new Map<string, number>();
  let doubleAssignments = 0;
  let capacityViolations = 0;

  for (let round = 0; round < 6; round++) {
    await new Promise((r) => setTimeout(r, 1500));
    await Promise.all(
      riders.map(async (r) => {
        const res = await api<{ offers: Array<{ offer_id: string; order_id: string }> }>(
          `/api/riders/${r.id}/offers`,
          { headers: { Authorization: `Bearer ${r.token}` } },
        );
        for (const offer of res.body.offers ?? []) {
          const acc = await api<{ ok?: boolean }>(`/api/riders/${r.id}/offers/${offer.offer_id}/accept`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${r.token}` },
          });
          if (acc.status === 200) {
            if (orderToRider.has(offer.order_id)) doubleAssignments++;
            orderToRider.set(offer.order_id, r.id);
            const nextLoad = (riderLoad.get(r.id) ?? 0) + 1;
            riderLoad.set(r.id, nextLoad);
            if (nextLoad > r.capacity) capacityViolations++;
          }
        }
      }),
    );
  }

  running = false;
  await moveLoop;

  console.log('--- Simulation Summary ---');
  console.log(`Orders created & READY: ${orderIds.length}`);
  console.log(`Orders assigned:        ${orderToRider.size}`);
  console.log(`Double assignments:     ${doubleAssignments}`);
  console.log(`Capacity violations:    ${capacityViolations}`);
  if (doubleAssignments > 0 || capacityViolations > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
