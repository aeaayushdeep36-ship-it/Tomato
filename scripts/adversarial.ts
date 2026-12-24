import crypto from 'node:crypto';

const BASE = process.env.BASE_URL ?? ['http', '://127.0.0.1:8787'].join('');
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

interface Finding {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  area: string;
  summary: string;
  details: string;
}

const findings: Finding[] = [];
let passed = 0;
let failed = 0;

function recordPass(name: string) {
  passed++;
  console.log(`PASS | ${name}`);
}

function recordFail(id: string, severity: Finding['severity'], area: string, summary: string, details: string) {
  failed++;
  findings.push({ id, severity, area, summary, details });
  console.log(`FAIL | [${severity}] ${id} (${area}): ${summary} -- ${details}`);
}

function signWebhook(rawBody: string, tsSec = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET): string {
  const sig = crypto.createHmac('sha256', secret).update(`${tsSec}.${rawBody}`).digest('hex');
  return `t=${tsSec},v1=${sig}`;
}

async function req(
  path: string,
  opts: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
    rawBody?: string;
  } = {},
) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let bodyStr: string | undefined;
  if (opts.rawBody !== undefined) {
    bodyStr = opts.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (opts.body !== undefined) {
    bodyStr = JSON.stringify(opts.body);
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: bodyStr,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log(`Running adversarial test suite against ${BASE}...\n`);

  // 0. Seed actors for isolation & functional tests
  const seed = await req('/api/eval/actors', {
    method: 'POST',
    body: {
      riders: 2,
      restaurants: 2,
      customers: 2,
      near: { lat: 19.2056, lng: 72.8698 },
      rider_capacity: 2,
    },
  });
  if (seed.status !== 201 || !seed.json) {
    recordFail('EVAL-01', 'HIGH', 'eval', 'POST /api/eval/actors failed', `status=${seed.status} body=${seed.text}`);
    return finish();
  }
  recordPass('eval_seed_actors');

  const riders = seed.json.riders as Array<{ id: string; token: string; capacity: number }>;
  const restaurants = seed.json.restaurants as Array<{ id: string; token: string }>;
  const customers = seed.json.customers as Array<{ id: string; token: string }>;
  const rA = riders[0]!;
  const rB = riders[1]!;
  const restA = restaurants[0]!;
  const restB = restaurants[1]!;
  const custA = customers[0]!;
  const custB = customers[1]!;

  // 1. Auth & Unauthenticated checks
  const unauth = await req('/api/orders/ord_fake');
  if (unauth.status === 401) recordPass('auth_missing_token_401');
  else recordFail('AUTH-01', 'HIGH', 'auth', 'Unauthenticated request not 401', `got ${unauth.status}`);

  const forgedJwt = await req('/api/orders/ord_fake', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad' });
  if (forgedJwt.status === 401) recordPass('auth_forged_jwt_401');
  else recordFail('AUTH-02', 'HIGH', 'auth', 'Forged JWT not 401', `got ${forgedJwt.status}`);

  const riderPlace = await req('/api/orders', {
    method: 'POST',
    token: rA.token,
    headers: { 'Idempotency-Key': `k-rplace-${Date.now()}` },
    body: { restaurant_id: restA.id, total: 300 },
  });
  if (riderPlace.status === 403) recordPass('auth_rider_cannot_place_order_403');
  else recordFail('AUTH-03', 'HIGH', 'auth', 'Rider allowed to place order', `got ${riderPlace.status}`);

  // 2. Idempotency edge cases
  const noIdem = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    body: { restaurant_id: restA.id, total: 300 },
  });
  if (noIdem.status === 400) recordPass('idem_missing_key_400');
  else recordFail('IDEM-01', 'MEDIUM', 'idempotency', 'Missing Idempotency-Key did not return 400', `got ${noIdem.status}`);

  // 2b. Stuck IN_PROGRESS idempotency key on 404 restaurant!
  const badRestKey = `k-badrest-${Date.now()}`;
  const badRest1 = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': badRestKey },
    body: { restaurant_id: 'rest_does_not_exist', total: 300 },
  });
  const badRest2 = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': badRestKey },
    body: { restaurant_id: 'rest_does_not_exist', total: 300 },
  });
  if (badRest1.status === 404 && badRest2.status === 409) {
    recordFail(
      'IDEM-02',
      'HIGH',
      'idempotency',
      'Failed order creation (404 restaurant) leaves Idempotency-Key permanently stuck in IN_PROGRESS',
      `1st call=${badRest1.status}, retry with same key=${badRest2.status} (${badRest2.text})`,
    );
  } else if (badRest1.status === 404 && badRest2.status === 404) {
    recordPass('idem_failed_create_does_not_stick_in_progress');
  } else {
    recordFail('IDEM-02', 'MEDIUM', 'idempotency', 'Unexpected status on failed-order idempotency retry', `1st=${badRest1.status} 2nd=${badRest2.status}`);
  }

  // 2c. Valid order + identical replay + whitespace-only diff + payload diff
  const idemKey = `k-ord1-${Date.now()}`;
  const body1 = JSON.stringify({
    restaurant_id: restA.id,
    items: [{ name: 'Biryani', qty: 1, price: 400 }],
    total: 400,
    pickup_lat: 19.2056,
    pickup_lng: 72.8698,
    dropoff_lat: 19.2156,
    dropoff_lng: 72.8798,
  });
  const ord1Res = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': idemKey },
    rawBody: body1,
  });
  if (ord1Res.status !== 201 || !ord1Res.json?.id) {
    recordFail('ORD-01', 'HIGH', 'orders', 'Failed to create order 1', `status=${ord1Res.status} body=${ord1Res.text}`);
    return finish();
  }
  const order1Id = String(ord1Res.json.id);

  // Check rate-limit headers on POST /api/orders
  if (ord1Res.headers.get('x-ratelimit-limit') && ord1Res.headers.get('x-ratelimit-remaining')) {
    recordPass('ratelimit_headers_present_on_orders');
  } else {
    recordFail('RL-01', 'MEDIUM', 'ratelimit', 'Missing X-RateLimit-* headers on POST /api/orders', `limit=${ord1Res.headers.get('x-ratelimit-limit')}`);
  }

  const replaySame = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': idemKey },
    rawBody: body1,
  });
  if (replaySame.status === 201 && replaySame.json?.id === order1Id && replaySame.headers.get('x-idempotency-replayed') === 'true') {
    recordPass('idem_exact_replay_201');
  } else {
    recordFail('IDEM-03', 'HIGH', 'idempotency', 'Exact idempotency replay failed', `status=${replaySame.status} replayed=${replaySame.headers.get('x-idempotency-replayed')}`);
  }

  const replayWhitespace = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': idemKey },
    rawBody: `{  "restaurant_id": "${restA.id}", "items": [{"name": "Biryani", "qty": 1, "price": 400}], "total": 400, "pickup_lat": 19.2056, "pickup_lng": 72.8698, "dropoff_lat": 19.2156, "dropoff_lng": 72.8798 }`,
  });
  if (replayWhitespace.status === 422) {
    recordFail(
      'IDEM-04',
      'LOW',
      'idempotency',
      'Idempotency hash uses raw text instead of canonical JSON (whitespace-only retry returns 422)',
      `status=${replayWhitespace.status}`,
    );
  } else {
    recordPass('idem_whitespace_canonical');
  }

  const replayDiff = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': idemKey },
    body: { restaurant_id: restA.id, total: 999 },
  });
  if (replayDiff.status === 422) recordPass('idem_different_payload_422');
  else recordFail('IDEM-05', 'HIGH', 'idempotency', 'Reused Idempotency-Key with different payload not 422', `got ${replayDiff.status}`);

  // 3. Cross-tenant isolation on Order 1
  const custBRead = await req(`/api/orders/${order1Id}`, { token: custB.token });
  if (custBRead.status === 403) recordPass('rbac_customerB_read_orderA_403');
  else recordFail('RBAC-01', 'HIGH', 'rbac', 'Customer B could read Customer A order', `got ${custBRead.status}`);

  const custBTrack = await req(`/api/orders/${order1Id}/track?token=${encodeURIComponent(custB.token)}`);
  if (custBTrack.status === 403) recordPass('rbac_customerB_track_orderA_403');
  else recordFail('RBAC-02', 'HIGH', 'rbac', 'Customer B could subscribe to Customer A SSE stream', `got ${custBTrack.status}`);

  const custBSupport = await req('/api/support/ask', {
    method: 'POST',
    token: custB.token,
    body: { order_id: order1Id, question: 'Where is this order?' },
  });
  if (custBSupport.status === 403) recordPass('rbac_customerB_support_orderA_403');
  else recordFail('RBAC-03', 'HIGH', 'rbac', 'Customer B could query AI support for Customer A order', `got ${custBSupport.status}`);

  const custBCancel = await req(`/api/orders/${order1Id}/status`, {
    method: 'POST',
    token: custB.token,
    body: { status: 'CANCELLED' },
  });
  if (custBCancel.status === 403) recordPass('rbac_customerB_cancel_orderA_403');
  else recordFail('RBAC-04', 'HIGH', 'rbac', 'Customer B could cancel Customer A order', `got ${custBCancel.status}`);

  const restBReady = await req(`/api/orders/${order1Id}/status`, {
    method: 'POST',
    token: restB.token,
    body: { status: 'READY' },
  });
  if (restBReady.status === 403) recordPass('rbac_restB_update_orderA_403');
  else recordFail('RBAC-05', 'HIGH', 'rbac', 'Restaurant B could update Restaurant A order', `got ${restBReady.status}`);

  const riderBSpoofLoc = await req(`/api/riders/${rA.id}/location`, {
    method: 'POST',
    token: rB.token,
    body: { lat: 19.2056, lng: 72.8698 },
  });
  if (riderBSpoofLoc.status === 403) recordPass('rbac_riderB_spoof_riderA_loc_403');
  else recordFail('RBAC-06', 'HIGH', 'rbac', 'Rider B could spoof Rider A location', `got ${riderBSpoofLoc.status}`);

  // 4. State machine & Payment webhook edge cases
  const prematureAccept = await req(`/api/orders/${order1Id}/status`, {
    method: 'POST',
    token: restA.token,
    body: { status: 'ACCEPTED' },
  });
  if (prematureAccept.status === 409) recordPass('fsm_placed_to_accepted_without_payment_409');
  else recordFail('FSM-01', 'HIGH', 'state-machine', 'PLACED -> ACCEPTED allowed without payment', `got ${prematureAccept.status}`);

  const skipToReady = await req(`/api/orders/${order1Id}/status`, {
    method: 'POST',
    token: restA.token,
    body: { status: 'READY' },
  });
  if (skipToReady.status === 409) recordPass('fsm_placed_to_ready_skip_409');
  else recordFail('FSM-02', 'HIGH', 'state-machine', 'PLACED -> READY skip allowed', `got ${skipToReady.status}`);

  // Stale webhook (>300s old)
  const staleBody = JSON.stringify({
    id: `evt_stale_${Date.now()}`,
    type: 'payment.succeeded',
    data: { order_id: order1Id, amount: 400 },
  });
  const staleRes = await req('/api/payments/webhook', {
    method: 'POST',
    headers: { 'X-Signature': signWebhook(staleBody, Math.floor(Date.now() / 1000) - 400) },
    rawBody: staleBody,
  });
  if (staleRes.status === 401) recordPass('webhook_stale_timestamp_401');
  else recordFail('PAY-01', 'HIGH', 'payments', 'Stale (>300s) payment webhook not rejected', `got ${staleRes.status}`);

  // Wrong amount webhook (amount = 1 vs order total = 400)
  const wrongAmtBody = JSON.stringify({
    id: `evt_wrongamt_${Date.now()}`,
    type: 'payment.succeeded',
    data: { order_id: order1Id, amount: 1 },
  });
  const wrongAmtRes = await req('/api/payments/webhook', {
    method: 'POST',
    headers: { 'X-Signature': signWebhook(wrongAmtBody) },
    rawBody: wrongAmtBody,
  });
  if (wrongAmtRes.status === 200) {
    recordFail(
      'PAY-02',
      'HIGH',
      'payments',
      'Payment webhook accepts mismatched amount (amount=1 accepted for order total=400)',
      `status=${wrongAmtRes.status} body=${wrongAmtRes.text}`,
    );
  } else {
    recordPass('webhook_wrong_amount_rejected');
  }

  // Ensure order1 is ACCEPTED (if wrongAmt didn't already accept it)
  const ord1Check = await req(`/api/orders/${order1Id}`, { token: custA.token });
  if (ord1Check.json?.status === 'PLACED') {
    const validPayBody = JSON.stringify({
      id: `evt_pay1_${Date.now()}`,
      type: 'payment.succeeded',
      data: { order_id: order1Id, amount: 400 },
    });
    const payRes = await req('/api/payments/webhook', {
      method: 'POST',
      headers: { 'X-Signature': signWebhook(validPayBody) },
      rawBody: validPayBody,
    });
    if (payRes.status === 200) recordPass('webhook_valid_payment_200');
    else recordFail('PAY-03', 'HIGH', 'payments', 'Valid payment webhook failed', `status=${payRes.status} body=${payRes.text}`);
  }

  // 5. GPS bounds + teleport spike + online registration
  const badGps = await req(`/api/riders/${rA.id}/location`, {
    method: 'POST',
    token: rA.token,
    body: { lat: 999, lng: 72.8698 },
  });
  if (badGps.status === 400) recordPass('geo_out_of_bounds_400');
  else recordFail('GEO-01', 'MEDIUM', 'geo', 'Out-of-bounds lat=999 did not return 400', `got ${badGps.status}`);

  await req(`/api/riders/${rA.id}/location`, {
    method: 'POST',
    token: rA.token,
    body: { lat: 19.2056, lng: 72.8698 },
  });
  await sleep(1100);
  const teleport = await req(`/api/riders/${rA.id}/location`, {
    method: 'POST',
    token: rA.token,
    body: { lat: 19.7056, lng: 72.8698 }, // ~55km jump in ~1s
  });
  if (teleport.status === 200 && teleport.json?.spike_rejected === true) {
    recordPass('geo_teleport_spike_rejected');
  } else {
    recordFail('GEO-02', 'MEDIUM', 'geo', 'GPS teleportation spike not flagged', `status=${teleport.status} body=${teleport.text}`);
  }
  // Put rA and rB back at Kandivali restaurant
  await req(`/api/riders/${rA.id}/location`, {
    method: 'POST',
    token: rA.token,
    body: { lat: 19.2056, lng: 72.8698 },
  });
  await req(`/api/riders/${rB.id}/location`, {
    method: 'POST',
    token: rB.token,
    body: { lat: 19.2060, lng: 72.8700 },
  });

  // 6. Dispatch + Accept + 2-Order Route Batching + Status Sync check
  const ready1 = await req(`/api/orders/${order1Id}/status`, {
    method: 'POST',
    token: restA.token,
    body: { status: 'READY' },
  });
  if (ready1.status !== 200) {
    recordFail('DISP-01', 'HIGH', 'dispatch', 'Marking order 1 READY failed', `status=${ready1.status} body=${ready1.text}`);
  } else {
    recordPass('order1_marked_ready');
  }

  let offer1: { offer_id: string; order_id: string } | null = null;
  let offer1Rider = rA;
  for (let i = 0; i < 12; i++) {
    await sleep(300);
    for (const r of [rA, rB]) {
      const o = await req(`/api/riders/${r.id}/offers`, { token: r.token });
      const list = (o.json?.offers as Array<{ offer_id: string; order_id: string }>) ?? [];
      const found = list.find((x) => x.order_id === order1Id);
      if (found) {
        offer1 = found;
        offer1Rider = r;
        break;
      }
    }
    if (offer1) break;
  }

  if (!offer1) {
    recordFail('DISP-02', 'HIGH', 'dispatch', 'No offer received for READY order 1 within 3.6s', 'neither rA nor rB received offer');
  } else {
    recordPass('order1_offer_received');
    const otherRider = offer1Rider.id === rA.id ? rB : rA;

    // Cross-rider offer theft attempt
    const stealAttempt = await req(`/api/riders/${otherRider.id}/offers/${offer1.offer_id}/accept`, {
      method: 'POST',
      token: otherRider.token,
    });
    if (stealAttempt.status === 403) recordPass('rbac_other_rider_steal_offer_403');
    else recordFail('RBAC-07', 'HIGH', 'rbac', 'Other rider steal-offer did not return 403', `got ${stealAttempt.status} ${stealAttempt.text}`);

    // Parallel duplicate accept by same rider (race test)
    const [acc1, acc2] = await Promise.all([
      req(`/api/riders/${offer1Rider.id}/offers/${offer1.offer_id}/accept`, { method: 'POST', token: offer1Rider.token }),
      req(`/api/riders/${offer1Rider.id}/offers/${offer1.offer_id}/accept`, { method: 'POST', token: offer1Rider.token }),
    ]);
    const statuses = [acc1.status, acc2.status].sort();
    if (statuses[0] === 200 && statuses[1] === 409) {
      recordPass('dispatch_parallel_duplicate_accept_200_and_409');
    } else {
      recordFail('DISP-03', 'HIGH', 'dispatch', 'Parallel duplicate accept did not yield [200, 409]', `got ${JSON.stringify(statuses)}`);
    }

    // Check order1 in Postgres right after accept
    const ord1AfterAccept = await req(`/api/orders/${order1Id}`, { token: custA.token });
    if (ord1AfterAccept.json?.rider_id === offer1Rider.id) {
      recordPass('dispatch_accept_synced_rider_id_to_postgres');
    } else {
      recordFail('DISP-04', 'HIGH', 'dispatch', 'Order rider_id not synced to Postgres after accept', `got rider_id=${String(ord1AfterAccept.json?.rider_id)}`);
    }

    // Create Order 2 (batch-compatible with Order 1) and test 2-order route batching live!
    const ord2Res = await req('/api/orders', {
      method: 'POST',
      token: custA.token,
      headers: { 'Idempotency-Key': `k-ord2-${Date.now()}` },
      body: {
        restaurant_id: restA.id,
        total: 350,
        pickup_lat: 19.2058,
        pickup_lng: 72.8700,
        dropoff_lat: 19.2160,
        dropoff_lng: 72.8800,
      },
    });
    const order2Id = String(ord2Res.json?.id ?? '');
    const pay2Body = JSON.stringify({
      id: `evt_pay2_${Date.now()}`,
      type: 'payment.succeeded',
      data: { order_id: order2Id, amount: 350 },
    });
    await req('/api/payments/webhook', {
      method: 'POST',
      headers: { 'X-Signature': signWebhook(pay2Body) },
      rawBody: pay2Body,
    });
    await req(`/api/orders/${order2Id}/status`, {
      method: 'POST',
      token: restA.token,
      body: { status: 'READY' },
    });

    let offer2: { offer_id: string; order_id: string; batched_with_order_id?: string | null } | null = null;
    let offer2Rider: typeof rA | null = null;
    for (let i = 0; i < 12; i++) {
      await sleep(300);
      for (const r of [rA, rB]) {
        const o = await req(`/api/riders/${r.id}/offers`, { token: r.token });
        const list = (o.json?.offers as Array<{ offer_id: string; order_id: string; batched_with_order_id?: string | null }>) ?? [];
        const found = list.find((x) => x.order_id === order2Id);
        if (found) {
          offer2 = found;
          offer2Rider = r;
          break;
        }
      }
      if (offer2) break;
    }

    if (offer2 && offer2Rider?.id === offer1Rider.id && offer2.batched_with_order_id === order1Id) {
      recordPass('bonus_live_2order_route_batching');
      const accBatch = await req(`/api/riders/${offer2Rider.id}/offers/${offer2.offer_id}/accept`, {
        method: 'POST',
        token: offer2Rider.token,
      });
      if (accBatch.status === 200 && accBatch.json?.active_orders === 2 && accBatch.headers.get('x-surge-multiplier')) {
        recordPass('bonus_batch_accept_active_orders_2_and_surge_header');
      } else {
        recordFail('BONUS-01', 'MEDIUM', 'bonus', 'Batch accept missing active_orders=2 or X-Surge-Multiplier', `status=${accBatch.status} body=${accBatch.text}`);
      }

      // Cancel Order 2 mid-flight while ASSIGNED (note: Postgres status is still READY with rider_id set)
      const cancel2 = await req(`/api/orders/${order2Id}/status`, {
        method: 'POST',
        token: custA.token,
        body: { status: 'CANCELLED', reason: 'Changed mind' },
      });
      if (cancel2.status === 200 && cancel2.json?.status === 'CANCELLED') {
        recordPass('midflight_cancel_assigned_order_200');
      } else {
        recordFail('FSM-03', 'HIGH', 'state-machine', 'Mid-flight cancel of assigned order failed', `status=${cancel2.status} body=${cancel2.text}`);
      }

      // Rider trying to mark cancelled order PICKED_UP must fail 409
      const pickupCancelled = await req(`/api/orders/${order2Id}/status`, {
        method: 'POST',
        token: offer2Rider.token,
        body: { status: 'PICKED_UP' },
      });
      if (pickupCancelled.status === 409) recordPass('fsm_pickup_cancelled_order_409');
      else recordFail('FSM-04', 'HIGH', 'state-machine', 'PICKED_UP on CANCELLED order not 409', `got ${pickupCancelled.status}`);
    } else {
      recordFail(
        'BONUS-02',
        'MEDIUM',
        'bonus',
        'Live 2-order route batching did not batch compatible order 2 onto rider 1',
        `offer2=${JSON.stringify(offer2)} offer2Rider=${offer2Rider?.id} expected=${offer1Rider.id}`,
      );
    }

    // Complete Order 1 lifecycle: PICKED_UP -> try CANCEL (409) -> DELIVERED
    const pick1 = await req(`/api/orders/${order1Id}/status`, {
      method: 'POST',
      token: offer1Rider.token,
      body: { status: 'PICKED_UP' },
    });
    if (pick1.status === 200) recordPass('order1_picked_up_200');
    else recordFail('FSM-05', 'HIGH', 'state-machine', 'Order 1 PICKED_UP failed', `status=${pick1.status} body=${pick1.text}`);

    const cancelAfterPickup = await req(`/api/orders/${order1Id}/status`, {
      method: 'POST',
      token: custA.token,
      body: { status: 'CANCELLED' },
    });
    if (cancelAfterPickup.status === 409) recordPass('fsm_cancel_after_pickup_409');
    else recordFail('FSM-06', 'HIGH', 'state-machine', 'Cancel after PICKED_UP not 409', `got ${cancelAfterPickup.status}`);

    const deliv1 = await req(`/api/orders/${order1Id}/status`, {
      method: 'POST',
      token: offer1Rider.token,
      body: { status: 'DELIVERED' },
    });
    if (deliv1.status === 200 && deliv1.json?.status === 'DELIVERED') recordPass('order1_delivered_200');
    else recordFail('FSM-07', 'HIGH', 'state-machine', 'Order 1 DELIVERED failed', `status=${deliv1.status}`);
  }

  // 7. Payment webhook on already-cancelled order
  const ordCancelRes = await req('/api/orders', {
    method: 'POST',
    token: custA.token,
    headers: { 'Idempotency-Key': `k-ordc-${Date.now()}` },
    body: { restaurant_id: restA.id, total: 200 },
  });
  const ordCancelId = String(ordCancelRes.json?.id ?? '');
  await req(`/api/orders/${ordCancelId}/status`, {
    method: 'POST',
    token: custA.token,
    body: { status: 'CANCELLED' },
  });
  const payAfterCancelBody = JSON.stringify({
    id: `evt_paycancel_${Date.now()}`,
    type: 'payment.succeeded',
    data: { order_id: ordCancelId, amount: 200 },
  });
  const payAfterCancel = await req('/api/payments/webhook', {
    method: 'POST',
    headers: { 'X-Signature': signWebhook(payAfterCancelBody) },
    rawBody: payAfterCancelBody,
  });
  const ordCancelAfterPay = await req(`/api/orders/${ordCancelId}`, { token: custA.token });
  if (ordCancelAfterPay.json?.status === 'CANCELLED') {
    recordPass('webhook_does_not_resurrect_cancelled_order');
  } else {
    recordFail(
      'PAY-04',
      'HIGH',
      'payments',
      'Payment webhook resurrected a CANCELLED order',
      `webhook=${payAfterCancel.status} order_status=${String(ordCancelAfterPay.json?.status)}`,
    );
  }

  // 8. SSE stream + Last-Event-ID reconnect check
  const sseRes = await fetch(`${BASE}/api/orders/${order1Id}/track?token=${encodeURIComponent(custA.token)}`, {
    headers: { 'Last-Event-ID': '0' },
  });
  if (sseRes.status === 200 && (sseRes.headers.get('content-type') ?? '').includes('text/event-stream')) {
    // Because order1 is DELIVERED (terminal), reading to EOF must complete immediately (verifies SSE-03).
    const text = await Promise.race([
      sseRes.text(),
      sleep(3000).then(() => '__SSE_TIMEOUT__'),
    ]);
    if (text === '__SSE_TIMEOUT__') {
      recordFail('SSE-03', 'LOW', 'sse', 'Terminal order SSE reconnect did not auto-close within 3s', 'stream lingered');
    } else if (text.includes('data:')) {
      recordPass('sse_stream_and_terminal_replay_auto_close_ok');
    } else {
      recordFail('SSE-01', 'MEDIUM', 'sse', 'SSE stream returned no data frame', `chunk=${text.slice(0, 120)}`);
    }
  } else {
    recordFail('SSE-02', 'HIGH', 'sse', 'SSE endpoint failed', `status=${sseRes.status} ct=${sseRes.headers.get('content-type')}`);
  }

  // 9. Rate-limit 429 burst test on /api/support/ask (20/60s, uses nonexistent order_id so 0 Groq calls)
  let hit429 = false;
  let retryAfter: string | null = null;
  for (let i = 0; i < 22; i++) {
    const rl = await req('/api/support/ask', {
      method: 'POST',
      token: custB.token,
      body: { order_id: 'ord_nonexistent_rl_test', question: 'ping' },
    });
    if (rl.status === 429) {
      hit429 = true;
      retryAfter = rl.headers.get('retry-after');
      break;
    }
  }
  if (hit429 && retryAfter) {
    recordPass('bonus_ratelimit_429_and_retry_after');
  } else {
    recordFail('RL-02', 'HIGH', 'ratelimit', 'Burst of 22 requests to /api/support/ask did not trigger 429', `hit429=${hit429} retryAfter=${retryAfter}`);
  }

  // 10. Concurrency burst: 10 riders (cap=2 -> 20 slots), 24 READY orders
  const burstSeed = await req('/api/eval/actors', {
    method: 'POST',
    body: {
      riders: 10,
      restaurants: 2,
      customers: 10,
      near: { lat: 19.2256, lng: 72.8898 },
      rider_capacity: 2,
    },
  });
  const bRiders = (burstSeed.json?.riders as Array<{ id: string; token: string; capacity: number }>) ?? [];
  const bRests = (burstSeed.json?.restaurants as Array<{ id: string; token: string }>) ?? [];
  const bCusts = (burstSeed.json?.customers as Array<{ id: string; token: string }>) ?? [];

  // Put all 10 riders online
  await Promise.all(
    bRiders.map((r, i) =>
      req(`/api/riders/${r.id}/location`, {
        method: 'POST',
        token: r.token,
        body: { lat: 19.2256 + i * 0.0005, lng: 72.8898 + i * 0.0005 },
      }),
    ),
  );

  // Place, pay, and mark READY 24 orders in parallel
  const burstOrderIds: string[] = [];
  await Promise.all(
    Array.from({ length: 24 }, async (_, idx) => {
      const c = bCusts[idx % bCusts.length]!;
      const rest = bRests[idx % bRests.length]!;
      const o = await req('/api/orders', {
        method: 'POST',
        token: c.token,
        headers: { 'Idempotency-Key': `k-burst-${Date.now()}-${idx}` },
        body: {
          restaurant_id: rest.id,
          total: 250,
          pickup_lat: 19.2256,
          pickup_lng: 72.8898,
          dropoff_lat: 19.2356 + idx * 0.001,
          dropoff_lng: 72.8998 + idx * 0.001,
        },
      });
      if (o.status !== 201 || !o.json?.id) return;
      const oid = String(o.json.id);
      burstOrderIds.push(oid);
      const pb = JSON.stringify({
        id: `evt_burst_${Date.now()}_${idx}`,
        type: 'payment.succeeded',
        data: { order_id: oid, amount: 250 },
      });
      await req('/api/payments/webhook', {
        method: 'POST',
        headers: { 'X-Signature': signWebhook(pb) },
        rawBody: pb,
      });
      await req(`/api/orders/${oid}/status`, {
        method: 'POST',
        token: rest.token,
        body: { status: 'READY' },
      });
    }),
  );

  // Wait for queue dispatch and accept offers across all 10 riders
  const orderAssignments = new Map<string, Set<string>>();
  const riderLoad = new Map<string, number>();
  for (let round = 0; round < 10; round++) {
    await sleep(400);
    await Promise.all(
      bRiders.map(async (r) => {
        const res = await req(`/api/riders/${r.id}/offers`, { token: r.token });
        const offers = (res.json?.offers as Array<{ offer_id: string; order_id: string }>) ?? [];
        for (const off of offers) {
          const acc = await req(`/api/riders/${r.id}/offers/${off.offer_id}/accept`, {
            method: 'POST',
            token: r.token,
          });
          if (acc.status === 200) {
            if (!orderAssignments.has(off.order_id)) orderAssignments.set(off.order_id, new Set());
            orderAssignments.get(off.order_id)!.add(r.id);
            riderLoad.set(r.id, (riderLoad.get(r.id) ?? 0) + 1);
          }
        }
      }),
    );
  }

  let doubleAssigned = 0;
  for (const [, set] of orderAssignments) {
    if (set.size > 1) doubleAssigned++;
  }
  let overCapacity = 0;
  for (const [, count] of riderLoad) {
    if (count > 2) overCapacity++;
  }

  if (doubleAssigned > 0) {
    recordFail('CONC-01', 'HIGH', 'concurrency', 'Double assignment detected in 24-order burst', `doubleAssigned=${doubleAssigned}`);
  } else {
    recordPass(`concurrency_zero_double_assignment (assigned=${orderAssignments.size}/${burstOrderIds.length})`);
  }

  if (overCapacity > 0) {
    recordFail('CONC-02', 'HIGH', 'concurrency', 'Rider capacity=2 violated in 24-order burst', `overCapacity=${overCapacity}`);
  } else {
    recordPass('concurrency_zero_capacity_violations');
  }

  if (orderAssignments.size < 15) {
    recordFail(
      'CONC-03',
      'MEDIUM',
      'concurrency',
      'Low assignment yield under 24-order burst',
      `only ${orderAssignments.size} of ${burstOrderIds.length} orders assigned across 20 rider slots`,
    );
  } else {
    recordPass(`concurrency_burst_yield_ok (${orderAssignments.size}/20 slots filled)`);
  }

  return finish();
}

function finish() {
  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (findings.length > 0) {
    console.log('\n=== FINDINGS ===');
    for (const f of findings) {
      console.log(`[${f.severity}] ${f.id} (${f.area}): ${f.summary}`);
      console.log(`  -> ${f.details}`);
    }
  }
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Adversarial suite crashed:', err);
  process.exit(2);
});
