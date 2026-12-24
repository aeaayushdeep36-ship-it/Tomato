import { Hono } from 'hono';
import { z } from 'zod';
import { getTrackingHubStub } from '../do/dispatch-coordinator.ts';
import { canonicalJson, sha256Hex } from '../lib/crypto.ts';
import {
  claimIdempotencyKey,
  createDb,
  createOrderAndCompleteIdempotency,
  getActorById,
  getDispatchEvents,
  getOrderById,
  releaseIdempotencyKey,
  transitionOrderStatus,
} from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { analyzeOrderDelays } from '../lib/forensics.ts';
import { computeDecomposedEta } from '../lib/geo.ts';
import { rateLimit } from '../lib/ratelimit.ts';
import { getRiderLocationState } from '../lib/redis.ts';
import { assertTransitionAllowed } from '../lib/state-machine.ts';
import type { OrderStatus, TrackingEvent } from '../types.ts';
import { type AppEnv, assertOrderReadAccess, getDispatchCoordinatorStub, requireAuth } from './auth.ts';

const createOrderSchema = z.object({
  restaurant_id: z.string().min(1),
  customer_id: z.string().min(1).optional(),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number().int().min(1),
        price: z.number().int().min(0),
      }),
    )
    .min(1)
    .optional(),
  total: z.number().int().min(0).optional(),
  pickup_lat: z.number().min(-90).max(90).optional(),
  pickup_lng: z.number().min(-180).max(180).optional(),
  dropoff_lat: z.number().min(-90).max(90).optional(),
  dropoff_lng: z.number().min(-180).max(180).optional(),
  estimated_prep_sec: z.number().int().min(60).max(3600).default(600),
});

const statusUpdateSchema = z.object({
  status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
  reason: z.string().max(300).optional(),
});

export const orderRoutes = new Hono<AppEnv>();

