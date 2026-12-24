import { AppError } from '../lib/errors.ts';
import { haversineMeters } from '../lib/geo.ts';

export const OFFER_TIMEOUT_MS = 30_000;
export const RADIUS_STEPS_KM = [3, 6, 10, 15] as const;
export const MAX_OFFER_ATTEMPTS = 5;
export const BATCH_MAX_PICKUP_DIST_M = 1_000;
export const BATCH_MAX_DROPOFF_DIST_M = 1_500;

export function computeSurgeMultiplier(pendingOrders: number, freeSlots: number): number {
  const ratio = pendingOrders / Math.max(1, freeSlots);
  if (ratio >= 1.5) return 1.75;
  if (ratio >= 1.0) return 1.5;
  if (ratio >= 0.6) return 1.25;
  return 1.0;
}

export function isRouteBatchCompatible(
  existing: Pick<DispatchOrderRow, 'pickup_lat' | 'pickup_lng' | 'dropoff_lat' | 'dropoff_lng'>,
  incoming: Pick<DispatchOrderRow, 'pickup_lat' | 'pickup_lng' | 'dropoff_lat' | 'dropoff_lng'>,
): boolean {
  const pickupDist = haversineMeters(
    existing.pickup_lat,
    existing.pickup_lng,
    incoming.pickup_lat,
    incoming.pickup_lng,
  );
  if (pickupDist > BATCH_MAX_PICKUP_DIST_M) return false;
  const dropoffDist = haversineMeters(
    existing.dropoff_lat,
    existing.dropoff_lng,
    incoming.dropoff_lat,
    incoming.dropoff_lng,
  );
  return dropoffDist <= BATCH_MAX_DROPOFF_DIST_M;
}

export interface RiderRow {
  id: string;
  capacity: number;
  active_orders: number;
}

export interface DispatchOrderRow {
  order_id: string;
  restaurant_id: string;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  status: 'READY' | 'OFFERED' | 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED' | 'UNASSIGNABLE';
  assigned_rider_id: string | null;
  current_epoch: number;
  radius_step: number;
  tried_riders: string[];
  offer_cascade_count: number;
  updated_at_ms: number;
}

export interface OfferRow {
  offer_id: string;
  order_id: string;
  rider_id: string;
  epoch: number;
  status: 'OFFERED' | 'ACCEPTED' | 'TIMED_OUT' | 'CANCELLED';
  expires_at_ms: number;
  created_at_ms: number;
  batched_with_order_id?: string | null;
  surge_multiplier?: number;
}

export interface ScheduledJobRow {
  job_id: string;
  kind: 'OFFER_TIMEOUT' | 'OFFLINE_SWEEP';
  entity_id: string;
  epoch: number;
  due_at_ms: number;
  status: 'PENDING' | 'DONE' | 'CANCELLED';
}

export interface OutboxEventPayload {
  event_id: string;
  order_id: string;
  rider_id?: string | null;
  offer_id?: string | null;
  dispatch_epoch: number;
  event_type: string;
  prev_status?: string | null;
  new_status?: string | null;
  active_orders_after?: number | null;
  rider_capacity?: number | null;
  offer_cascade_count?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Storage abstraction implemented by both Cloudflare DO SQLite (production)
 * and an in-memory adapter (deterministic concurrency tests).
 */
export interface DispatchStore {
  getRider(id: string): RiderRow | null;
  upsertRider(rider: RiderRow): void;
  getOrder(orderId: string): DispatchOrderRow | null;
  listAssignedOrdersForRider(riderId: string): DispatchOrderRow[];
  getDemandSupplyStats(): { pendingOrders: number; freeSlots: number };
  upsertOrder(order: DispatchOrderRow): void;
  getOffer(offerId: string): OfferRow | null;
  listActiveOffersForRider(riderId: string, nowMs: number): OfferRow[];
  upsertOffer(offer: OfferRow): void;
  cancelOffersForOrder(orderId: string): void;
  upsertJob(job: ScheduledJobRow): void;
  cancelJobsForEntity(entityId: string, kind: ScheduledJobRow['kind']): void;
  listDueJobs(nowMs: number, limit: number): ScheduledJobRow[];
  getEarliestPendingJobDueMs(): number | null;
  enqueueOutbox(event: OutboxEventPayload): void;
  listPendingOutbox(limit: number): Array<{ seq: number; event: OutboxEventPayload }>;
  markOutboxSent(seqs: number[]): void;
}

/**
 * Single-writer linearizable dispatch state machine.
 * Enforces zero double assignment, rider capacity caps, monotonic fencing epochs,
 * 30s timeout cascades, and atomic cancellation capacity release.
 */
export class DispatchEngine {
  constructor(private readonly store: DispatchStore) {}

