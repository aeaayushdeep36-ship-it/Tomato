import { Hono } from 'hono';
import { z } from 'zod';
import { signJwt } from '../lib/crypto.ts';
import { createDb, insertActorsBatch, type SeedActorRow } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { rateLimit } from '../lib/ratelimit.ts';
import { seedRidersPipeline } from '../lib/redis.ts';
import { type AppEnv, getDispatchCoordinatorStub, requireSecret } from './auth.ts';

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

  const ridersOut: Array<{ id: string; token: string; capacity: number }> = [];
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
