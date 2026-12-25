import { describe, expect, it } from 'vitest';
import { analyzeOrderDelays, answerSupportQuestion } from '../src/lib/forensics.ts';
import { computeDecomposedEta, updateEwmaSpeedMps } from '../src/lib/geo.ts';
import type { OrderRecord } from '../src/types.ts';

describe('Decomposed ETA, EWMA Spike Filter & Forensic Delay Attribution', () => {
  const baseOrder: OrderRecord = {
    id: 'ord_100',
    customer_id: 'cust_1',
    restaurant_id: 'rest_1',
    rider_id: 'rider_1',
    status: 'PICKED_UP',
    payment_status: 'PAID',
    items: [{ name: 'Biryani', qty: 1, price: 300 }],
    total: 300,
    pickup_lat: 19.2056,
    pickup_lng: 72.8698,
    dropoff_lat: 19.2256,
    dropoff_lng: 72.8698,
    estimated_prep_sec: 600,
    status_version: 4,
    dispatch_epoch: 1,
    offer_cascade_count: 1,
    placed_at: '2026-12-24T17:00:00.000Z',
    paid_at: '2026-12-24T17:00:05.000Z',
    accepted_at: '2026-12-24T17:00:05.000Z',
    ready_at: '2026-12-24T17:10:00.000Z',
    assigned_at: '2026-12-24T17:10:15.000Z',
    picked_up_at: '2026-12-24T17:12:00.000Z',
    delivered_at: null,
    cancelled_at: null,
    cancel_reason: null,
    updated_at: '2026-12-24T17:12:00.000Z',
  };

  it('rejects GPS teleport spikes (>120 km/h) including rapid sub-500ms teleports', () => {
    const t0 = 1_700_000_000_000;
    const spike = updateEwmaSpeedMps(6.5, 19.2, 72.8, t0, 19.3, 72.8, t0 + 5_000);
    expect(spike.spikeRejected).toBe(true);
    expect(spike.speedMps).toBe(6.5);

    const rapidTeleport = updateEwmaSpeedMps(6.5, 19.2, 72.8, t0, 19.65, 73.25, t0 + 200);
    expect(rapidTeleport.spikeRejected).toBe(true);
    expect(rapidTeleport.speedMps).toBe(6.5);
  });

  it('computes sensible decomposed ETA that decreases as rider approaches dropoff', () => {
    const far = computeDecomposedEta({
      status: 'PICKED_UP',
      pickupLat: 19.2056,
      pickupLng: 72.8698,
      dropoffLat: 19.2256,
      dropoffLng: 72.8698,
      riderLat: 19.206,
      riderLng: 72.8698,
      riderSpeedMps: 7.0,
      estimatedPrepSec: 600,
      acceptedAtMs: null,
    });
    const near = computeDecomposedEta({
      status: 'PICKED_UP',
      pickupLat: 19.2056,
      pickupLng: 72.8698,
      dropoffLat: 19.2256,
      dropoffLng: 72.8698,
      riderLat: 19.222,
      riderLng: 72.8698,
      riderSpeedMps: 7.0,
      estimatedPrepSec: 600,
      acceptedAtMs: null,
    });
    expect(far.eta_sec).toBeGreaterThan(near.eta_sec!);
    expect(near.eta_sec).toBeGreaterThan(0);
  });

  it('flags RIDER_STALL_OR_WRONG_DIRECTION when rider moves >200m away from dropoff', async () => {
    const nowMs = Date.parse('2026-12-24T17:15:00.000Z');
    const attribution = analyzeOrderDelays(
      baseOrder,
      {
        rider_id: 'rider_1',
        lat: 19.2000, // moved south, away from 19.2256 dropoff
        lng: 72.8698,
        speed_mps: 6.0,
        last_seen_ms: nowMs - 2_000,
        prev_lat: 19.2056,
        prev_lng: 72.8698,
        prev_ts_ms: nowMs - 30_000,
      },
      nowMs,
    );
    expect(attribution.delay_reason).toBe('RIDER_STALL_OR_WRONG_DIRECTION');
    expect(attribution.rider_telemetry.wrong_direction_or_stalled).toBe(true);

    // Deterministic fallback when Groq key is absent still returns grounded facts
    const answer = await answerSupportQuestion(
      { GROQ_API_KEY: '' },
      'Why is my order late?',
      baseOrder,
      null,
    );
    expect(answer.grounded_status).toBe('PICKED_UP');
    expect(answer.answer).toContain('PICKED_UP');
  });

  it('flags RIDER_OFFLINE_MID_DELIVERY when assigned rider goes silent >60s', () => {
    const nowMs = Date.parse('2026-12-24T17:20:00.000Z');
    const attribution = analyzeOrderDelays(
      baseOrder,
      {
        rider_id: 'rider_1',
        lat: 19.2100,
        lng: 72.8698,
        speed_mps: 6.5,
        last_seen_ms: nowMs - 90_000, // silent > 60s
      },
      nowMs,
    );
    expect(attribution.delay_reason).toBe('RIDER_OFFLINE_MID_DELIVERY');
    expect(attribution.rider_telemetry.online).toBe(false);
    expect(attribution.is_delayed).toBe(true);
  });

  it('flags RIDER_STALL_OR_WRONG_DIRECTION when assigned pre-pickup rider moves away from restaurant', () => {
    const nowMs = Date.parse('2026-12-24T17:11:00.000Z');
    const assignedPrePickup: OrderRecord = {
      ...baseOrder,
      status: 'READY',
      picked_up_at: null,
    };
    const attribution = analyzeOrderDelays(
      assignedPrePickup,
      {
        rider_id: 'rider_1',
        lat: 19.1900, // moved >1.5 km south away from pickup 19.2056
        lng: 72.8698,
        speed_mps: 6.0,
        last_seen_ms: nowMs - 2_000,
        prev_lat: 19.2040,
        prev_lng: 72.8698,
        prev_ts_ms: nowMs - 30_000,
      },
      nowMs,
    );
    expect(attribution.delay_reason).toBe('RIDER_STALL_OR_WRONG_DIRECTION');
    expect(attribution.rider_telemetry.wrong_direction_or_stalled).toBe(true);
  });
});