  seedRiders(riders: Array<{ id: string; capacity: number }>): void {
    for (const r of riders) {
      const existing = this.store.getRider(r.id);
      this.store.upsertRider({
        id: r.id,
        capacity: r.capacity,
        active_orders: existing ? existing.active_orders : 0,
      });
    }
  }

  registerReadyOrder(input: {
    order_id: string;
    restaurant_id: string;
    pickup_lat: number;
    pickup_lng: number;
    dropoff_lat: number;
    dropoff_lng: number;
  }, nowMs = Date.now()): DispatchOrderRow {
    const existing = this.store.getOrder(input.order_id);
    if (existing) return existing;

    const order: DispatchOrderRow = {
      ...input,
      status: 'READY',
      assigned_rider_id: null,
      current_epoch: 0,
      radius_step: 0,
      tried_riders: [],
      offer_cascade_count: 0,
      updated_at_ms: nowMs,
    };
    this.store.upsertOrder(order);
    return order;
  }

  getCurrentSurgeMultiplier(): number {
    const { pendingOrders, freeSlots } = this.store.getDemandSupplyStats();
    return computeSurgeMultiplier(pendingOrders, freeSlots);
  }

  /**
   * Attempts to offer a READY/re-queued order to the best eligible candidate rider:
   *  - Pass 1: 2-order route batching (rider with 1 active order & compatible pickup/dropoff).
   *  - Pass 2: Nearest idle rider (active_orders === 0).
   *  - Pass 3: Surge fallback (if surge >= 1.25x, any rider with remaining capacity).
   */
  offerToCandidate(
    orderId: string,
    candidateRiderIds: string[],
    nowMs = Date.now(),
  ):
    | { outcome: 'OFFERED'; offer: OfferRow; order: DispatchOrderRow }
    | { outcome: 'EXPAND_RADIUS'; nextRadiusKm: number; order: DispatchOrderRow }
    | { outcome: 'EXHAUSTED'; order: DispatchOrderRow }
    | { outcome: 'SKIPPED'; reason: string } {
    const order = this.store.getOrder(orderId);
    if (!order) return { outcome: 'SKIPPED', reason: 'ORDER_NOT_FOUND' };
    if (order.status !== 'READY') {
      return { outcome: 'SKIPPED', reason: `ORDER_STATUS_${order.status}` };
    }
    if (order.offer_cascade_count >= MAX_OFFER_ATTEMPTS) {
      order.status = 'UNASSIGNABLE';
      order.updated_at_ms = nowMs;
      this.store.upsertOrder(order);
      this.store.enqueueOutbox({
        event_id: crypto.randomUUID(),
        order_id: orderId,
        dispatch_epoch: order.current_epoch,
        event_type: 'DISPATCH_EXHAUSTED',
        prev_status: 'READY',
        new_status: 'UNASSIGNABLE',
        offer_cascade_count: order.offer_cascade_count,
      });
      return { outcome: 'EXHAUSTED', order };
    }

    const surgeMultiplier = this.getCurrentSurgeMultiplier();
    const triedSet = new Set(order.tried_riders);
    const eligible: Array<{ rider: RiderRow; pendingCount: number; effectiveLoad: number }> = [];
    for (const riderId of candidateRiderIds) {
      if (triedSet.has(riderId)) continue;
      const rider = this.store.getRider(riderId);
      if (!rider) continue;
      if (rider.active_orders >= rider.capacity) continue;
      const pendingCount = this.store.listActiveOffersForRider(rider.id, nowMs).length;
      eligible.push({
        rider,
        pendingCount,
        effectiveLoad: rider.active_orders + pendingCount,
      });
    }

    let chosen: RiderRow | null = null;
    let batchedWithOrderId: string | null = null;

    // Pass 1: 2-order route batching with compatible pre-pickup (ASSIGNED) order and unreserved capacity
    // Never divert a rider who has already marked PICKED_UP (hot food already in bag).
    for (const { rider, effectiveLoad } of eligible) {
      if (rider.active_orders > 0 && effectiveLoad < rider.capacity) {
        const activeOrders = this.store.listAssignedOrdersForRider(rider.id);
        const match = activeOrders.find(
          (ao) => ao.status === 'ASSIGNED' && isRouteBatchCompatible(ao, order),
        );
        if (match) {
          chosen = rider;
          batchedWithOrderId = match.order_id;
          break;
        }
      }
    }

    // Pass 2: Nearest truly free rider (0 active orders AND 0 pending offers)
    if (!chosen) {
      chosen = eligible.find((c) => c.effectiveLoad === 0)?.rider ?? null;
    }

    // Pass 3: Idle riders with unreserved capacity (spreads concurrent bursts evenly before piling)
    if (!chosen) {
      const idleUnreserved = eligible.filter((c) => c.rider.active_orders === 0 && c.effectiveLoad < c.rider.capacity);
      if (idleUnreserved.length > 0) {
        idleUnreserved.sort((a, b) => a.effectiveLoad - b.effectiveLoad);
        chosen = idleUnreserved[0]!.rider;
      }
    }

    // Pass 4: Surge fallback — under surge (>= 1.25x), allow any rider with unreserved capacity
    if (!chosen && surgeMultiplier >= 1.25) {
      const unreserved = eligible.filter((c) => c.effectiveLoad < c.rider.capacity);
      if (unreserved.length > 0) {
        unreserved.sort((a, b) => a.effectiveLoad - b.effectiveLoad);
        chosen = unreserved[0]!.rider;
      }
    }

    // Pass 5: Overflow spread — if all eligible riders have pending offers filling capacity,
    // spread evenly by lowest effectiveLoad instead of prematurely marking UNASSIGNABLE.
    if (!chosen && eligible.length > 0) {
      const byLoad = [...eligible].sort((a, b) => a.effectiveLoad - b.effectiveLoad);
      chosen = byLoad[0]!.rider;
    }

    if (!chosen) {
      const nextStep = order.radius_step + 1;
      if (nextStep < RADIUS_STEPS_KM.length) {
        order.radius_step = nextStep;
        order.updated_at_ms = nowMs;
        this.store.upsertOrder(order);
        return { outcome: 'EXPAND_RADIUS', nextRadiusKm: RADIUS_STEPS_KM[nextStep]!, order };
      }
      order.status = 'UNASSIGNABLE';
      order.updated_at_ms = nowMs;
      this.store.upsertOrder(order);
      return { outcome: 'EXHAUSTED', order };
    }

    const nextEpoch = order.current_epoch + 1;
    const offerId = `off_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const expiresAtMs = nowMs + OFFER_TIMEOUT_MS;

    order.current_epoch = nextEpoch;
    order.status = 'OFFERED';
    order.tried_riders = [...order.tried_riders, chosen.id];
    order.offer_cascade_count += 1;
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);

    const offer: OfferRow = {
      offer_id: offerId,
      order_id: orderId,
      rider_id: chosen.id,
      epoch: nextEpoch,
      status: 'OFFERED',
      expires_at_ms: expiresAtMs,
      created_at_ms: nowMs,
      batched_with_order_id: batchedWithOrderId,
      surge_multiplier: surgeMultiplier,
    };
    this.store.upsertOffer(offer);

    this.store.upsertJob({
      job_id: `timeout:${offerId}`,
      kind: 'OFFER_TIMEOUT',
      entity_id: offerId,
      epoch: nextEpoch,
      due_at_ms: expiresAtMs,
      status: 'PENDING',
    });

    this.store.enqueueOutbox({
      event_id: crypto.randomUUID(),
      order_id: orderId,
      rider_id: chosen.id,
      offer_id: offerId,
      dispatch_epoch: nextEpoch,
      event_type: 'OFFER_SENT',
      prev_status: 'READY',
      new_status: 'OFFERED',
      offer_cascade_count: order.offer_cascade_count,
      metadata: {
        expires_at_ms: expiresAtMs,
        radius_km: RADIUS_STEPS_KM[order.radius_step],
        surge_multiplier: surgeMultiplier,
        batched_with_order_id: batchedWithOrderId,
      },
    });

    return { outcome: 'OFFERED', offer, order };
  }

  /**
   * Atomic offer acceptance with 4 fencing guards + rider capacity check.
   */
  acceptOffer(
    riderId: string,
    offerId: string,
    nowMs = Date.now(),
  ): { order: DispatchOrderRow; offer: OfferRow; rider: RiderRow } {
    const offer = this.store.getOffer(offerId);
    if (!offer) {
      throw new AppError(404, 'OFFER_NOT_FOUND', `Offer ${offerId} not found`);
    }
    if (offer.rider_id !== riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Offer does not belong to this rider');
    }

    const order = this.store.getOrder(offer.order_id);
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${offer.order_id} not found`);
    }

