import { DurableObject } from 'cloudflare:workers';
import { applyDispatchSyncToPostgres, createDb } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { evictStaleRiders, findNearestOnlineRiders, type RedisConfig } from '../lib/redis.ts';
import type { DispatchQueueMessage, Env, TrackingEvent } from '../types.ts';
import {
  DispatchEngine,
  RADIUS_STEPS_KM,
  type DispatchOrderRow,
  type DispatchStore,
  type OfferRow,
  type OutboxEventPayload,
  type RiderRow,
  type ScheduledJobRow,
} from './dispatch-engine.ts';

class SqliteDispatchStore implements DispatchStore {
  constructor(private readonly sql: SqlStorage) {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS riders (
        id TEXT PRIMARY KEY,
        capacity INTEGER NOT NULL,
        active_orders INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS dispatch_orders (
        order_id TEXT PRIMARY KEY,
        restaurant_id TEXT NOT NULL,
        pickup_lat REAL NOT NULL,
        pickup_lng REAL NOT NULL,
        dropoff_lat REAL NOT NULL,
        dropoff_lng REAL NOT NULL,
        status TEXT NOT NULL,
        assigned_rider_id TEXT,
        current_epoch INTEGER NOT NULL DEFAULT 0,
        radius_step INTEGER NOT NULL DEFAULT 0,
        tried_riders TEXT NOT NULL DEFAULT '[]',
        offer_cascade_count INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS offers (
        offer_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        rider_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        status TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        batched_with_order_id TEXT,
        surge_multiplier REAL NOT NULL DEFAULT 1.0
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS scheduled_jobs (
        job_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        due_at_ms INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING'
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS idx_jobs_due ON scheduled_jobs (due_at_ms) WHERE status = 'PENDING';

      CREATE TABLE IF NOT EXISTS outbox_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING'
      );
    `);
    // Safe idempotent column migration for existing local DO SQLite state.
    try { this.sql.exec('ALTER TABLE offers ADD COLUMN batched_with_order_id TEXT'); } catch { /* exists */ }
    try { this.sql.exec('ALTER TABLE offers ADD COLUMN surge_multiplier REAL NOT NULL DEFAULT 1.0'); } catch { /* exists */ }
  }

  getRider(id: string): RiderRow | null {
    const row = this.sql.exec('SELECT id, capacity, active_orders FROM riders WHERE id = ?', id).toArray()[0];
    if (!row) return null;
    return { id: String(row.id), capacity: Number(row.capacity), active_orders: Number(row.active_orders) };
  }

  upsertRider(r: RiderRow): void {
    this.sql.exec(
      `INSERT INTO riders (id, capacity, active_orders) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET capacity = excluded.capacity, active_orders = excluded.active_orders`,
      r.id,
      r.capacity,
      r.active_orders,
    );
  }

  getOrder(orderId: string): DispatchOrderRow | null {
    const row = this.sql.exec('SELECT * FROM dispatch_orders WHERE order_id = ?', orderId).toArray()[0];
    if (!row) return null;
    return {
      order_id: String(row.order_id),
      restaurant_id: String(row.restaurant_id),
      pickup_lat: Number(row.pickup_lat),
      pickup_lng: Number(row.pickup_lng),
      dropoff_lat: Number(row.dropoff_lat),
      dropoff_lng: Number(row.dropoff_lng),
      status: String(row.status) as DispatchOrderRow['status'],
      assigned_rider_id: row.assigned_rider_id ? String(row.assigned_rider_id) : null,
      current_epoch: Number(row.current_epoch),
      radius_step: Number(row.radius_step),
      tried_riders: JSON.parse(String(row.tried_riders ?? '[]')) as string[],
      offer_cascade_count: Number(row.offer_cascade_count),
      updated_at_ms: Number(row.updated_at_ms),
    };
  }

  listAssignedOrdersForRider(riderId: string): DispatchOrderRow[] {
    return this.sql
      .exec(
        `SELECT * FROM dispatch_orders WHERE assigned_rider_id = ? AND status IN ('ASSIGNED', 'PICKED_UP')`,
        riderId,
      )
      .toArray()
      .map((row) => ({
        order_id: String(row.order_id),
        restaurant_id: String(row.restaurant_id),
        pickup_lat: Number(row.pickup_lat),
        pickup_lng: Number(row.pickup_lng),
        dropoff_lat: Number(row.dropoff_lat),
        dropoff_lng: Number(row.dropoff_lng),
        status: String(row.status) as DispatchOrderRow['status'],
        assigned_rider_id: row.assigned_rider_id ? String(row.assigned_rider_id) : null,
        current_epoch: Number(row.current_epoch),
        radius_step: Number(row.radius_step),
        tried_riders: JSON.parse(String(row.tried_riders ?? '[]')) as string[],
        offer_cascade_count: Number(row.offer_cascade_count),
        updated_at_ms: Number(row.updated_at_ms),
      }));
  }

  getDemandSupplyStats(): { pendingOrders: number; freeSlots: number } {
    const pendingRow = this.sql
      .exec(`SELECT COUNT(*) AS cnt FROM dispatch_orders WHERE status IN ('READY', 'OFFERED')`)
      .toArray()[0];
    const supplyRow = this.sql
      .exec(`SELECT COALESCE(SUM(MAX(0, capacity - active_orders)), 0) AS slots FROM riders`)
      .toArray()[0];
    return {
      pendingOrders: Number(pendingRow?.cnt ?? 0),
      freeSlots: Number(supplyRow?.slots ?? 0),
    };
  }

  upsertOrder(o: DispatchOrderRow): void {
    this.sql.exec(
      `INSERT INTO dispatch_orders (
        order_id, restaurant_id, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
        status, assigned_rider_id, current_epoch, radius_step, tried_riders, offer_cascade_count, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        status = excluded.status,
        assigned_rider_id = excluded.assigned_rider_id,
        current_epoch = excluded.current_epoch,
        radius_step = excluded.radius_step,
        tried_riders = excluded.tried_riders,
        offer_cascade_count = excluded.offer_cascade_count,
        updated_at_ms = excluded.updated_at_ms`,
      o.order_id,
      o.restaurant_id,
      o.pickup_lat,
      o.pickup_lng,
      o.dropoff_lat,
      o.dropoff_lng,
      o.status,
      o.assigned_rider_id,
      o.current_epoch,
      o.radius_step,
      JSON.stringify(o.tried_riders),
      o.offer_cascade_count,
      o.updated_at_ms,
    );
  }

  getOffer(offerId: string): OfferRow | null {
    const row = this.sql.exec('SELECT * FROM offers WHERE offer_id = ?', offerId).toArray()[0];
    if (!row) return null;
    return {
      offer_id: String(row.offer_id),
      order_id: String(row.order_id),
      rider_id: String(row.rider_id),
      epoch: Number(row.epoch),
      status: String(row.status) as OfferRow['status'],
      expires_at_ms: Number(row.expires_at_ms),
      created_at_ms: Number(row.created_at_ms),
      batched_with_order_id: row.batched_with_order_id ? String(row.batched_with_order_id) : null,
      surge_multiplier: Number(row.surge_multiplier ?? 1.0),
    };
  }

  listActiveOffersForRider(riderId: string, nowMs: number): OfferRow[] {
    return this.sql
      .exec(
        `SELECT * FROM offers WHERE rider_id = ? AND status = 'OFFERED' AND expires_at_ms > ? ORDER BY created_at_ms ASC`,
        riderId,
        nowMs,
      )
      .toArray()
      .map((row) => ({
        offer_id: String(row.offer_id),
        order_id: String(row.order_id),
        rider_id: String(row.rider_id),
        epoch: Number(row.epoch),
        status: String(row.status) as OfferRow['status'],
        expires_at_ms: Number(row.expires_at_ms),
        created_at_ms: Number(row.created_at_ms),
        batched_with_order_id: row.batched_with_order_id ? String(row.batched_with_order_id) : null,
        surge_multiplier: Number(row.surge_multiplier ?? 1.0),
      }));
  }

  upsertOffer(o: OfferRow): void {
    this.sql.exec(
      `INSERT INTO offers (offer_id, order_id, rider_id, epoch, status, expires_at_ms, created_at_ms, batched_with_order_id, surge_multiplier)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(offer_id) DO UPDATE SET status = excluded.status`,
      o.offer_id,
      o.order_id,
      o.rider_id,
      o.epoch,
      o.status,
      o.expires_at_ms,
      o.created_at_ms,
      o.batched_with_order_id ?? null,
      o.surge_multiplier ?? 1.0,
    );
  }

  cancelOffersForOrder(orderId: string): void {
    this.sql.exec(`UPDATE offers SET status = 'CANCELLED' WHERE order_id = ? AND status = 'OFFERED'`, orderId);
    this.sql.exec(
      `UPDATE scheduled_jobs SET status = 'CANCELLED'
       WHERE kind = 'OFFER_TIMEOUT' AND status = 'PENDING'
         AND entity_id IN (SELECT offer_id FROM offers WHERE order_id = ?)`,
      orderId,
    );
  }

  upsertJob(job: ScheduledJobRow): void {
    this.sql.exec(
      `INSERT INTO scheduled_jobs (job_id, kind, entity_id, epoch, due_at_ms, status)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(job_id) DO UPDATE SET due_at_ms = excluded.due_at_ms, status = excluded.status`,
      job.job_id,
      job.kind,
      job.entity_id,
      job.epoch,
      job.due_at_ms,
      job.status,
    );
  }

  cancelJobsForEntity(entityId: string, kind: ScheduledJobRow['kind']): void {
    this.sql.exec(
      `UPDATE scheduled_jobs SET status = 'CANCELLED' WHERE entity_id = ? AND kind = ? AND status = 'PENDING'`,
      entityId,
      kind,
    );
  }

  listDueJobs(nowMs: number, limit: number): ScheduledJobRow[] {
    return this.sql
      .exec(
        `SELECT * FROM scheduled_jobs WHERE status = 'PENDING' AND due_at_ms <= ? ORDER BY due_at_ms ASC LIMIT ?`,
        nowMs,
        limit,
      )
      .toArray()
      .map((row) => ({
        job_id: String(row.job_id),
        kind: String(row.kind) as ScheduledJobRow['kind'],
        entity_id: String(row.entity_id),
        epoch: Number(row.epoch),
        due_at_ms: Number(row.due_at_ms),
        status: String(row.status) as ScheduledJobRow['status'],
      }));
  }

  getEarliestPendingJobDueMs(): number | null {
    const row = this.sql
      .exec(`SELECT MIN(due_at_ms) AS next_due FROM scheduled_jobs WHERE status = 'PENDING'`)
      .toArray()[0];
    if (!row || row.next_due === null || row.next_due === undefined) return null;
    return Number(row.next_due);
  }

  enqueueOutbox(event: OutboxEventPayload): void {
    this.sql.exec(
      `INSERT OR IGNORE INTO outbox_events (event_id, payload, status) VALUES (?, ?, 'PENDING')`,
      event.event_id,
      JSON.stringify(event),
    );
  }

  listPendingOutbox(limit: number): Array<{ seq: number; event: OutboxEventPayload }> {
    return this.sql
      .exec(`SELECT seq, payload FROM outbox_events WHERE status = 'PENDING' ORDER BY seq ASC LIMIT ?`, limit)
      .toArray()
      .map((row) => ({
        seq: Number(row.seq),
        event: JSON.parse(String(row.payload)) as OutboxEventPayload,
      }));
  }

  markOutboxSent(seqs: number[]): void {
    for (const seq of seqs) {
      this.sql.exec(`UPDATE outbox_events SET status = 'SENT' WHERE seq = ?`, seq);
    }
  }
}

export function getTrackingHubStub(env: Env, orderId: string): DurableObjectStub {
  const shardCount = Math.max(1, Number(env.TRACKING_SHARD_COUNT ?? '4'));
  let hash = 0;
  for (let i = 0; i < orderId.length; i++) {
    hash = (hash * 31 + orderId.charCodeAt(i)) >>> 0;
  }
  const shard = hash % shardCount;
  const id = env.TRACKING_HUB.idFromName(`hub-${shard}`);
  return env.TRACKING_HUB.get(id);
}

export class DispatchCoordinatorDO extends DurableObject<Env> {
  private readonly store: SqliteDispatchStore;
  private readonly engine: DispatchEngine;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqliteDispatchStore(ctx.storage.sql);
    this.engine = new DispatchEngine(this.store);
  }

  private getRedisConfig(): RedisConfig {
    return {
      url: this.env.UPSTASH_REDIS_REST_URL,
      token: this.env.UPSTASH_REDIS_REST_TOKEN,
    };
  }

  private async armNextAlarm(): Promise<void> {
    const nextDue = this.store.getEarliestPendingJobDueMs();
    if (nextDue === null) return;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (currentAlarm === null || nextDue < currentAlarm) {
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 50, nextDue));
    }
  }

  private outboxFlushPromise: Promise<void> | null = null;

  private async flushOutbox(): Promise<void> {
    if (!this.env.DATABASE_URL) return;
    if (this.outboxFlushPromise) {
      await this.outboxFlushPromise;
      return;
    }
    this.outboxFlushPromise = (async () => {
      const sql = createDb(this.env.DATABASE_URL);
      for (let round = 0; round < 4; round++) {
        const pending = this.store.listPendingOutbox(25);
        if (pending.length === 0) break;
        const sent: number[] = [];
        for (const item of pending) {
          try {
            await applyDispatchSyncToPostgres(sql, item.event);
            sent.push(item.seq);
          } catch {
            break;
          }
        }
        if (sent.length > 0) {
          this.store.markOutboxSent(sent);
        } else {
          break;
        }
      }
    })().finally(() => {
      this.outboxFlushPromise = null;
    });
    await this.outboxFlushPromise;
  }

  private async publishTrackingEvent(event: TrackingEvent): Promise<void> {
    try {
      const stub = getTrackingHubStub(this.env, event.order_id);
      await stub.fetch('https://tracking-hub/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      });
    } catch {
      // Non-fatal: SSE clients recover via Last-Event-ID or snapshot.
    }
  }

  private async attemptOfferWithExpansion(orderId: string): Promise<void> {
    const redisCfg = this.getRedisConfig();
    for (let step = 0; step < RADIUS_STEPS_KM.length; step++) {
      const order = this.store.getOrder(orderId);
      if (!order || order.status !== 'READY') return;

      const surge = this.engine.getCurrentSurgeMultiplier();
      const effectiveStep = surge >= 1.25 && order.radius_step === 0 ? 1 : order.radius_step;
      const radiusKm = RADIUS_STEPS_KM[effectiveStep] ?? 15;
      const nearby = await findNearestOnlineRiders(
        redisCfg,
        order.pickup_lat,
        order.pickup_lng,
        radiusKm,
      );
      const candidateIds = nearby.map((n) => n.rider_id);

      const res = this.ctx.storage.transactionSync(() =>
        this.engine.offerToCandidate(orderId, candidateIds, Date.now()),
      );

      if (res.outcome === 'OFFERED') {
        await this.armNextAlarm();
        this.ctx.waitUntil(this.flushOutbox());
        this.ctx.waitUntil(
          this.publishTrackingEvent({
            type: 'OFFER_SENT',
            order_id: orderId,
            status: 'READY',
            rider_id: res.offer.rider_id,
            dispatch_epoch: res.offer.epoch,
            timestamp: new Date().toISOString(),
          }),
        );
        return;
      }
      if (res.outcome !== 'EXPAND_RADIUS') {
        this.ctx.waitUntil(this.flushOutbox());
        return;
      }
    }
  }

  override async alarm(): Promise<void> {
    const nowMs = Date.now();
    const cascadeOrderIds = this.ctx.storage.transactionSync(() =>
      this.engine.processDueOfferTimeouts(nowMs),
    );

    // Opportunistically evict >60s silent riders from Upstash Redis.
    try {
      await evictStaleRiders(this.getRedisConfig(), nowMs);
    } catch {
      // Ignore transient Redis error during sweep.
    }

    for (const orderId of cascadeOrderIds) {
      await this.attemptOfferWithExpansion(orderId);
    }

    await this.flushOutbox();
    await this.armNextAlarm();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === 'POST' && url.pathname === '/seed-riders') {
        const body = (await request.json()) as { riders: Array<{ id: string; capacity: number }> };
        this.ctx.storage.transactionSync(() => this.engine.seedRiders(body.riders));
        return Response.json({ ok: true, count: body.riders.length });
      }

      if (request.method === 'POST' && url.pathname === '/dispatch') {
        const msg = (await request.json()) as DispatchQueueMessage;
        this.ctx.storage.transactionSync(() => this.engine.registerReadyOrder(msg, Date.now()));
        await this.attemptOfferWithExpansion(msg.order_id);
        return Response.json({ ok: true });
      }

      if (request.method === 'GET' && url.pathname === '/offers') {
        const riderId = url.searchParams.get('rider_id') ?? '';
        const offers = this.engine.listOffersForRider(riderId, Date.now());
        return Response.json({
          offers: offers.map((o) => ({
            offer_id: o.offer_id,
            order_id: o.order_id,
            batched_with_order_id: o.batched_with_order_id ?? null,
            surge_multiplier: o.surge_multiplier ?? 1.0,
          })),
          server_time_ms: Date.now(),
        });
      }

      if (request.method === 'POST' && url.pathname === '/accept') {
        const body = (await request.json()) as { rider_id: string; offer_id: string };
        const result = this.ctx.storage.transactionSync(() =>
          this.engine.acceptOffer(body.rider_id, body.offer_id, Date.now()),
        );
        await this.flushOutbox();
        await this.armNextAlarm();
        await this.publishTrackingEvent({
          type: 'RIDER_ASSIGNED',
          order_id: result.order.order_id,
          status: 'READY',
          rider_id: result.rider.id,
          dispatch_epoch: result.order.current_epoch,
          timestamp: new Date().toISOString(),
        });
        return Response.json({
          ok: true,
          order_id: result.order.order_id,
          offer_id: result.offer.offer_id,
          rider_id: result.rider.id,
          dispatch_epoch: result.order.current_epoch,
          active_orders: result.rider.active_orders,
          capacity: result.rider.capacity,
          surge_multiplier: result.offer.surge_multiplier ?? 1.0,
          batched_with_order_id: result.offer.batched_with_order_id ?? null,
        });
      }

      if (request.method === 'POST' && url.pathname === '/cancel') {
        const body = (await request.json()) as { order_id: string };
        const res = this.ctx.storage.transactionSync(() =>
          this.engine.cancelOrder(body.order_id, Date.now()),
        );
        await this.flushOutbox();
        await this.armNextAlarm();
        return Response.json({ ok: true, ...res });
      }

      if (request.method === 'POST' && url.pathname === '/picked-up') {
        const body = (await request.json()) as { order_id: string };
        this.ctx.storage.transactionSync(() => this.engine.markPickedUp(body.order_id, Date.now()));
        return Response.json({ ok: true });
      }

      if (request.method === 'POST' && url.pathname === '/delivered') {
        const body = (await request.json()) as { order_id: string };
        const res = this.ctx.storage.transactionSync(() =>
          this.engine.markDelivered(body.order_id, Date.now()),
        );
        return Response.json({ ok: true, ...res });
      }

      return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown DO route' } }, { status: 404 });
    } catch (err) {
      if (err instanceof AppError) {
        return Response.json(
          { error: { code: err.code, message: err.message, details: err.details } },
          { status: err.status },
        );
      }
      const message = err instanceof Error ? err.message : 'DO internal error';
      return Response.json({ error: { code: 'DO_ERROR', message } }, { status: 500 });
    }
  }
}
