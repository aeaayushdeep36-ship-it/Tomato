# Deployment Guide — Tomato Live

This guide covers deploying **Tomato Live** to Cloudflare Workers with Neon PostgreSQL, Upstash Redis, Cloudflare Queues, SQLite Durable Objects, and Groq.

## Prerequisites

- **Node.js** `>= 20` and `npm`
- **Cloudflare account** with Workers, SQLite Durable Objects, and Cloudflare Queues enabled (`npx wrangler login`)
- **Neon PostgreSQL** database (`DATABASE_URL`)
- **Upstash Redis** database (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`)
- **Groq API key** (`GROQ_API_KEY`) for grounded AI support (`/api/support/ask`)

## 1. Install Dependencies & Apply Database Schema

```bash
npm install
cp .dev.vars.example .dev.vars
# Populate DATABASE_URL in .dev.vars (or export DATABASE_URL in your shell)
npm run migrate
```

`npm run migrate` executes `migrations/001_init.sql` idempotently against Neon PostgreSQL, creating `actors`, `orders`, `idempotency_keys`, `payment_webhooks`, and `dispatch_events`.

## 2. Create the Cloudflare Queue

`wrangler.jsonc` binds both producer and consumer for `tomato-live-dispatch`:

```bash
npx wrangler queues create tomato-live-dispatch
```

## 3. Configure Production Secrets

Set all required secrets in Cloudflare Workers (never commit `.dev.vars`):

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put UPSTASH_REDIS_REST_URL
npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put JWT_SECRET
npx wrangler secret put PAYMENT_WEBHOOK_SECRET
```

Non-secret runtime variables are already defined in `wrangler.jsonc`:
- `ENABLE_EVAL_ENDPOINTS`: `"true"` (set to `"false"` when disabling `/api/eval/actors` outside evaluation windows)
- `TRACKING_SHARD_COUNT`: `"4"`
- `GROQ_PRIMARY_MODEL`: `"openai/gpt-oss-20b"`
- `GROQ_FALLBACK_MODEL`: `"qwen/qwen3.8-27b"`
- `GROQ_TERTIARY_MODEL`: `"openai/gpt-oss-120b"`

## 4. Deploy to Cloudflare Workers

```bash
npm run typecheck
npm test
npm run deploy
```

On first deploy, Wrangler automatically applies the Durable Objects SQLite migration (`tag: "v1"`) for `DispatchCoordinatorDO` and `TrackingHubDO`.

## 5. Post-Deployment Verification

Replace `<WORKER_URL>` with your deployed `*.workers.dev` URL:

```bash
# 1. Verify PostgreSQL, Redis, and Worker bindings
curl -sS "<WORKER_URL>/health"

# 2. Verify OpenAPI 3.1 spec & Swagger UI
curl -sS -o /dev/null -w "%{http_code}\n" "<WORKER_URL>/openapi.json"
curl -sS -o /dev/null -w "%{http_code}\n" "<WORKER_URL>/docs"

# 3. Run the end-to-end smoke test
BASE_URL="<WORKER_URL>" npx tsx scripts/smoke.ts
```

## Operational Guardrails

- **Zero Idle Compute:** Durable Objects hibernate when idle; `TrackingHubDO` auto-closes SSE streams on terminal order states (`DELIVERED`, `CANCELLED`) or idle timeouts.
- **Redis Write Efficiency:** 5-second rider GPS pings use a single Upstash `/pipeline` (`GEOADD` + `ZADD` + `HSET`) and reject GPS teleportation spikes (`> 120 km/h`) without triggering SSE fan-out.
- **Groq Resilience:** If the primary Groq model rate-limits or times out, `/api/support/ask` cascades through `GROQ_FALLBACK_MODEL`, `GROQ_TERTIARY_MODEL`, and finally a deterministic forensic response grounded in live order/ledger state.