orderRoutes.post('/', requireAuth(), rateLimit({ bucket: 'orders_create', limit: 120, windowSec: 60 }), async (c) => {
  const actor = c.get('actor');
  if (actor.role !== 'customer' && actor.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'Only customers or admins can place orders');
  }

  const idempotencyKey = c.req.header('Idempotency-Key')?.trim();
  if (!idempotencyKey) {
    throw new AppError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required');
  }

  const rawBody = await c.req.text();
  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Malformed JSON body');
  }

  const parsed = createOrderSchema.safeParse(jsonBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid order payload', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const customerId = actor.role === 'admin' && data.customer_id ? data.customer_id : actor.id;
  const items = data.items ?? [{ name: 'Combo Meal', qty: 1, price: data.total ?? 250 }];
  const computedTotal =
    data.total ?? items.reduce((acc, item) => acc + item.qty * item.price, 0);

  const requestHash = await sha256Hex(canonicalJson(data));
  const sql = createDb(c.env.DATABASE_URL);
  const claim = await claimIdempotencyKey(sql, customerId, idempotencyKey, requestHash);

  if (claim.state === 'MISMATCH') {
    throw new AppError(
      422,
      'IDEMPOTENCY_KEY_REUSED',
      'Idempotency-Key was already used with a different request payload',
    );
  }
  if (claim.state === 'IN_PROGRESS') {
    throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Order creation with this key is in progress');
  }
  if (claim.state === 'COMPLETED') {
    c.header('X-Idempotency-Replayed', 'true');
    return c.json(claim.responseBody as Record<string, unknown>, claim.responseStatus as 201);
  }

  try {
    const [restaurant, customer] = await Promise.all([
      getActorById(sql, data.restaurant_id),
      getActorById(sql, customerId),
    ]);
    if (!restaurant || restaurant.role !== 'restaurant') {
      throw new AppError(404, 'RESTAURANT_NOT_FOUND', `Restaurant ${data.restaurant_id} not found`);
    }

    const pickupLat = data.pickup_lat ?? restaurant.lat;
    const pickupLng = data.pickup_lng ?? restaurant.lng;
    if (pickupLat === null || pickupLng === null) {
      throw new AppError(
        400,
        'MISSING_COORDINATES',
        'Pickup coordinates are required when the restaurant has no stored location',
      );
    }
    const dropoffLat = data.dropoff_lat ?? customer?.lat ?? Number((pickupLat + 0.01).toFixed(6));
    const dropoffLng = data.dropoff_lng ?? customer?.lng ?? Number((pickupLng + 0.01).toFixed(6));

    const orderId = `ord_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const order = await createOrderAndCompleteIdempotency(sql, {
      id: orderId,
      customerId,
      restaurantId: restaurant.id,
      items,
      total: computedTotal,
      pickupLat,
      pickupLng,
      dropoffLat,
      dropoffLng,
      estimatedPrepSec: data.estimated_prep_sec,
      idempotencyKey,
    });

    c.header('X-Idempotency-Replayed', 'false');
    return c.json(order, 201);
  } catch (err) {
    await releaseIdempotencyKey(sql, customerId, idempotencyKey).catch(() => {});
    throw err;
  }
});

orderRoutes.get('/:id', requireAuth(), async (c) => {
  const actor = c.get('actor');
  const orderId = c.req.param('id');
  const sql = createDb(c.env.DATABASE_URL);
  const order = await getOrderById(sql, orderId);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
  }
  assertOrderReadAccess(order, actor);

  const riderState = order.rider_id
    ? await getRiderLocationState(
        { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
        order.rider_id,
      )
    : null;

  const eta = computeDecomposedEta({
    status: order.status,
    pickupLat: order.pickup_lat,
    pickupLng: order.pickup_lng,
    dropoffLat: order.dropoff_lat,
    dropoffLng: order.dropoff_lng,
    riderLat: riderState?.lat ?? null,
    riderLng: riderState?.lng ?? null,
    riderSpeedMps: riderState?.speed_mps ?? null,
    estimatedPrepSec: order.estimated_prep_sec,
    acceptedAtMs: order.accepted_at ? Date.parse(order.accepted_at) : null,
  });

  c.header('X-Dispatch-Epoch', String(order.dispatch_epoch));
  return c.json({
    ...order,
    eta_sec: eta.eta_sec,
    eta_breakdown: eta.eta_breakdown,
    rider_location: riderState
      ? { lat: riderState.lat, lng: riderState.lng, last_seen_ms: riderState.last_seen_ms }
      : null,
  });
});

orderRoutes.post('/:id/status', requireAuth(), async (c) => {
  const actor = c.get('actor');
  const orderId = c.req.param('id');
  const parsed = statusUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status payload', {
      issues: parsed.error.issues,
    });
  }

  const nextStatus = parsed.data.status as OrderStatus;
  const sql = createDb(c.env.DATABASE_URL);
  const order = await getOrderById(sql, orderId);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
  }

  assertTransitionAllowed(order, nextStatus, actor);

  const doStub = getDispatchCoordinatorStub(c.env);
  let dispatchEpoch = order.dispatch_epoch;

  // Coordinate active dispatch/capacity changes atomically through DispatchCoordinatorDO.
  if (nextStatus === 'CANCELLED') {
    const cancelRes = await doStub.fetch('https://dispatch-coordinator/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId }),
    });
    if (!cancelRes.ok) {
      const errBody = (await cancelRes.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new AppError(
        cancelRes.status as 409,
        errBody.error?.code ?? 'CANCEL_FAILED',
        errBody.error?.message ?? 'Order cancellation rejected by dispatch coordinator',
      );
    }
    const cancelJson = (await cancelRes.json()) as { epoch?: number };
    dispatchEpoch = Math.max(dispatchEpoch, cancelJson.epoch ?? 0);
  } else if (nextStatus === 'PICKED_UP' || nextStatus === 'DELIVERED') {
    const doPath = nextStatus === 'PICKED_UP' ? '/picked-up' : '/delivered';
    const doRes = await doStub.fetch(`https://dispatch-coordinator${doPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId }),
    });
    if (!doRes.ok) {
      const errBody = (await doRes.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new AppError(
        409,
        errBody.error?.code ?? 'DISPATCH_STATE_SYNC_FAILED',
        errBody.error?.message ?? `Dispatch coordinator rejected ${nextStatus} transition`,
      );
    }
  }

  const updated = await transitionOrderStatus(sql, {
    orderId,
    expectedStatus: order.status,
    nextStatus,
    cancelReason: parsed.data.reason ?? null,
    dispatchEpoch,
  });
  if (!updated) {
    throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Order state changed concurrently; retry');
  }

  // Strictly async dispatch: enqueue to Cloudflare Queue, never dispatch inside HTTP request.
  if (nextStatus === 'READY') {
    await c.env.DISPATCH_QUEUE.send({
      order_id: updated.id,
      restaurant_id: updated.restaurant_id,
      pickup_lat: updated.pickup_lat,
      pickup_lng: updated.pickup_lng,
      dropoff_lat: updated.dropoff_lat,
      dropoff_lng: updated.dropoff_lng,
      enqueued_at_ms: Date.now(),
    });
  }

  const trackingEvent: TrackingEvent = {
    type: nextStatus === 'CANCELLED' ? 'ORDER_CANCELLED' : 'STATUS_CHANGED',
    order_id: updated.id,
    status: updated.status,
    rider_id: updated.rider_id,
    dispatch_epoch: updated.dispatch_epoch,
    timestamp: new Date().toISOString(),
  };

  c.executionCtx.waitUntil(
    getTrackingHubStub(c.env, updated.id).fetch('https://tracking-hub/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(trackingEvent),
    }),
  );

  c.header('X-Dispatch-Epoch', String(updated.dispatch_epoch));
  return c.json(updated);
});

