import { describe, expect, it } from 'vitest';
import {
  computeSurgeMultiplier,
  DispatchEngine,
  OFFER_TIMEOUT_MS,
  type DispatchOrderRow,
  type DispatchStore,
  type OfferRow,
  type OutboxEventPayload,
  type RiderRow,
  type ScheduledJobRow,
} from '../src/do/dispatch-engine.ts';

class MemoryDispatchStore implements DispatchStore {
  riders = new Map<string, RiderRow>();
  orders = new Map<string, DispatchOrderRow>();
  offers = new Map<string, OfferRow>();
  jobs = new Map<string, ScheduledJobRow>();
  outbox: Array<{ seq: number; event: OutboxEventPayload; sent: boolean }> = [];

  getRider(id: string) { return this.riders.get(id) ?? null; }
  upsertRider(r: RiderRow) { this.riders.set(r.id, { ...r }); }
  getOrder(id: string) { return this.orders.get(id) ?? null; }
  listAssignedOrdersForRider(riderId: string) {
    return Array.from(this.orders.values()).filter(
      (o) => o.assigned_rider_id === riderId && (o.status === 'ASSIGNED' || o.status === 'PICKED_UP'),
    );
  }
  getDemandSupplyStats() {
    const pendingOrders = Array.from(this.orders.values()).filter(
      (o) => o.status === 'READY' || o.status === 'OFFERED',
    ).length;
    const freeSlots = Array.from(this.riders.values()).reduce(
      (acc, r) => acc + Math.max(0, r.capacity - r.active_orders),
      0,
    );
    return { pendingOrders, freeSlots };
  }
  upsertOrder(o: DispatchOrderRow) { this.orders.set(o.order_id, { ...o, tried_riders: [...o.tried_riders] }); }
  getOffer(id: string) { return this.offers.get(id) ?? null; }
  listActiveOffersForRider(riderId: string, nowMs: number) {
    return Array.from(this.offers.values()).filter(
      (o) => o.rider_id === riderId && o.status === 'OFFERED' && o.expires_at_ms > nowMs,
    );
  }
  upsertOffer(o: OfferRow) { this.offers.set(o.offer_id, { ...o }); }
  cancelOffersForOrder(orderId: string) {
    for (const o of this.offers.values()) {
      if (o.order_id === orderId && o.status === 'OFFERED') {
        o.status = 'CANCELLED';
        this.cancelJobsForEntity(o.offer_id, 'OFFER_TIMEOUT');
      }
    }
  }
  upsertJob(job: ScheduledJobRow) { this.jobs.set(job.job_id, { ...job }); }
  cancelJobsForEntity(entityId: string, kind: ScheduledJobRow['kind']) {
    for (const j of this.jobs.values()) {
      if (j.entity_id === entityId && j.kind === kind && j.status === 'PENDING') j.status = 'CANCELLED';
    }
  }
  listDueJobs(nowMs: number, limit: number) {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'PENDING' && j.due_at_ms <= nowMs)
      .sort((a, b) => a.due_at_ms - b.due_at_ms)
      .slice(0, limit);
  }
  getEarliestPendingJobDueMs() {
    const pending = Array.from(this.jobs.values()).filter((j) => j.status === 'PENDING');
    return pending.length === 0 ? null : Math.min(...pending.map((j) => j.due_at_ms));
  }
  enqueueOutbox(event: OutboxEventPayload) {
    this.outbox.push({ seq: this.outbox.length + 1, event, sent: false });
  }
  listPendingOutbox(limit: number) {
    return this.outbox.filter((x) => !x.sent).slice(0, limit).map(({ seq, event }) => ({ seq, event }));
  }
  markOutboxSent(seqs: number[]) {
    const set = new Set(seqs);
    for (const item of this.outbox) if (set.has(item.seq)) item.sent = true;
  }
}

