# Tomato Live — Backend Architecture

Tomato Live is an edge-native food-delivery dispatch, real-time geospatial tracking, payment webhook, and grounded AI support backend built on **Cloudflare Workers**, **SQLite Durable Objects**, **Cloudflare Queues**, **Neon PostgreSQL**, **Upstash Redis**, and **Groq**.

---

## 1. High-Level System Topology

```mermaid
flowchart LR
  Clients["Customers / Restaurants / Riders / Payment Gateway"] --> Worker["Cloudflare Worker (Hono API + JWT + Rate Limit)"]

  Worker -->|"Durable Orders, Actors, Idempotency, Webhooks"| Neon[("Neon PostgreSQL")]
  Worker -->|"5s GPS Pings (GEOADD/ZADD/HSET) + Rate Limits"| Redis[("Upstash Redis REST /pipeline")]
  Worker -->|"READY Order Enqueue (1x/order)"| Queue["Cloudflare Queue (tomato-live-dispatch)"]
  Worker -->|"SSE /track Subscriptions"| Hub["TrackingHubDO (4 Shards, In-Memory Ring Buffer)"]
  Worker -->|"Grounded Support Q&A"| Groq["Groq LLM Cascade (gpt-oss-20b -> qwen3.8-27b -> gpt-oss-120b)"]

  Queue -->|"Batch Consumer (max 10)"| DispatchDO["DispatchCoordinatorDO (Single-Writer SQLite DO)"]
  Worker -->|"/offers, /accept, /cancel, /picked-up, /delivered"| DispatchDO
  DispatchDO -->|"GEOSEARCH COUNT 100 + ZSCORE 60s Cutoff"| Redis
  DispatchDO -->|"Transactional Outbox Flush (waitUntil on OFFER, sync on ACCEPT)"| Neon
  DispatchDO -->|"OFFER_SENT / RIDER_ASSIGNED Events"| Hub
```

### Runtime Bindings & Source Modules

| Component | Binding / Service | Primary Files | Responsibility |
| --- | --- | --- | --- |
| API Router & Telemetry | Cloudflare Worker (`tomato-live`) | `src/index.ts`, `src/routes/*.ts` | Hono REST/SSE routing, `X-Request-Id`, `Server-Timing`, `/health`, zero-CDN `/docs` & `/openapi.json` |
| Auth & Crypto | WebCrypto (`SubtleCrypto`) | `src/lib/crypto.ts`, `src/routes/auth.ts` | HS256 JWT sign/verify, raw-body HMAC-SHA256 webhook verification, `canonicalJson()`, SHA-256 |
| Durable State (SSOT) | Neon PostgreSQL (`@neondatabase/serverless`) | `src/lib/db.ts`, `migrations/001_init.sql` | Actors, orders, idempotency keys, payment webhooks, immutable `dispatch_events` ledger |
| Hot Geo & Rate Limits | Upstash Redis REST `/pipeline` | `src/lib/redis.ts`, `src/lib/ratelimit.ts` | 5s rider coordinates, 60s online heartbeats, `GEOSEARCH`, fixed-window `INCR+EXPIRE` rate limits |
| Linearizable Dispatch | `DISPATCH_COORDINATOR` (`DispatchCoordinatorDO`) | `src/do/dispatch-engine.ts`, `src/do/dispatch-coordinator.ts` | Atomic offer/accept/cancel, fencing epochs, capacity caps, 30s timeout alarms, surge & 2-order batching |
| Async Dispatch Queue | `DISPATCH_QUEUE` (`tomato-live-dispatch`) | `src/index.ts` (`queue()`), `src/routes/orders.ts` | Decouples `READY` HTTP transitions from dispatch work (1 message per `READY` order) |
| Live SSE Fan-Out | `TRACKING_HUB` (`TrackingHubDO`, 4 shards) | `src/do/tracking-hub.ts` | Multiplexed SSE streams, 50-event per-order ring buffer, `Last-Event-ID` replay, terminal auto-close |
| Forensics & AI Support | Groq Chat Completions + deterministic fallback | `src/lib/forensics.ts`, `src/lib/geo.ts`, `src/routes/support.ts` | Latency budget & delay classification, decomposed ETA, grounded LLM support answers |

