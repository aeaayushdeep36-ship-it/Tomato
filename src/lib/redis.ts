export interface RedisConfig {
  url: string;
  token: string;
}

export interface RiderLocationState {
  rider_id: string;
  lat: number;
  lng: number;
  speed_mps: number;
  last_seen_ms: number;
  prev_lat?: number;
  prev_lng?: number;
  prev_ts_ms?: number;
}

export interface NearbyRider {
  rider_id: string;
  distance_km: number;
  last_seen_ms: number;
}

const GEO_KEY = 'riders:geo';
const ONLINE_ZSET_KEY = 'riders:online';
export const RIDER_OFFLINE_MS = 60_000;

async function upstashPipeline(
  cfg: RedisConfig,
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown; error?: string }>> {
  const res = await fetch(`${cfg.url.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  });
  if (!res.ok) {
    throw new Error(`Upstash pipeline failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as Array<{ result?: unknown; error?: string }>;
}

export async function pingRedis(cfg: RedisConfig): Promise<boolean> {
  const [res] = await upstashPipeline(cfg, [['PING']]);
  return res?.result === 'PONG';
}

/**
 * Seeds all riders in a single HTTP /pipeline subrequest (critical for Workers Free 50-subrequest limit).
 */
export async function seedRidersPipeline(
  cfg: RedisConfig,
  riders: Array<{ id: string; lat: number; lng: number }>,
  nowMs = Date.now(),
): Promise<void> {
  if (riders.length === 0) return;
  const cmds: Array<Array<string | number>> = [];

  // Single multi-member GEOADD + single multi-member ZADD (saves Upstash command quota).
  const geoArgs: Array<string | number> = ['GEOADD', GEO_KEY];
  const zaddArgs: Array<string | number> = ['ZADD', ONLINE_ZSET_KEY];
  for (const r of riders) {
    geoArgs.push(r.lng, r.lat, r.id);
    zaddArgs.push(nowMs, r.id);
  }
  cmds.push(geoArgs, zaddArgs);

  for (const r of riders) {
    cmds.push([
      'HSET',
      `rider:${r.id}`,
      'lat',
      String(r.lat),
      'lng',
      String(r.lng),
      'speed_mps',
      '6.5',
      'last_seen_ms',
      String(nowMs),
    ]);
  }
  await upstashPipeline(cfg, cmds);
}

export async function getRiderLocationState(
  cfg: RedisConfig,
  riderId: string,
): Promise<RiderLocationState | null> {
  const [res] = await upstashPipeline(cfg, [['HGETALL', `rider:${riderId}`]]);
  const raw = res?.result;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const map = new Map<string, string>();
  for (let i = 0; i < raw.length - 1; i += 2) {
    map.set(String(raw[i]), String(raw[i + 1]));
  }
  const lat = Number(map.get('lat'));
  const lng = Number(map.get('lng'));
  const lastSeen = Number(map.get('last_seen_ms'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(lastSeen)) return null;

  return {
    rider_id: riderId,
    lat,
    lng,
    speed_mps: Number(map.get('speed_mps') ?? '6.5'),
    last_seen_ms: lastSeen,
    prev_lat: map.has('prev_lat') ? Number(map.get('prev_lat')) : undefined,
    prev_lng: map.has('prev_lng') ? Number(map.get('prev_lng')) : undefined,
    prev_ts_ms: map.has('prev_ts_ms') ? Number(map.get('prev_ts_ms')) : undefined,
  };
}

/**
 * High-frequency 5s rider ping write — single Upstash /pipeline call (GEOADD + ZADD + HSET).
 */
export async function writeRiderLocationPipeline(
  cfg: RedisConfig,
  state: RiderLocationState,
): Promise<void> {
  const hsetArgs: Array<string | number> = [
    'HSET',
    `rider:${state.rider_id}`,
    'lat',
    String(state.lat),
    'lng',
    String(state.lng),
    'speed_mps',
    String(state.speed_mps),
    'last_seen_ms',
    String(state.last_seen_ms),
  ];
  if (state.prev_lat !== undefined && state.prev_lng !== undefined && state.prev_ts_ms !== undefined) {
    hsetArgs.push(
      'prev_lat',
      String(state.prev_lat),
      'prev_lng',
      String(state.prev_lng),
      'prev_ts_ms',
      String(state.prev_ts_ms),
    );
  }

  await upstashPipeline(cfg, [
    ['GEOADD', GEO_KEY, state.lng, state.lat, state.rider_id],
    ['ZADD', ONLINE_ZSET_KEY, state.last_seen_ms, state.rider_id],
    hsetArgs,
  ]);
}

/**
 * Refreshes only the rider's online heartbeat without overwriting lat/lng/prev coordinates
 * (used when a GPS teleportation spike > 33.33 m/s is rejected so valid coordinates stay intact).
 */
export async function refreshRiderHeartbeatPipeline(
  cfg: RedisConfig,
  riderId: string,
  nowMs = Date.now(),
): Promise<void> {
  await upstashPipeline(cfg, [
    ['ZADD', ONLINE_ZSET_KEY, nowMs, riderId],
    ['HSET', `rider:${riderId}`, 'last_seen_ms', String(nowMs)],
  ]);
}

/**
 * Nearest online riders within radiusKm, filtered strictly by 60s heartbeat cutoff.
 * Opportunistically evicts any stale riders encountered and retries once if a full page was stale-crowded.
 */
export async function findNearestOnlineRiders(
  cfg: RedisConfig,
  lat: number,
  lng: number,
  radiusKm: number,
  nowMs = Date.now(),
  limit = 100,
  allowRetry = true,
): Promise<NearbyRider[]> {
  const [geoRes] = await upstashPipeline(cfg, [
    ['GEOSEARCH', GEO_KEY, 'FROMLONLAT', lng, lat, 'BYRADIUS', radiusKm, 'km', 'ASC', 'COUNT', limit, 'WITHDIST'],
  ]);

  const rawList = geoRes?.result;
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const candidates: Array<{ id: string; distKm: number }> = [];
  for (const entry of rawList) {
    if (Array.isArray(entry) && entry.length >= 2) {
      candidates.push({ id: String(entry[0]), distKm: Number(entry[1]) });
    }
  }
  if (candidates.length === 0) return [];

  // Check heartbeats in 1 single pipelined ZSCORE batch.
  const zscoreCmds = candidates.map((c) => ['ZSCORE', ONLINE_ZSET_KEY, c.id] as Array<string | number>);
  const scores = await upstashPipeline(cfg, zscoreCmds);
  const cutoffMs = nowMs - RIDER_OFFLINE_MS;

  const online: NearbyRider[] = [];
  const staleIds: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const score = Number(scores[i]?.result);
    if (Number.isFinite(score) && score >= cutoffMs) {
      online.push({
        rider_id: candidates[i]!.id,
        distance_km: candidates[i]!.distKm,
        last_seen_ms: score,
      });
    } else {
      staleIds.push(candidates[i]!.id);
    }
  }

  // Self-heal: evict discovered stale riders immediately so they cannot crowd future GEOSEARCH pages.
  if (staleIds.length > 0) {
    await upstashPipeline(cfg, [
      ['ZREM', ONLINE_ZSET_KEY, ...staleIds],
      ['ZREM', GEO_KEY, ...staleIds],
    ]).catch(() => {});

    // If an entire page was crowded by stale riders, re-query once now that they are evicted.
    if (online.length === 0 && candidates.length >= limit && allowRetry) {
      return findNearestOnlineRiders(cfg, lat, lng, radiusKm, nowMs, limit, false);
    }
  }

  return online;
}

/**
 * Evicts riders silent for >60s from online_riders and riders:geo. Returns evicted rider IDs.
 */
export async function evictStaleRiders(cfg: RedisConfig, nowMs = Date.now()): Promise<string[]> {
  const cutoffMs = nowMs - RIDER_OFFLINE_MS;
  const [staleRes] = await upstashPipeline(cfg, [
    ['ZRANGEBYSCORE', ONLINE_ZSET_KEY, '-inf', cutoffMs],
  ]);

  const staleIds = Array.isArray(staleRes?.result) ? staleRes.result.map(String) : [];
  if (staleIds.length === 0) return [];

  await upstashPipeline(cfg, [
    ['ZREM', ONLINE_ZSET_KEY, ...staleIds],
    ['ZREM', GEO_KEY, ...staleIds],
  ]);
  return staleIds;
}