describe('G1 Dispatch Concurrency, Fencing Epochs, Capacity & Timeout Races', () => {
  it('prevents double assignment and rejects late accept after 30s timeout cascade', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    engine.seedRiders([
      { id: 'r1', capacity: 2 },
      { id: 'r2', capacity: 2 },
    ]);
    engine.registerReadyOrder(
      { order_id: 'ord_1', restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.21, dropoff_lng: 72.81 },
      t0,
    );

    const firstOffer = engine.offerToCandidate('ord_1', ['r1', 'r2'], t0);
    expect(firstOffer.outcome).toBe('OFFERED');
    if (firstOffer.outcome !== 'OFFERED') return;
    expect(firstOffer.offer.rider_id).toBe('r1');
    expect(firstOffer.offer.epoch).toBe(1);

    // Timeout fires at t0 + 30s
    const cascaded = engine.processDueOfferTimeouts(t0 + OFFER_TIMEOUT_MS);
    expect(cascaded).toEqual(['ord_1']);

    // Cascade offers to r2 with epoch = 3 (epoch bumped on timeout + on new offer)
    const secondOffer = engine.offerToCandidate('ord_1', ['r1', 'r2'], t0 + OFFER_TIMEOUT_MS + 10);
    expect(secondOffer.outcome).toBe('OFFERED');
    if (secondOffer.outcome !== 'OFFERED') return;
    expect(secondOffer.offer.rider_id).toBe('r2');

    // Late accept from r1 MUST fail with 409 OFFER_EXPIRED without touching r2's offer
    expect(() =>
      engine.acceptOffer('r1', firstOffer.offer.offer_id, t0 + OFFER_TIMEOUT_MS + 1000),
    ).toThrow(/expired|superseded/i);

    // r2 accepts cleanly
    const accepted = engine.acceptOffer('r2', secondOffer.offer.offer_id, t0 + OFFER_TIMEOUT_MS + 1200);
    expect(accepted.order.assigned_rider_id).toBe('r2');
    expect(accepted.rider.active_orders).toBe(1);

    // Duplicate accept from r2 rejected
    expect(() =>
      engine.acceptOffer('r2', secondOffer.offer.offer_id, t0 + OFFER_TIMEOUT_MS + 1300),
    ).toThrow(/expired|superseded/i);
  });

  it('enforces rider_capacity=2 strictly under parallel 300-order burst (zero double assignment)', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    const riders = Array.from({ length: 100 }, (_, i) => ({ id: `r_${i}`, capacity: 2 }));
    engine.seedRiders(riders);
    const riderIds = riders.map((r) => r.id);

    const assignedOrders = new Map<string, string>();
    for (let i = 0; i < 300; i++) {
      const orderId = `ord_${i}`;
      engine.registerReadyOrder(
        { order_id: orderId, restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.21, dropoff_lng: 72.81 },
        t0 + i,
      );
      const res = engine.offerToCandidate(orderId, riderIds, t0 + i);
      if (res.outcome === 'OFFERED') {
        const acc = engine.acceptOffer(res.offer.rider_id, res.offer.offer_id, t0 + i + 5);
        expect(assignedOrders.has(orderId)).toBe(false);
        assignedOrders.set(orderId, acc.rider.id);
      }
    }

    // 100 riders x capacity 2 = max 200 concurrent assignments, zero over-capacity
    expect(assignedOrders.size).toBe(200);
    for (const r of store.riders.values()) {
      expect(r.active_orders).toBeLessThanOrEqual(2);
    }
  });

  it('releases rider capacity atomically on mid-flight cancel and blocks cancel after PICKED_UP', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    engine.seedRiders([{ id: 'r1', capacity: 1 }]);
    engine.registerReadyOrder(
      { order_id: 'ord_c1', restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.21, dropoff_lng: 72.81 },
      t0,
    );
    const offer = engine.offerToCandidate('ord_c1', ['r1'], t0);
    if (offer.outcome !== 'OFFERED') throw new Error('expected offer');
    engine.acceptOffer('r1', offer.offer.offer_id, t0 + 100);
    expect(store.getRider('r1')?.active_orders).toBe(1);

    // Cancel while ASSIGNED -> frees capacity immediately
    const cancel = engine.cancelOrder('ord_c1', t0 + 200);
    expect(cancel.releasedRiderId).toBe('r1');
    expect(store.getRider('r1')?.active_orders).toBe(0);

    // New order after PICKED_UP cannot be cancelled
    engine.registerReadyOrder(
      { order_id: 'ord_c2', restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.21, dropoff_lng: 72.81 },
      t0 + 300,
    );
    const offer2 = engine.offerToCandidate('ord_c2', ['r1'], t0 + 300);
    if (offer2.outcome !== 'OFFERED') throw new Error('expected offer2');
    engine.acceptOffer('r1', offer2.offer.offer_id, t0 + 350);
    engine.markPickedUp('ord_c2', t0 + 400);
    expect(() => engine.cancelOrder('ord_c2', t0 + 450)).toThrow(/PICKED_UP/);
  });

  it('batches a 2nd compatible order onto an active rider and rejects large-detour batching', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    engine.seedRiders([
      { id: 'r1', capacity: 2 },
      { id: 'r2', capacity: 2 },
    ]);
    engine.registerReadyOrder(
      { order_id: 'ord_b1', restaurant_id: 'rest_1', pickup_lat: 19.2056, pickup_lng: 72.8698, dropoff_lat: 19.2156, dropoff_lng: 72.8798 },
      t0,
    );
    const o1 = engine.offerToCandidate('ord_b1', ['r1', 'r2'], t0);
    if (o1.outcome !== 'OFFERED') throw new Error('expected o1');
    engine.acceptOffer('r1', o1.offer.offer_id, t0 + 50);

    // Compatible 2nd order (~200m pickup, ~300m dropoff) should batch onto r1 ahead of idle r2
    engine.registerReadyOrder(
      { order_id: 'ord_b2', restaurant_id: 'rest_1', pickup_lat: 19.2066, pickup_lng: 72.8705, dropoff_lat: 19.2170, dropoff_lng: 72.8805 },
      t0 + 100,
    );
    const o2 = engine.offerToCandidate('ord_b2', ['r1', 'r2'], t0 + 100);
    expect(o2.outcome).toBe('OFFERED');
    if (o2.outcome !== 'OFFERED') return;
    expect(o2.offer.rider_id).toBe('r1');
    expect(o2.offer.batched_with_order_id).toBe('ord_b1');
    engine.acceptOffer('r1', o2.offer.offer_id, t0 + 150);

    // Incompatible order (~5km away dropoff) should go to idle r2, NOT batch
    engine.registerReadyOrder(
      { order_id: 'ord_b3', restaurant_id: 'rest_1', pickup_lat: 19.2056, pickup_lng: 72.8698, dropoff_lat: 19.2600, dropoff_lng: 72.9200 },
      t0 + 200,
    );
    const o3 = engine.offerToCandidate('ord_b3', ['r1', 'r2'], t0 + 200);
    expect(o3.outcome).toBe('OFFERED');
    if (o3.outcome !== 'OFFERED') return;
    expect(o3.offer.rider_id).toBe('r2');
    expect(o3.offer.batched_with_order_id).toBeNull();
  });

  it('computes surge multiplier tiers accurately from demand/supply ratio', () => {
    expect(computeSurgeMultiplier(1, 10)).toBe(1.0);
    expect(computeSurgeMultiplier(6, 10)).toBe(1.25);
    expect(computeSurgeMultiplier(10, 10)).toBe(1.5);
    expect(computeSurgeMultiplier(15, 10)).toBe(1.75);
    expect(computeSurgeMultiplier(5, 0)).toBe(1.75);
  });

  it('spreads 24-order concurrent burst evenly across 10 riders (20/20 slots filled immediately)', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    const riders = Array.from({ length: 10 }, (_, i) => ({ id: `r_${i}`, capacity: 2 }));
    engine.seedRiders(riders);
    const riderIds = riders.map((r) => r.id);

    const offers: Array<{ riderId: string; offerId: string; orderId: string }> = [];
    for (let i = 0; i < 24; i++) {
      const orderId = `ord_burst_${i}`;
      engine.registerReadyOrder(
        { order_id: orderId, restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.22 + i * 0.001, dropoff_lng: 72.82 },
        t0 + i,
      );
      const res = engine.offerToCandidate(orderId, riderIds, t0 + i);
      expect(res.outcome).toBe('OFFERED');
      if (res.outcome === 'OFFERED') {
        offers.push({ riderId: res.offer.rider_id, offerId: res.offer.offer_id, orderId });
      }
    }

    for (const r of riders) {
      const count = store.listActiveOffersForRider(r.id, t0 + 100).length;
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(3);
    }

    let accepted = 0;
    for (const o of offers) {
      try {
        engine.acceptOffer(o.riderId, o.offerId, t0 + 200);
        accepted++;
      } catch {
        // Overflow 4 offers hit RIDER_AT_CAPACITY
      }
    }
    expect(accepted).toBe(20);
  });

  it('Pass 1 route batching skips riders whose active order is already PICKED_UP', () => {
    const store = new MemoryDispatchStore();
    const engine = new DispatchEngine(store);
    const t0 = 1_700_000_000_000;

    engine.seedRiders([
      { id: 'r1', capacity: 2 },
      { id: 'r2', capacity: 2 },
    ]);
    engine.registerReadyOrder(
      { order_id: 'ord_a', restaurant_id: 'rest_1', pickup_lat: 19.2, pickup_lng: 72.8, dropoff_lat: 19.21, dropoff_lng: 72.8 },
      t0,
    );
    const offA = engine.offerToCandidate('ord_a', ['r1', 'r2'], t0);
    expect(offA.outcome).toBe('OFFERED');
    if (offA.outcome !== 'OFFERED') return;
    engine.acceptOffer('r1', offA.offer.offer_id, t0 + 100);
    // Mark Order A as PICKED_UP (hot food in r1's bag)
    engine.markPickedUp('ord_a', t0 + 200);

    // Nearby Order B should NOT be batched onto PICKED_UP r1 when idle r2 is available
    engine.registerReadyOrder(
      { order_id: 'ord_b', restaurant_id: 'rest_1', pickup_lat: 19.201, pickup_lng: 72.8, dropoff_lat: 19.211, dropoff_lng: 72.8 },
      t0 + 300,
    );
    const offB = engine.offerToCandidate('ord_b', ['r1', 'r2'], t0 + 300);
    expect(offB.outcome).toBe('OFFERED');
    if (offB.outcome !== 'OFFERED') return;
    expect(offB.offer.rider_id).toBe('r2');
    expect(offB.offer.batched_with_order_id).toBeNull();
  });
});
