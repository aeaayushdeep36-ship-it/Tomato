import { Hono } from 'hono';
import { z } from 'zod';
import { getTrackingHubStub } from '../do/dispatch-coordinator.ts';
import { signJwt, signWebhookPayload, verifyWebhookSignature } from '../lib/crypto.ts';
import {
  createDb,
  getOrderById,
  insertActorsBatch,
  processPaymentWebhookIdempotent,
  type SeedActorRow,
} from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { rateLimit } from '../lib/ratelimit.ts';
import { seedRidersPipeline } from '../lib/redis.ts';
import type { TrackingEvent } from '../types.ts';
import { type AppEnv, getDispatchCoordinatorStub, requireAuth, requireSecret } from './auth.ts';

const evalActorsSchema = z.object({
  riders: z.number().int().min(0).max(500).default(0),
  restaurants: z.number().int().min(0).max(500).default(0),
  customers: z.number().int().min(0).max(500).default(0),
  near: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

const settlePaymentSchema = z.object({
  order_id: z.string().min(1),
});

function jitterCoord(base: number, maxDeltaDeg = 0.012): number {
  return Number((base + (Math.random() * 2 - 1) * maxDeltaDeg).toFixed(6));
}

export const evalRoutes = new Hono<AppEnv>();

evalRoutes.post('/actors', rateLimit({ bucket: 'eval_actors', limit: 30, windowSec: 60 }), async (c) => {
  if (c.env.ENABLE_EVAL_ENDPOINTS !== 'true') {
    throw new AppError(403, 'EVAL_DISABLED', 'Eval endpoints are disabled on this deployment');
  }

  const parsed = evalActorsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid eval/actors payload', {
      issues: parsed.error.issues,
    });
  }

  const { riders: riderCount, restaurants: restCount, customers: custCount, near, rider_capacity } =
    parsed.data;
  const jwtSecret = requireSecret(c.env.JWT_SECRET, 'JWT_SECRET');
  const batchTag = crypto.randomUUID().replace(/-/g, '').slice(0, 8);

  const dbRows: SeedActorRow[] = [];
  const redisRiders: Array<{ id: string; lat: number; lng: number }> = [];
  const doRiders: Array<{ id: string; capacity: number }> = [];

  const ridersOut: Array<{ id: string; token: string; capacity: number; lat: number; lng: number }> = [];
  const restaurantsOut: Array<{ id: string; token: string }> = [];
  const customersOut: Array<{ id: string; token: string }> = [];

  for (let i = 0; i < riderCount; i++) {
    const id = `rider_${batchTag}_${i + 1}`;
    const lat = jitterCoord(near.lat);
    const lng = jitterCoord(near.lng);
    dbRows.push({ id, role: 'rider', name: `Rider ${i + 1}`, lat, lng, capacity: rider_capacity });
    redisRiders.push({ id, lat, lng });
    doRiders.push({ id, capacity: rider_capacity });
    ridersOut.push({
      id,
      token: await signJwt({ id, role: 'rider' }, jwtSecret),
      capacity: rider_capacity,
      lat,
      lng,
    });
  }

  for (let i = 0; i < restCount; i++) {
    const id = `rest_${batchTag}_${i + 1}`;
    const lat = jitterCoord(near.lat, 0.008);
    const lng = jitterCoord(near.lng, 0.008);
    dbRows.push({ id, role: 'restaurant', name: `Restaurant ${i + 1}`, lat, lng, capacity: 0 });
    restaurantsOut.push({ id, token: await signJwt({ id, role: 'restaurant' }, jwtSecret) });
  }

  for (let i = 0; i < custCount; i++) {
    const id = `cust_${batchTag}_${i + 1}`;
    const lat = jitterCoord(near.lat, 0.015);
    const lng = jitterCoord(near.lng, 0.015);
    dbRows.push({ id, role: 'customer', name: `Customer ${i + 1}`, lat, lng, capacity: 0 });
    customersOut.push({ id, token: await signJwt({ id, role: 'customer' }, jwtSecret) });
  }

  // Strictly 3 batched subrequests total: 1 Neon unnest + 1 Upstash /pipeline + 1 internal DO RPC.
  const sql = createDb(c.env.DATABASE_URL);
  const doStub = getDispatchCoordinatorStub(c.env);

  await Promise.all([
    insertActorsBatch(sql, dbRows),
    redisRiders.length > 0
      ? seedRidersPipeline(
          { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
          redisRiders,
        )
      : Promise.resolve(),
    doRiders.length > 0
      ? doStub.fetch('https://dispatch-coordinator/seed-riders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ riders: doRiders }),
        })
      : Promise.resolve(),
  ]);

  return c.json(
    {
      riders: ridersOut,
      restaurants: restaurantsOut,
      customers: customersOut,
    },
    201,
  );
});

evalRoutes.post(
  '/settle-payment',
  requireAuth(),
  rateLimit({ bucket: 'eval_settle_payment', limit: 60, windowSec: 60 }),
  async (c) => {
    if (c.env.ENABLE_EVAL_ENDPOINTS !== 'true') {
      throw new AppError(403, 'EVAL_DISABLED', 'Eval endpoints are disabled on this deployment');
    }

    const parsed = settlePaymentSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid settle-payment payload', {
        issues: parsed.error.issues,
      });
    }

    const actor = c.get('actor');
    const sql = createDb(c.env.DATABASE_URL);
    const order = await getOrderById(sql, parsed.data.order_id);
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${parsed.data.order_id} not found`);
    }

    const authorized =
      actor.role === 'admin' ||
      (actor.role === 'customer' && actor.id === order.customer_id) ||
      (actor.role === 'restaurant' && actor.id === order.restaurant_id);
    if (!authorized) {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to settle payment for this order');
    }

    const secret = requireSecret(c.env.PAYMENT_WEBHOOK_SECRET, 'PAYMENT_WEBHOOK_SECRET');
    const webhookId = `evt_eval_${order.id}`;
    const rawBody = JSON.stringify({
      id: webhookId,
      type: 'payment.succeeded',
      data: {
        order_id: order.id,
        amount: order.total,
      },
    });
    const signature = await signWebhookPayload(rawBody, secret);
    const check = await verifyWebhookSignature(rawBody, signature, secret);
    if (!check.valid) {
      throw new AppError(500, 'WEBHOOK_SIGN_FAILED', check.reason);
    }

    const result = await processPaymentWebhookIdempotent(sql, {
      webhookId,
      orderId: order.id,
      eventType: 'payment.succeeded',
      amount: order.total,
      signatureTs: check.timestampSec,
    });
    if (!result.order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${order.id} not found`);
    }

    if (!result.replayed && result.order.status !== 'CANCELLED') {
      const event: TrackingEvent = {
        type: 'STATUS_CHANGED',
        order_id: result.order.id,
        status: result.order.status,
        rider_id: result.order.rider_id,
        dispatch_epoch: result.order.dispatch_epoch,
        timestamp: new Date().toISOString(),
      };
      c.executionCtx.waitUntil(
        getTrackingHubStub(c.env, result.order.id).fetch('https://tracking-hub/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
        }),
      );
    }

    return c.json({
      ok: true,
      replayed: result.replayed,
      order_id: result.order.id,
      status: result.order.status,
      payment_status: result.order.payment_status,
    });
  },
);
