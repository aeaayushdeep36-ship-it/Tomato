import type { OrderStatus } from '../types.ts';

const EARTH_RADIUS_M = 6_371_000;
export const ROAD_TORTUOSITY_FACTOR = 1.3;
export const DEFAULT_RIDER_SPEED_MPS = 6.5; // ~23.4 km/h urban scooter speed
const MIN_URBAN_SPEED_MPS = 2.0; // ~7.2 km/h
const MAX_URBAN_SPEED_MPS = 15.0; // ~54 km/h
const MAX_PLAUSIBLE_GPS_SPEED_MPS = 33.33; // 120 km/h spike cutoff
const EWMA_ALPHA = 0.35;
const PICKUP_BUFFER_SEC = 120;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function updateEwmaSpeedMps(
  prevSpeedMps: number | null,
  prevLat: number | null,
  prevLng: number | null,
  prevTsMs: number | null,
  lat: number,
  lng: number,
  tsMs: number,
): { speedMps: number; movedMeters: number; spikeRejected: boolean } {
  const baseSpeed = prevSpeedMps ?? DEFAULT_RIDER_SPEED_MPS;
  if (prevLat === null || prevLng === null || prevTsMs === null || tsMs <= prevTsMs) {
    return { speedMps: baseSpeed, movedMeters: 0, spikeRejected: false };
  }

  const distM = haversineMeters(prevLat, prevLng, lat, lng);
  const dtSec = (tsMs - prevTsMs) / 1000;
  if (dtSec < 0.5) {
    if (distM > 5_000) {
      return { speedMps: baseSpeed, movedMeters: 0, spikeRejected: true };
    }
    return { speedMps: baseSpeed, movedMeters: distM, spikeRejected: false };
  }

  const instantSpeed = distM / dtSec;
  if (instantSpeed > MAX_PLAUSIBLE_GPS_SPEED_MPS) {
    return { speedMps: baseSpeed, movedMeters: 0, spikeRejected: true };
  }

  const clamped = Math.min(MAX_URBAN_SPEED_MPS, Math.max(MIN_URBAN_SPEED_MPS, instantSpeed));
  const ewma = EWMA_ALPHA * clamped + (1 - EWMA_ALPHA) * baseSpeed;
  return {
    speedMps: Number(ewma.toFixed(2)),
    movedMeters: distM,
    spikeRejected: false,
  };
}

export interface EtaInput {
  status: OrderStatus;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  riderLat: number | null;
  riderLng: number | null;
  riderSpeedMps: number | null;
  estimatedPrepSec: number;
  acceptedAtMs: number | null;
  nowMs?: number;
}

export interface EtaResult {
  eta_sec: number | null;
  eta_breakdown: {
    remaining_prep_sec: number;
    rider_to_restaurant_sec: number;
    pickup_buffer_sec: number;
    restaurant_to_customer_sec: number;
  };
}

function travelTimeSec(meters: number, speedMps: number): number {
  const effectiveSpeed = Math.min(
    MAX_URBAN_SPEED_MPS,
    Math.max(MIN_URBAN_SPEED_MPS, speedMps || DEFAULT_RIDER_SPEED_MPS),
  );
  return Math.ceil((meters * ROAD_TORTUOSITY_FACTOR) / effectiveSpeed);
}

/**
 * Decomposed multi-leg ETA:
 * max(remaining_prep, rider_to_restaurant) + pickup_buffer + restaurant_to_customer.
 */
export function computeDecomposedEta(input: EtaInput): EtaResult {
  if (input.status === 'DELIVERED' || input.status === 'CANCELLED') {
    return {
      eta_sec: 0,
      eta_breakdown: {
        remaining_prep_sec: 0,
        rider_to_restaurant_sec: 0,
        pickup_buffer_sec: 0,
        restaurant_to_customer_sec: 0,
      },
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const speed = input.riderSpeedMps ?? DEFAULT_RIDER_SPEED_MPS;
  const lastMileM = haversineMeters(
    input.pickupLat,
    input.pickupLng,
    input.dropoffLat,
    input.dropoffLng,
  );

  if (input.status === 'PICKED_UP') {
    const remainingM =
      input.riderLat !== null && input.riderLng !== null
        ? haversineMeters(input.riderLat, input.riderLng, input.dropoffLat, input.dropoffLng)
        : lastMileM;
    const dropSec = travelTimeSec(remainingM, speed);
    return {
      eta_sec: dropSec,
      eta_breakdown: {
        remaining_prep_sec: 0,
        rider_to_restaurant_sec: 0,
        pickup_buffer_sec: 0,
        restaurant_to_customer_sec: dropSec,
      },
    };
  }

  // PLACED, ACCEPTED, or READY (pre-pickup)
  const dropSec = travelTimeSec(lastMileM, speed);
  let remainingPrepSec = 0;
  if (input.status === 'PLACED') {
    remainingPrepSec = input.estimatedPrepSec;
  } else if (input.status === 'ACCEPTED') {
    const elapsedSec = input.acceptedAtMs ? Math.max(0, Math.floor((nowMs - input.acceptedAtMs) / 1000)) : 0;
    remainingPrepSec = Math.max(60, input.estimatedPrepSec - elapsedSec);
  }

  const riderToRestSec =
    input.riderLat !== null && input.riderLng !== null
      ? travelTimeSec(
          haversineMeters(input.riderLat, input.riderLng, input.pickupLat, input.pickupLng),
          speed,
        )
      : 240; // fallback before rider assignment

  const totalSec = Math.max(remainingPrepSec, riderToRestSec) + PICKUP_BUFFER_SEC + dropSec;
  return {
    eta_sec: totalSec,
    eta_breakdown: {
      remaining_prep_sec: remainingPrepSec,
      rider_to_restaurant_sec: riderToRestSec,
      pickup_buffer_sec: PICKUP_BUFFER_SEC,
      restaurant_to_customer_sec: dropSec,
    },
  };
}
