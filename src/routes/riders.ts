import { Hono } from 'hono';
import { z } from 'zod';
import { getTrackingHubStub } from '../do/dispatch-coordinator.ts';
import { createDb, getActiveOrdersForRider } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { computeDecomposedEta, updateEwmaSpeedMps } from '../lib/geo.ts';
import { rateLimit } from '../lib/ratelimit.ts';
import {
  getRiderLocationState,
  type RedisConfig,
  refreshRiderHeartbeatPipeline,
  writeRiderLocationPipeline,
} from '../lib/redis.ts';
import type { TrackingEvent } from '../types.ts';
import {
  type AppEnv,
  assertRiderSelfOrAdmin,
  getDispatchCoordinatorStub,
  requireAuth,
} from './auth.ts';

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const riderRoutes = new Hono<AppEnv>();

riderRoutes.post('/:id/location', requireAuth(), rateLimit({ bucket: 'rider_location', limit: 60, windowSec: 60 }), async (c) => {
  const riderId = c.req.param('id');
  assertRiderSelfOrAdmin(c, riderId);

  const parsed = locationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid coordinates', {
      issues: parsed.error.issues,
    });
  }

  const nowMs = Date.now();
  const { lat, lng } = parsed.data;
  const redisCfg: RedisConfig = {
    url: c.env.UPSTASH_REDIS_REST_URL,
    token: c.env.UPSTASH_REDIS_REST_TOKEN,
  };

  const prev = await getRiderLocationState(redisCfg, riderId);
  const ewma = updateEwmaSpeedMps(
    prev?.speed_mps ?? null,
    prev?.lat ?? null,
    prev?.lng ?? null,
    prev?.last_seen_ms ?? null,
    lat,
    lng,
    nowMs,
  );

  // Reject GPS teleportation spikes (> 33.33 m/s) from poisoning Redis coordinates or customer ETA.
  if (ewma.spikeRejected && prev) {
    await refreshRiderHeartbeatPipeline(redisCfg, riderId, nowMs);
    return c.json({
      ok: true,
      rider_id: riderId,
      lat: prev.lat,
      lng: prev.lng,
      speed_mps: ewma.speedMps,
      spike_rejected: true,
      recorded_at_ms: nowMs,
    });
  }

  // Write strictly to Upstash Redis (single /pipeline call) — zero DO SQLite / Postgres writes.
  await writeRiderLocationPipeline(redisCfg, {
    rider_id: riderId,
    lat,
    lng,
    speed_mps: ewma.speedMps,
    last_seen_ms: nowMs,
    prev_lat: prev?.lat,
    prev_lng: prev?.lng,
    prev_ts_ms: prev?.last_seen_ms,
  });

  // Fan out live coordinates + updated decomposed ETA to any active orders for this rider.
  c.executionCtx.waitUntil(
    (async () => {
      try {
        const sql = createDb(c.env.DATABASE_URL);
        const activeOrders = await getActiveOrdersForRider(sql, riderId);
        await Promise.all(
          activeOrders.map((order) => {
            const eta = computeDecomposedEta({
              status: order.status,
              pickupLat: order.pickup_lat,
              pickupLng: order.pickup_lng,
              dropoffLat: order.dropoff_lat,
              dropoffLng: order.dropoff_lng,
              riderLat: lat,
              riderLng: lng,
              riderSpeedMps: ewma.speedMps,
              estimatedPrepSec: order.estimated_prep_sec,
              acceptedAtMs: order.accepted_at ? Date.parse(order.accepted_at) : null,
              nowMs,
            });
            const event: TrackingEvent = {
              type: 'RIDER_LOCATION',
              order_id: order.id,
              status: order.status,
              rider_id: riderId,
              lat,
              lng,
              eta_sec: eta.eta_sec,
              eta_breakdown: eta.eta_breakdown,
              dispatch_epoch: order.dispatch_epoch,
              timestamp: new Date(nowMs).toISOString(),
            };
            return getTrackingHubStub(c.env, order.id).fetch('https://tracking-hub/publish', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(event),
            });
          }),
        );
      } catch {
        // Non-fatal background fan-out.
      }
    })(),
  );

  return c.json({
    ok: true,
    rider_id: riderId,
    lat,
    lng,
    speed_mps: ewma.speedMps,
    spike_rejected: ewma.spikeRejected,
    recorded_at_ms: nowMs,
  });
});

riderRoutes.get('/:id/offers', requireAuth(), async (c) => {
  const riderId = c.req.param('id');
  assertRiderSelfOrAdmin(c, riderId);

  const stub = getDispatchCoordinatorStub(c.env);
  const res = await stub.fetch(
    `https://dispatch-coordinator/offers?rider_id=${encodeURIComponent(riderId)}`,
  );
  const data = (await res.json()) as {
    offers: Array<{ offer_id: string; order_id: string }>;
    server_time_ms: number;
  };
  return c.json({ offers: data.offers });
});

riderRoutes.post('/:id/offers/:offerId/accept', requireAuth(), async (c) => {
  const riderId = c.req.param('id');
  const offerId = c.req.param('offerId');
  assertRiderSelfOrAdmin(c, riderId);

  const stub = getDispatchCoordinatorStub(c.env);
  const res = await stub.fetch('https://dispatch-coordinator/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rider_id: riderId, offer_id: offerId }),
  });

  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = body.error as { code?: string; message?: string; details?: Record<string, unknown> } | undefined;
    throw new AppError(
      res.status as 409,
      err?.code ?? 'ACCEPT_REJECTED',
      err?.message ?? 'Offer could not be accepted',
      err?.details,
    );
  }

  if (typeof body.dispatch_epoch === 'number') {
    c.header('X-Dispatch-Epoch', String(body.dispatch_epoch));
  }
  if (typeof body.surge_multiplier === 'number') {
    c.header('X-Surge-Multiplier', String(body.surge_multiplier));
  }
  return c.json(body);
});