    // Fencing guards: reject stale epoch, expired timestamp, or already-assigned/cancelled order.
    if (
      offer.status !== 'OFFERED' ||
      offer.epoch !== order.current_epoch ||
      offer.expires_at_ms <= nowMs ||
      order.status !== 'OFFERED' ||
      order.assigned_rider_id !== null
    ) {
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer is expired, superseded, or no longer active', {
        offer_id: offer.offer_id,
        offer_status: offer.status,
        offer_epoch: offer.epoch,
        current_epoch: order.current_epoch,
        expired_at_ms: offer.expires_at_ms,
        order_status: order.status,
      });
    }

    const rider = this.store.getRider(riderId);
    if (!rider) {
      throw new AppError(404, 'RIDER_NOT_FOUND', `Rider ${riderId} not found`);
    }
    if (rider.active_orders >= rider.capacity) {
      throw new AppError(409, 'RIDER_AT_CAPACITY', 'Rider has reached maximum concurrent order capacity', {
        rider_id: riderId,
        active_orders: rider.active_orders,
        capacity: rider.capacity,
      });
    }

    // Commit atomically.
    offer.status = 'ACCEPTED';
    this.store.upsertOffer(offer);

    order.status = 'ASSIGNED';
    order.assigned_rider_id = riderId;
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);

    rider.active_orders += 1;
    this.store.upsertRider(rider);

    this.store.cancelJobsForEntity(offerId, 'OFFER_TIMEOUT');

    this.store.enqueueOutbox({
      event_id: crypto.randomUUID(),
      order_id: order.order_id,
      rider_id: riderId,
      offer_id: offerId,
      dispatch_epoch: order.current_epoch,
      event_type: 'OFFER_ACCEPTED',
      prev_status: 'OFFERED',
      new_status: 'ASSIGNED',
      active_orders_after: rider.active_orders,
      rider_capacity: rider.capacity,
      offer_cascade_count: order.offer_cascade_count,
    });

    return { order, offer, rider };
  }

  /**
   * Expire a timed-out offer and re-queue the order to READY for cascade.
   */
  expireOffer(offerId: string, nowMs = Date.now()): { orderId: string; cascaded: boolean } {
    const offer = this.store.getOffer(offerId);
    if (!offer || offer.status !== 'OFFERED') {
      return { orderId: offer?.order_id ?? '', cascaded: false };
    }
    const order = this.store.getOrder(offer.order_id);
    if (!order || order.status !== 'OFFERED' || order.current_epoch !== offer.epoch) {
      return { orderId: offer.order_id, cascaded: false };
    }

    offer.status = 'TIMED_OUT';
    this.store.upsertOffer(offer);

    order.status = 'READY';
    order.current_epoch += 1;
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);

    this.store.enqueueOutbox({
      event_id: crypto.randomUUID(),
      order_id: order.order_id,
      rider_id: offer.rider_id,
      offer_id: offer.offer_id,
      dispatch_epoch: order.current_epoch,
      event_type: 'OFFER_TIMED_OUT',
      prev_status: 'OFFERED',
      new_status: 'READY',
      offer_cascade_count: order.offer_cascade_count,
    });

    return { orderId: order.order_id, cascaded: true };
  }

  /**
   * Atomic cancellation: bumps epoch, cancels active offers/alarms, releases rider capacity if ASSIGNED.
   */
  cancelOrder(orderId: string, nowMs = Date.now()): { releasedRiderId: string | null; epoch: number } {
    const order = this.store.getOrder(orderId);
    if (!order) return { releasedRiderId: null, epoch: 0 };

    if (order.status === 'PICKED_UP' || order.status === 'DELIVERED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot cancel order in ${order.status} state`);
    }

    const prevStatus = order.status;
    let releasedRiderId: string | null = null;
    if (order.status === 'ASSIGNED' && order.assigned_rider_id) {
      const rider = this.store.getRider(order.assigned_rider_id);
      if (rider) {
        rider.active_orders = Math.max(0, rider.active_orders - 1);
        this.store.upsertRider(rider);
        releasedRiderId = rider.id;
      }
    }

    order.current_epoch += 1;
    order.status = 'CANCELLED';
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);
    this.store.cancelOffersForOrder(orderId);

    this.store.enqueueOutbox({
      event_id: crypto.randomUUID(),
      order_id: orderId,
      rider_id: releasedRiderId,
      dispatch_epoch: order.current_epoch,
      event_type: 'ORDER_CANCELLED',
      prev_status: prevStatus,
      new_status: 'CANCELLED',
    });

    return { releasedRiderId, epoch: order.current_epoch };
  }

  markPickedUp(orderId: string, nowMs = Date.now()): void {
    const order = this.store.getOrder(orderId);
    if (!order) return;
    order.status = 'PICKED_UP';
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);
  }

  markDelivered(orderId: string, nowMs = Date.now()): { releasedRiderId: string | null } {
    const order = this.store.getOrder(orderId);
    if (!order) return { releasedRiderId: null };
    let releasedRiderId: string | null = null;
    if (order.assigned_rider_id && order.status !== 'DELIVERED') {
      const rider = this.store.getRider(order.assigned_rider_id);
      if (rider) {
        rider.active_orders = Math.max(0, rider.active_orders - 1);
        this.store.upsertRider(rider);
        releasedRiderId = rider.id;
      }
    }
    order.status = 'DELIVERED';
    order.updated_at_ms = nowMs;
    this.store.upsertOrder(order);
    return { releasedRiderId };
  }

  listOffersForRider(riderId: string, nowMs = Date.now()): Array<{
    offer_id: string;
    order_id: string;
    expires_at_ms: number;
    batched_with_order_id: string | null;
    surge_multiplier: number;
  }> {
    return this.store.listActiveOffersForRider(riderId, nowMs).map((o) => ({
      offer_id: o.offer_id,
      order_id: o.order_id,
      expires_at_ms: o.expires_at_ms,
      batched_with_order_id: o.batched_with_order_id ?? null,
      surge_multiplier: o.surge_multiplier ?? 1.0,
    }));
  }

  processDueOfferTimeouts(nowMs = Date.now()): string[] {
    const due = this.store.listDueJobs(nowMs, 50);
    const cascadeOrderIds: string[] = [];
    for (const job of due) {
      job.status = 'DONE';
      this.store.upsertJob(job);
      if (job.kind === 'OFFER_TIMEOUT') {
        const res = this.expireOffer(job.entity_id, nowMs);
        if (res.cascaded && res.orderId) {
          cascadeOrderIds.push(res.orderId);
        }
      }
    }
    return cascadeOrderIds;
  }
}