---

## 2. Data Storage & Source-of-Truth Boundaries

Tomato Live intentionally separates **durable transactional state**, **linearizable dispatch coordination**, and **ephemeral high-frequency telemetry** across three stores so no single free-tier quota becomes a bottleneck:

1. **Neon PostgreSQL (`migrations/001_init.sql`) — Durable System of Record**
   - `actors`: `customer`, `restaurant`, `rider`, `admin` identities, base coordinates, and `capacity`.
   - `orders`: full lifecycle (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED` or `CANCELLED`), `payment_status`, `items` JSONB, `total`, pickup/dropoff coordinates, `estimated_prep_sec`, `status_version`, `dispatch_epoch`, `offer_cascade_count`, and stage timestamps.
   - `idempotency_keys`: `(actor_id, idempotency_key)` primary key, `request_hash`, `status` (`IN_PROGRESS` / `COMPLETED`), cached `response_status` and `response_body`.
   - `payment_webhooks`: `webhook_id` primary key for idempotent webhook deduplication.
   - `dispatch_events`: append-only audit ledger synced from `DispatchCoordinatorDO` outbox, exposed via `GET /api/orders/:id/proof`.
   - **Never receives 5-second rider GPS pings.**

2. **Durable Object SQLite (`DispatchCoordinatorDO`) — Linearizable Dispatch State**
   - `riders` (`id`, `capacity`, `active_orders`), `dispatch_orders`, `offers` (including `batched_with_order_id`, `surge_multiplier`), `scheduled_jobs` (indexed by `due_at_ms WHERE status = 'PENDING'`), and `outbox_events`.
   - **Never receives 5-second rider GPS pings** (protects the 100k SQLite row-writes/day free-tier ceiling).

3. **Upstash Redis (`src/lib/redis.ts`, `src/lib/ratelimit.ts`) — Hot Geospatial & Rate-Limit State**
   - `riders:geo` (GEO index), `online_riders` (ZSET scored by `last_seen_ms`), `rider:<id>` (HASH with `lat`, `lng`, `speed_mps`, `last_seen_ms`, `prev_lat`, `prev_lng`, `prev_ts_ms`).
   - `rl:<bucket>:<actor>:<windowId>` (fixed-window rate-limit counters with `EXPIRE`).

---

## 3. Order Lifecycle, RBAC & Idempotency

### Strict State Machine & Authorization Order (`src/lib/state-machine.ts`)
Legal transitions are strictly monotonic:
- `PLACED -> ACCEPTED | CANCELLED` (`ACCEPTED` requires `payment_status = 'PAID'`)
- `ACCEPTED -> READY | CANCELLED`
- `READY -> PICKED_UP | CANCELLED` (`PICKED_UP` requires an assigned `rider_id`)
- `PICKED_UP -> DELIVERED` (cancellation blocked after pickup)
- `DELIVERED`, `CANCELLED` are absorbing terminal states.

`assertTransitionAllowed()` enforces **actor role and resource ownership (`403 FORBIDDEN`) before checking state-machine preconditions (`409`)**, preventing unauthorized tenants from probing an order's current status or payment state. Database updates use optimistic guards (`WHERE id = $1 AND status = $2`).

### Idempotent Order Creation (`src/routes/orders.ts`, `src/lib/db.ts`, `src/lib/crypto.ts`)
1. `POST /api/orders` requires an `Idempotency-Key` header.
2. The validated payload is serialized with recursive key-sorting via `canonicalJson(data)` and hashed with `sha256Hex()`, so semantically identical retries with different whitespace or key order replay cleanly (`201`, `X-Idempotency-Replayed: true`), while any actual field change returns `422 IDEMPOTENCY_KEY_REUSED`.
3. `claimIdempotencyKey()` atomically claims `(customerId, idempotencyKey)` with `INSERT ... ON CONFLICT DO NOTHING`.
4. All post-claim lookups and order insertion run inside a `try / catch` that calls `releaseIdempotencyKey()` (`DELETE ... WHERE status = 'IN_PROGRESS'`) on failure so a `404 RESTAURANT_NOT_FOUND` or transient DB error never strands a key in `IN_PROGRESS`, while leaving `COMPLETED` rows and concurrent callers' locks untouched.

---

## 4. Concurrency-Safe Dispatch (`DispatchCoordinatorDO`)

### A. Preventing Double Assignment
All dispatch mutations (`offerToCandidate`, `acceptOffer`, `expireOffer`, `cancelOrder`, `markPickedUp`, `markDelivered`) execute inside a single-writer Cloudflare SQLite Durable Object (`DispatchCoordinatorDO`) wrapped in synchronous atomic transactions (`this.ctx.storage.transactionSync(...)`).

When a rider calls `POST /api/riders/:id/offers/:offerId/accept`, `DispatchEngine.acceptOffer()` verifies **five invariants atomically** in a single transaction before committing:
1. `offer.rider_id === riderId` (`403 FORBIDDEN` on cross-rider theft)
2. `offer.status === 'OFFERED'`
3. `offer.epoch === order.current_epoch` (monotonic fencing epoch)
4. `offer.expires_at_ms > nowMs` (clock-enforced expiry even before alarm fires)
5. `order.status === 'OFFERED' && order.assigned_rider_id === null` AND `rider.active_orders < rider.capacity` (`409 RIDER_AT_CAPACITY`)

Only if all checks pass does the transaction mark `offer.status = 'ACCEPTED'`, set `order.assigned_rider_id = riderId`, increment `rider.active_orders`, cancel the pending `OFFER_TIMEOUT` job, and append an `OFFER_ACCEPTED` outbox event. Parallel duplicate accepts or cross-rider races serialize inside the DO and deterministically yield exactly one `200 OK` and `409 OFFER_EXPIRED` for all losers.

### B. Rider Accepting After the 30-Second Timeout
1. When an offer is created (`OFFER_TIMEOUT_MS = 30_000`), `DispatchEngine` persists a `PENDING` `OFFER_TIMEOUT` row in `scheduled_jobs` with `due_at_ms = nowMs + 30_000` and arms the DO's single alarm (`armNextAlarm()`) to the earliest pending `due_at_ms`.
2. When the alarm fires, `alarm()` runs `processDueOfferTimeouts(nowMs)`:
   - Marks the offer `TIMED_OUT`
   - Resets `order.status = 'READY'` and **increments `order.current_epoch`**
   - Cascades the order to the next untried candidate rider (expanding search radius across `3 -> 6 -> 10 -> 15 km` up to `MAX_OFFER_ATTEMPTS = 5`).
3. If the first rider submits `/accept` after `expires_at_ms` (even if the alarm hasn't fired yet, or after the order was re-offered to Rider 2), `acceptOffer()` rejects it with `409 OFFER_EXPIRED` due to both `offer.expires_at_ms <= nowMs` and `offer.epoch !== order.current_epoch`, without disturbing Rider 2's active offer.

### C. Scaling 5-Second Location Writes
- `POST /api/riders/:id/location` writes **only** to Upstash Redis in **1 HTTP `/pipeline` call** (`GEOADD riders:geo`, `ZADD online_riders`, `HSET rider:<id>`). Zero Neon Postgres writes and zero DO SQLite writes occur on location pings.
- Speed smoothing uses an EWMA filter (`updateEwmaSpeedMps` in `src/lib/geo.ts`, `alpha = 0.35`, clamped to `2.0–15.0 m/s`) with GPS teleportation spike rejection (`> 33.33 m/s` / `120 km/h` flagged as `spike_rejected: true`).
- Live fan-out to subscribed customers runs asynchronously inside `c.executionCtx.waitUntil(...)`, pushing updated coordinates and recomputed ETA to the order's `TrackingHubDO` shard.
- Dispatch candidate lookup (`findNearestOnlineRiders`) runs `GEOSEARCH ... ASC COUNT 100 WITHDIST` followed by a single pipelined `ZSCORE` batch enforcing a strict 60-second online heartbeat cutoff (`RIDER_OFFLINE_MS = 60_000`). Stale riders are opportunistically evicted during DO alarms (`evictStaleRiders`).

---

## 5. Async Queue & Outbox Synchronization

- Marking an order `READY` (`POST /api/orders/:id/status`) publishes **one** message to Cloudflare Queue `tomato-live-dispatch` and returns immediately — dispatch never runs synchronously in the restaurant's HTTP request.
- The Queue consumer (`src/index.ts`, `max_batch_size: 10`, `max_retries: 3`) forwards each message to `DispatchCoordinatorDO` (`/dispatch`).
- Inside `DispatchCoordinatorDO`, outbox synchronization (`outbox_events` -> Neon `dispatch_events` + `orders`) uses a single-flight `outboxFlushPromise` lock:
  - On `OFFER_SENT` / `DISPATCH_EXHAUSTED`, `flushOutbox()` and `publishTrackingEvent()` run via `this.ctx.waitUntil(...)` so queue throughput is never blocked by Neon HTTP latency.
  - On `OFFER_ACCEPTED` and `ORDER_CANCELLED`, `flushOutbox()` is awaited synchronously so immediate `GET /api/orders/:id` reads observe the committed `rider_id` and `dispatch_epoch`.

---

## 6. Real-Time SSE Tracking & Decomposed ETA

- `GET /api/orders/:id/track` (JWT via `Authorization` header or `?token=` query param for browser `EventSource`) hashes `order_id` onto `TRACKING_SHARD_COUNT = 4` `TrackingHubDO` shards (`hub-0` .. `hub-3`).
- Each shard keeps an in-memory 50-event ring buffer (`MAX_RING_BUFFER = 50`) and monotonic per-order sequence numbers (`id: <seq>`).
- Reconnecting clients send `Last-Event-ID`; missed frames are replayed in order. If either the initial snapshot or the final replayed frame is terminal (`DELIVERED` or `CANCELLED`), `closeSubscriber()` closes the stream immediately.
- Non-terminal streams emit `: keepalive` comments every 20s and auto-close after 10 minutes (`IDLE_CLOSE_MS`) to protect Workers Free DO duration quotas.
- `computeDecomposedEta()` (`src/lib/geo.ts`) decomposes ETA into four explicit components: `remaining_prep_sec`, `rider_to_restaurant_sec`, `pickup_buffer_sec`, and `restaurant_to_customer_sec` using Haversine road-factor distance and the rider's EWMA speed.

---

## 7. Payment Webhook Verification

`POST /api/payments/webhook` (`src/routes/payments.ts`, `src/lib/db.ts`, `src/lib/crypto.ts`):
1. Reads raw request bytes **before** JSON parsing and verifies `X-Signature: t=<unix_sec>,v1=<hex_hmac_sha256>` against `HMAC-SHA256(PAYMENT_WEBHOOK_SECRET, "<t>.<raw_body>")` using constant-time byte comparison (`crypto.subtle.timingSafeEqual` with XOR fallback) and a ±300s timestamp skew window (`401 INVALID_WEBHOOK_SIGNATURE` on mismatch or stale timestamp).
2. Fetches the target order **before** writing to `payment_webhooks`:
   - Missing order -> `404 ORDER_NOT_FOUND` (no orphan webhook row).
   - `payment.succeeded` with `Number(data.amount) !== Number(order.total)` -> `422 PAYMENT_AMOUNT_MISMATCH` (no webhook row written, order unchanged).
3. Inserts `webhook_id` into `payment_webhooks` with `ON CONFLICT DO NOTHING` (replays return `200` with `replayed: true` and `X-Idempotency-Replayed: true`).
4. Updates `orders` with `WHERE id = $1 AND total = $2 AND status <> 'CANCELLED'`, transitioning `PLACED -> ACCEPTED` atomically without ever resurrecting a `CANCELLED` order or publishing a spurious SSE event for it.

---

## 8. Grounded AI Support & Forensic Attribution

- `analyzeOrderDelays()` (`src/lib/forensics.ts`) computes a deterministic latency budget (`payment_lag_sec`, `kitchen_prep_sec`, `kitchen_prep_overrun_sec`, `dispatch_wait_sec`, `offer_cascade_count`) and rider telemetry (`online`, `speed_mps`, `distance_to_target_m`, `wrong_direction_or_stalled`) to classify orders into concrete delay causes (`ON_TIME`, `PAYMENT_PENDING`, `RESTAURANT_ACCEPT_DELAY`, `KITCHEN_PREP_OVERRUN`, `DISPATCH_SUPPLY_WAIT`, `RIDER_STALL_OR_WRONG_DIRECTION`, `RIDER_EN_ROUTE_DELAY`, `DELIVERED`, `CANCELLED`).
- `POST /api/support/ask` authorizes the caller against the order, computes `ForensicAttribution` from live Neon + Upstash state, and calls Groq with a strict grounded system prompt across a 3-model cascade (`openai/gpt-oss-20b` -> `qwen/qwen3.8-27b` -> `openai/gpt-oss-120b`), falling back to the deterministic `facts_summary` if all LLM calls fail or rate-limit.
- `GET /api/orders/:id/proof` returns the forensic attribution alongside the immutable `dispatch_events` ledger for auditing and walkthrough verification.

---

## 9. Bonus Track Architecture (+30 pts)

1. **Upstash Redis Rate Limiting (`src/lib/ratelimit.ts`)**
   - Fixed-window `INCR` + `EXPIRE` in 1 `/pipeline` call per request; fails open on transient Redis errors.
   - Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `429 RATE_LIMITED` + `Retry-After` on breach.
   - Enforced on `POST /api/orders` (`120/60s`), `POST /api/riders/:id/location` (`60/60s`), and `POST /api/support/ask` (`20/60s`); `/api/eval/actors` and `/api/payments/webhook` are exempt.

2. **Surge-Aware Assignment (`src/do/dispatch-engine.ts`, `src/do/dispatch-coordinator.ts`)**
   - `computeSurgeMultiplier(pendingOrders, freeSlots)` computes `1.0x`, `1.25x` (`ratio >= 0.6`), `1.5x` (`>= 1.0`), and `1.75x` (`>= 1.5`).
   - When `surge >= 1.25x`, initial search radius widens automatically from `3 km` to `6 km`, non-batched capacity fallback activates, and `X-Surge-Multiplier` is returned on `/accept` and recorded in `offers` and `dispatch_events`.

3. **2-Order Route Batching & Load-Aware Burst Spreading (`src/do/dispatch-engine.ts`)**
   - `isRouteBatchCompatible()` checks pickup separation `<= 1,000 m` and dropoff separation `<= 1,500 m`.
   - `offerToCandidate()` computes `effectiveLoad = rider.active_orders + pendingOffers` (via `listActiveOffersForRider`) and selects across 5 tiers:
     1. **Pass 1:** Active rider with `effectiveLoad < capacity` and a route-compatible assigned order (`batched_with_order_id` set).
     2. **Pass 2:** Nearest truly free rider (`effectiveLoad === 0`).
     3. **Pass 3:** Idle rider (`active_orders === 0`) with `effectiveLoad < capacity`, sorted by lowest `effectiveLoad` (spreads burst offers evenly instead of piling onto the nearest rider).
     4. **Pass 4:** Under surge (`>= 1.25x`), any rider with `effectiveLoad < capacity`, lowest `effectiveLoad` first.
     5. **Pass 5:** Overflow spread by lowest `effectiveLoad` so burst overflow doesn't prematurely mark orders `UNASSIGNABLE`.

---

## 10. Free-Tier Guardrails & Verified Benchmarks

- **Cloudflare Workers Free:** WebCrypto-only auth/HMAC, pre-serialized `/openapi.json`, zero-CDN `/docs` (`< 1 ms` CPU), bundle size `510.80 KiB` (`119.30 KiB` gzip).
- **Cloudflare Queues Free (10k ops/day):** Strictly 1 message per `READY` order (300 orders = 900 ops); all 30s timeouts and radius expansions run in DO Alarms.
- **Verified Test Results:**
  - `npm run typecheck`: exit `0`
  - `npm test` (Vitest): **14 / 14 passed** (crypto, state machine & RBAC, ETA/forensics, dispatch race/batching/surge/burst)
  - `scripts/adversarial.ts` (live `wrangler dev --local` + Neon + Upstash): **41 / 41 passed**
  - `RIDERS=100 ORDERS=300 npx tsx scripts/simulate.ts`: **300 / 300** orders created & READY, **200 / 200** concurrent rider slots filled, **0** double assignments, **0** capacity violations.
