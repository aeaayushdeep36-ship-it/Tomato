# Tomato Live — Order Dispatch & Live Tracking Backend

High-concurrency food-delivery order dispatch, geospatial rider tracking, HMAC-verified payment webhooks, SSE live ETA streaming, and grounded AI support built for Cloudflare Workers, SQLite Durable Objects, Cloudflare Queues, Neon PostgreSQL, Upstash Redis, and Groq.

## Architecture

- **API Layer (Cloudflare Workers + Hono):** JWT auth (`HS256` pinned via native WebCrypto), Zod validation, unified error envelope (`{ error: { code, message, details, request_id } }`), telemetry headers (`X-Request-Id`, `X-Dispatch-Epoch`, `X-Idempotency-Replayed`, `Server-Timing`), and cached OpenAPI 3.1 docs at `/docs` and `/openapi.json`.
- **Primary Relational Store (Neon PostgreSQL):** Single source of truth for durable `actors`, `orders`, `idempotency_keys` (`UNIQUE(actor_id, idempotency_key)` + `request_hash`), `payment_webhooks` (`UNIQUE(webhook_id)`), and append-only `dispatch_events` audit ledger.
- **Geospatial Location Store (Upstash Redis):** High-frequency 5-second rider pings stored via pipelined `GEOADD` + `ZADD riders:online` + `HSET rider:<id>`. Riders silent for >60s are filtered out of `GEOSEARCH` and evicted on sweep.
- **Async Dispatch Queue (Cloudflare Queues):** `POST /api/orders/:id/status` (`READY`) never runs dispatch inside HTTP—it enqueues one message to `DISPATCH_QUEUE`, whose consumer invokes `DispatchCoordinatorDO`.
- **Linearizable Dispatch Engine (`DispatchCoordinatorDO` SQLite):** Single-threaded SQLite Durable Object owning monotonic `dispatch_epoch` fencing tokens, atomic offer acceptance, strict `rider_capacity` guards, a persisted Min-Heap `scheduled_jobs` table driven by `alarm()` for 30-second offer timeout cascades and radius expansion (`3 -> 6 -> 10 -> 15 km`), and a transactional `outbox_events` table synced idempotently to PostgreSQL.
- **Multiplexed Realtime Tracking (`TrackingHubDO`):** 4 sharded SSE hubs with bounded in-memory ring buffers, `Last-Event-ID` reconnect replay, 20-second `: keepalive` heartbeats, `X-Accel-Buffering: no`, and terminal/idle auto-close.
- **Grounded AI Support (`POST /api/support/ask`):** Forensic Latency-Budget Delay Attribution Engine (detecting payment lag, kitchen prep overrun, dispatch supply wait, and rider stall/wrong-direction anomalies) backing Groq tool-calling (`openai/gpt-oss-20b` -> `qwen/qwen3.8-27b` -> `openai/gpt-oss-120b` -> deterministic fallback).

## API Contract

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/docs` & `/openapi.json` | OpenAPI 3.1 interactive documentation |
| `GET` | `/health` | PostgreSQL + Redis + bindings health check |
| `POST` | `/api/eval/actors` | Seed riders, restaurants, customers (gated by `ENABLE_EVAL_ENDPOINTS=true`, 3 batched subrequests) |
| `POST` | `/api/orders` | Idempotent order creation (`Idempotency-Key` header required) |
| `GET` | `/api/orders/:id` | Order details (`id`, `status`, `total`, decomposed `eta_sec`) |
| `POST` | `/api/orders/:id/status` | Strict FSM transitions (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, `CANCELLED`) |
| `GET` | `/api/orders/:id/track` | SSE stream (`Authorization: Bearer` or `?token=`, supports `Last-Event-ID`) |
| `GET` | `/api/orders/:id/proof` | Read-only dispatch epoch ledger & forensic delay attribution |
| `POST` | `/api/riders/:id/location` | 5s GPS ping ingestion (EWMA speed + >120 km/h spike filter) |
| `GET` | `/api/riders/:id/offers` | Active non-expired offers `{"offers": [{"offer_id", "order_id"}]}` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | Atomic offer acceptance (fencing epoch + capacity check) |
| `POST` | `/api/payments/webhook` | Raw-body HMAC-SHA256 verified webhook (`X-Signature: t=<unix>,v1=<hex>`) |
| `POST` | `/api/support/ask` | Grounded AI support + ops delay-reason classification |

## Local Setup & Verification

```bash
npm install
cp .dev.vars.example .dev.vars
# Fill DATABASE_URL (Neon), UPSTASH_REDIS_REST_URL/TOKEN, GROQ_API_KEY, JWT_SECRET

npm run migrate        # Apply migrations/001_init.sql to Neon PostgreSQL
npm run typecheck      # TypeScript strict check
npm test               # Unit + G1 concurrency race tests
npm run dev            # Run local Cloudflare Worker
```

### Running the Verification & Load Suites

```bash
BASE_URL=<your-local-or-deployed-url> npx tsx scripts/smoke.ts        # End-to-end smoke test
BASE_URL=<your-local-or-deployed-url> npx tsx scripts/adversarial.ts  # 41-case adversarial security & race suite
BASE_URL=<your-local-or-deployed-url> npx tsx scripts/day-to-day.ts   # 18-case real-world operational suite
BASE_URL=<your-local-or-deployed-url> npm run simulate                # 200–300 orders, 100 moving riders load test
```

## Documentation

- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, data flows, fencing invariants, and scaling design
- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — Cloudflare Workers, Neon PostgreSQL, Upstash Redis, and Groq deployment runbook
- [`TESTING.md`](./TESTING.md) — Full breakdown of all 4 verification suites and observed pass metrics
- [`.dev.vars.example`](./.dev.vars.example) — Local environment variable template
- [`LICENSE`](./LICENSE) — MIT License

## Deployment (Cloudflare Workers)

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for the complete runbook. Quick reference:

```bash
npx wrangler queues create tomato-live-dispatch
npx wrangler secret put DATABASE_URL
npx wrangler secret put UPSTASH_REDIS_REST_URL
npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put JWT_SECRET
npx wrangler secret put PAYMENT_WEBHOOK_SECRET
npm run deploy
```

## Walkthrough Quick Reference

1. **Preventing Double Assignment:** All dispatch offers, acceptances, timeouts, and cancellations execute inside `DispatchCoordinatorDO`'s single-threaded `ctx.storage.transactionSync()`. Every offer carries a monotonic `dispatch_epoch`, and acceptance requires `offer.status = 'OFFERED'`, `offer.epoch = order.current_epoch`, `expires_at_ms > now`, `order.assigned_rider_id IS NULL`, and `rider.active_orders < rider.capacity`.
2. **Rider Accepting After 30s Timeout:** The persisted Min-Heap `alarm()` expires the offer, bumps `order.current_epoch`, and cascades to the next rider. A late accept fails the atomic fencing guard and returns `409 Conflict` (`OFFER_EXPIRED`) with `current_epoch` and `expired_at_ms` without affecting the new offer.
3. **Scaling Location Writes:** 5-second rider pings go straight to Upstash Redis via a single `/pipeline` (`GEOADD` + `ZADD` + `HSET`), never touching PostgreSQL or Durable Object SQLite. GPS spikes (`> 120 km/h`) are rejected before updating coordinates or broadcasting SSE, and riders silent >60s are filtered out of `GEOSEARCH` and evicted lazily on sweep.