orderRoutes.get('/:id/track', requireAuth({ allowQueryToken: true }), async (c) => {
  const actor = c.get('actor');
  const orderId = c.req.param('id');
  const sql = createDb(c.env.DATABASE_URL);
  const order = await getOrderById(sql, orderId);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
  }
  assertOrderReadAccess(order, actor);

  const riderState = order.rider_id
    ? await getRiderLocationState(
        { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
        order.rider_id,
      )
    : null;

  const eta = computeDecomposedEta({
    status: order.status,
    pickupLat: order.pickup_lat,
    pickupLng: order.pickup_lng,
    dropoffLat: order.dropoff_lat,
    dropoffLng: order.dropoff_lng,
    riderLat: riderState?.lat ?? null,
    riderLng: riderState?.lng ?? null,
    riderSpeedMps: riderState?.speed_mps ?? null,
    estimatedPrepSec: order.estimated_prep_sec,
    acceptedAtMs: order.accepted_at ? Date.parse(order.accepted_at) : null,
  });

  const snapshot: TrackingEvent = {
    type: 'SNAPSHOT',
    order_id: order.id,
    status: order.status,
    rider_id: order.rider_id,
    lat: riderState?.lat,
    lng: riderState?.lng,
    eta_sec: eta.eta_sec,
    eta_breakdown: eta.eta_breakdown,
    dispatch_epoch: order.dispatch_epoch,
    timestamp: new Date().toISOString(),
  };

  const hub = getTrackingHubStub(c.env, orderId);
  const subUrl = new URL('https://tracking-hub/subscribe');
  subUrl.searchParams.set('order_id', orderId);
  subUrl.searchParams.set('snapshot', JSON.stringify(snapshot));
  const lastEventId = c.req.header('Last-Event-ID') ?? c.req.query('lastEventId');

  return hub.fetch(subUrl.toString(), {
    method: 'GET',
    headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {},
  });
});

/**
 * Additive read-only audit & forensic walkthrough proof endpoint.
 */
orderRoutes.get('/:id/proof', requireAuth(), async (c) => {
  const actor = c.get('actor');
  const orderId = c.req.param('id');
  const sql = createDb(c.env.DATABASE_URL);
  const order = await getOrderById(sql, orderId);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
  }
  assertOrderReadAccess(order, actor);

  const [events, riderState] = await Promise.all([
    getDispatchEvents(sql, orderId),
    order.rider_id
      ? getRiderLocationState(
          { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
          order.rider_id,
        )
      : Promise.resolve(null),
  ]);

  const attribution = analyzeOrderDelays(order, riderState);
  return c.json({
    order_id: order.id,
    status: order.status,
    dispatch_epoch: order.dispatch_epoch,
    forensic_attribution: attribution,
    dispatch_ledger: events,
  });
});
