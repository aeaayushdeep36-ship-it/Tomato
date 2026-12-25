# Deploy Tomato Live from Scratch (Windows PowerShell)

Complete first-time deployment runbook for **Tomato Live** on **Cloudflare Workers** with Neon PostgreSQL, Upstash Redis, Cloudflare Queues, SQLite Durable Objects, Groq AI, and the built React 19/Vite frontend.

## Prerequisites

- **Node.js** `>= 20` and `npm`
- **Cloudflare account** with Workers, SQLite Durable Objects, and Cloudflare Queues enabled
- **`.dev.vars`** populated in `D:\Freelance\Tomato` with all 6 secrets:
  - `DATABASE_URL` (Neon PostgreSQL)
  - `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` (Upstash Redis)
  - `GROQ_API_KEY` (Groq)
  - `JWT_SECRET`
  - `PAYMENT_WEBHOOK_SECRET`

---

## 1. Authenticate with Cloudflare

Open **Windows PowerShell** and log in to your Cloudflare account:

```powershell
cd D:\Freelance\Tomato
npx wrangler login
npx wrangler whoami
```

Wrangler will open your browser so you can approve OAuth access.

---

## 2. Install Dependencies & Apply Neon PostgreSQL Schema

```powershell
npm install
npm --prefix web install
npm run migrate
```

`npm run migrate` executes `migrations/001_init.sql` idempotently (`CREATE TABLE IF NOT EXISTS`), creating `actors`, `orders`, `idempotency_keys`, `payment_webhooks`, and `dispatch_events`.

---

## 3. Create the Cloudflare Queue

`wrangler.jsonc` binds both producer and consumer for `tomato-live-dispatch`:

```powershell
npx wrangler queues create tomato-live-dispatch
```

> **Note:** Cloudflare Queues requires the Workers Paid plan. If prompted, enable it once in the Cloudflare dashboard and re-run the command above. The SQLite Durable Objects migration (`tag: "v1"` for `DispatchCoordinatorDO` and `TrackingHubDO`) is applied automatically on your first `wrangler deploy`.

---

## 4. Upload the 6 Production Secrets

Non-secret variables (`ENABLE_EVAL_ENDPOINTS`, `TRACKING_SHARD_COUNT`, `GROQ_PRIMARY_MODEL`, `GROQ_FALLBACK_MODEL`, `GROQ_TERTIARY_MODEL`) are already configured in `wrangler.jsonc`. Upload only the 6 secret keys from `.dev.vars`:

```powershell
$secretKeys = @(
  'DATABASE_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'GROQ_API_KEY',
  'JWT_SECRET',
  'PAYMENT_WEBHOOK_SECRET'
)

$vars = @{}
Get-Content .dev.vars | ForEach-Object {
  if ($_ -match '^([^#=]+)=(.*)$') {
    $vars[$matches[1].Trim()] = $matches[2].Trim().Trim('"')
  }
}

foreach ($k in $secretKeys) {
  if (-not $vars.ContainsKey($k) -or [string]::IsNullOrWhiteSpace($vars[$k])) {
    throw "Missing $k in .dev.vars"
  }
  $vars[$k] | npx wrangler secret put $k
}
```

Verify all 6 secret names are registered:

```powershell
npx wrangler secret list
```

---

## 5. Run Pre-Deploy Checks & Deploy to Cloudflare Workers

```powershell
npm run typecheck
npm --prefix web run typecheck
npm test
npm run deploy
```

`npm run deploy` runs `npm run build:web` (compiling `./web/dist`) followed by `wrangler deploy`, publishing:
- Worker API (`src/index.ts`)
- Static SPA assets (`./web/dist`)
- Durable Objects (`DispatchCoordinatorDO`, `TrackingHubDO` with `v1` SQLite migration)
- Queue producer + consumer (`tomato-live-dispatch`)

Copy the live `*.workers.dev` URL printed at the end of `wrangler deploy`.

---

## 6. Verify the Live Production Deployment

Replace `<YOUR_WORKERS_URL>` with the URL printed in Step 5:

```powershell
$env:BASE_URL = "<YOUR_WORKERS_URL>"

# Load PAYMENT_WEBHOOK_SECRET from .dev.vars into this PowerShell session
Get-Content .dev.vars | ForEach-Object {
  if ($_ -match '^PAYMENT_WEBHOOK_SECRET=(.*)$') {
    $env:PAYMENT_WEBHOOK_SECRET = $matches[1].Trim().Trim('"')
  }
}

# 1. Check /health, /openapi.json, and /docs
Invoke-RestMethod "$env:BASE_URL/health"
(Invoke-WebRequest "$env:BASE_URL/openapi.json").StatusCode
(Invoke-WebRequest "$env:BASE_URL/docs").StatusCode

# 2. Run live API verification suites against production
npx tsx scripts/smoke.ts
npx tsx scripts/adversarial.ts
npx tsx scripts/day-to-day.ts
```

Optional high-concurrency load check against production:

```powershell
$env:RIDERS = "50"
$env:ORDERS = "100"
npm run simulate
```

---

## 7. Push Your Code to GitHub

Confirm `.dev.vars` is not listed as untracked/staged (it is excluded by `.gitignore`), then commit and push:

```powershell
git status
git add .
git commit -m "chore: production deployment and live API verification"
git push origin main
```

---

## Quick Re-Deploy Workflow (After Future Edits)

Once the queue and secrets exist, future updates only require:

```powershell
npm run typecheck
npm test
npm run verify:live
npm run deploy
```
