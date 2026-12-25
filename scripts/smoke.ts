/**
 * End-to-end live smoke test against a running Tomato Live server (local or deployed).
 * Usage: $env:BASE_URL="..."; npx tsx scripts/smoke.ts
 */
import { signWebhookPayload } from '../src/lib/crypto.ts';

const base = (process.env.BASE_URL ?? '').replace(/\/$/, '');
if (!base) {
  console.error('BASE_URL env var is required');
  process.exit(1);
}
const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

async function j(path: string, init?: RequestInit) {
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, headers: Object.fromEntries(res.headers), body };
}

async function main() {
  // 1. Health
  const health = await j('/health');
  console.log('1. HEALTH:', health.status, JSON.stringify(health.body));
  if (health.status !== 200) process.exit(1);

  // 2. Docs + OpenAPI
  const docs = await j('/docs');
  const spec = await j('/openapi.json');
  console.log('2. DOCS:', docs.status, 'OPENAPI:', spec.status, 'paths:', Object.keys(spec.body.paths).length);

  // 3. Eval actors
  const actors = await j('/api/eval/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riders: 3,
      restaurants: 1,
      customers: 1,
      near: { lat: 18.9067, lng: 72.8147 },
      rider_capacity: 2,
    }),
  });
  console.log(
    '3. ACTORS:',
    actors.status,
    'riders:',
    actors.body.riders?.length,
    'rest:',
    actors.body.restaurants?.length,
    'cust:',
    actors.body.customers?.length,
  );
  if (actors.status !== 201) {
    console.error(actors.body);
    process.exit(1);
  }

  const cust = actors.body.customers[0];
  const rest = actors.body.restaurants[0];
  const riders = actors.body.riders;

  // 4. Idempotent Order Create + Replay
  const idem = `smoke-${Date.now()}`;
  const orderPayload = JSON.stringify({
    restaurant_id: rest.id,
    items: [{ name: 'Paneer Bowl', qty: 2, price: 180 }],
  });
  const o1 = await j('/api/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cust.token}`, 'Idempotency-Key': idem, 'Content-Type': 'application/json' },
    body: orderPayload,
  });
  const o2 = await j('/api/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cust.token}`, 'Idempotency-Key': idem, 'Content-Type': 'application/json' },
    body: orderPayload,
  });
  console.log(
    '4. ORDER:',
    o1.status,
    o1.body.id,
    'total:',
    o1.body.total,
    'replayed:',
    o2.headers['x-idempotency-replayed'],
    'sameId:',
    o1.body.id === o2.body.id,
  );
  const orderId = o1.body.id;

  // 5. Webhook forged (401) + valid (200) + replay (200 replayed=true)
  const whBody = JSON.stringify({
    id: `wh_${Date.now()}`,
    type: 'payment.succeeded',
    data: { order_id: orderId, amount: o1.body.total },
  });
  const forged = await j('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': 't=1700000000,v1=deadbeef' },
    body: whBody,
  });
  const sig = await signWebhookPayload(whBody, webhookSecret);
  const whOk = await j('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': sig },
    body: whBody,
  });
  const whRep = await j('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': sig },
    body: whBody,
  });
  console.log('5. WEBHOOK forged:', forged.status, 'ok:', whOk.status, whOk.body.status, 'replay:', whRep.status, whRep.body.replayed);

  // 6. Mark READY -> Queue -> Async Dispatch
  const ready = await j(`/api/orders/${orderId}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${rest.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'READY' }),
  });
  console.log('6. READY:', ready.status, ready.body.status);

  await new Promise((r) => setTimeout(r, 1500));

  // 7. Find which rider got the offer & accept
  let assignedRider: any = null;
  for (const r of riders) {
    const off = await j(`/api/riders/${r.id}/offers`, { headers: { Authorization: `Bearer ${r.token}` } });
    if (off.body.offers?.length > 0) {
      const offer = off.body.offers[0];
      const acc = await j(`/api/riders/${r.id}/offers/${offer.offer_id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${r.token}` },
      });
      console.log('7. OFFER & ACCEPT:', r.id, offer.offer_id, 'acceptStatus:', acc.status, 'epoch:', acc.headers['x-dispatch-epoch']);
      assignedRider = r;
      break;
    }
  }
  if (!assignedRider) {
    console.error('No rider received an offer!');
    process.exit(1);
  }

  // 8. Rider Location Ping + GET Order with ETA
  const ping = await j(`/api/riders/${assignedRider.id}/location`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${assignedRider.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat: 18.907, lng: 72.815 }),
  });
  const fetched = await j(`/api/orders/${orderId}`, { headers: { Authorization: `Bearer ${cust.token}` } });
  console.log('8. PING:', ping.status, 'GET ORDER:', fetched.status, 'rider:', fetched.body.rider_id, 'eta_sec:', fetched.body.eta_sec);

  // 9. SSE Track (read first event then abort)
  const ac = new AbortController();
  const sseRes = await fetch(`${base}/api/orders/${orderId}/track?token=${encodeURIComponent(cust.token)}`, {
    signal: ac.signal,
  });
  const reader = sseRes.body!.getReader();
  const { value } = await reader.read();
  const firstChunk = new TextDecoder().decode(value);
  ac.abort();
  console.log('9. SSE:', sseRes.status, 'firstEventHasSnapshot:', firstChunk.includes('event: SNAPSHOT') || firstChunk.includes('event: RIDER'));

  // 10. AI Support (Groq tool-calling + Forensic Attribution)
  const sup = await j('/api/support/ask', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cust.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ order_id: orderId, question: 'Where is my order and why is it taking time?' }),
  });
  console.log('10. AI SUPPORT:', sup.status, 'model:', sup.body.model_used, 'delay_reason:', sup.body.delay_reason, 'grounded_status:', sup.body.grounded_status);
  console.log('    ANSWER:', sup.body.answer);

  // 11. Proof ledger
  const proof = await j(`/api/orders/${orderId}/proof`, { headers: { Authorization: `Bearer ${cust.token}` } });
  console.log('11. PROOF:', proof.status, 'ledgerEvents:', proof.body.dispatch_ledger?.length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
