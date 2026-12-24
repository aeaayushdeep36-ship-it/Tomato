# Testing & Verification Guide — Tomato Live

Tomato Live is verified across four complementary layers: deterministic unit/concurrency tests, an adversarial security & edge-case suite, an 18-case real-world operational suite, and a high-concurrency load simulator.

## 1. Static Type Check & Unit / Concurrency Race Tests

Runs locally without external network dependencies using Vitest:

```bash
npm run typecheck
npm test
```

### Coverage (`17/17` Passing Across 4 Files)
- **`tests/crypto.test.ts` (2 tests):** HS256 JWT signing/verification, role/actor claims, HMAC-SHA256 webhook signature verification, and replay-window enforcement.
- **`tests/state-machine.test.ts` (3 tests):** Strict order FSM transitions (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, `CANCELLED`), illegal transition rejection, and role authorization.
- **`tests/eta-forensics.test.ts` (5 tests):** Decomposed ETA calculation, EWMA speed smoothing, GPS teleportation spike rejection (`> 33.33 m/s`), pre-pickup & en-route wrong-direction/stall attribution, and `RIDER_OFFLINE_MID_DELIVERY` detection.
- **`tests/dispatch-race.test.ts` (7 tests):** Monotonic `dispatch_epoch` fencing, atomic double-accept prevention (`409 Conflict`), 30-second offer timeout cascade, `rider_capacity` enforcement, pre-pickup-only route batching (`ASSIGNED` vs `PICKED_UP`), and cancellation-vs-acceptance race resolution.

## 2. Live End-to-End Suites

Start the local Worker (configured via `.dev.vars`) in one terminal:

```bash
npm run dev
```

Then run any live verification script against your local or deployed Worker URL by setting `BASE_URL`:

### A. Quick Smoke Test (`scripts/smoke.ts`)
Verifies `/health`, `/openapi.json`, actor seeding, order creation, payment webhook, dispatch offer/acceptance, live SSE tracking, and grounded AI support.

```bash
BASE_URL="<worker-url>" npx tsx scripts/smoke.ts
```

### B. Adversarial Security & Concurrency Suite (`scripts/adversarial.ts`)
Exercises **41** adversarial checks covering JWT tampering/alg-confusion, cross-actor RBAC isolation, idempotency hash mismatches (`422`), stale/tampered webhook HMACs, simultaneous multi-rider accept races, expired-epoch late accepts, SQL/prompt injection defenses, and malformed payload validation.

```bash
BASE_URL="<worker-url>" npx tsx scripts/adversarial.ts
```

**Verified result:** `41/41 PASS`.

### C. 18-Case Day-to-Day Real-World Operational Suite (`scripts/day-to-day.ts`)
Validates 18 end-to-end production scenarios against live Neon PostgreSQL, Upstash Redis, Durable Objects, Queues, and Groq:

1. Normal lunch order lifecycle (`PLACED -> DELIVERED`)
2. Payment webhook retries & strict idempotency
3. Concurrent order placement & idempotency key collision checks
4. Restaurant rejection & pre-pickup cancellation
5. Late `payment.succeeded` after `CANCELLED` (logs idempotent `PAYMENT_REFUND_REQUIRED` ledger event and returns `refund_required: true`)
6. Offer timeout cascade (`30s`) & radius expansion (`3 -> 6 -> 10 -> 15 km`)
7. Rider capacity ceiling (`active_orders < capacity`)
8. Stale-rider Redis self-healing eviction & `RIDER_OFFLINE_MID_DELIVERY` forensic detection
9. GPS teleportation spike guard (`> 120 km/h` rejected without corrupting `lat/lng` or broadcasting SSE; next valid ping recovers)
10. Multi-order SSE `Last-Event-ID` reconnect replay & terminal auto-close
11. Pre-pickup-only route batching (already-`PICKED_UP` riders are never diverted to a second restaurant)
12. Simultaneous dual-rider accept race (single winner, `409 Conflict` loser)
13. Late accept after offer expiration (`OFFER_EXPIRED` with `current_epoch`)
14. Kitchen prep overrun attribution in `/api/orders/:id/proof` and `/api/support/ask`
15. Dispatch supply wait attribution when zero eligible riders exist
16. Customer support grounded Q&A with Groq + deterministic fallback
17. Pre-pickup & en-route wrong-way / stall telemetry detection
18. Cross-role RBAC enforcement across customer, restaurant, rider, and admin tokens

```bash
BASE_URL="<worker-url>" npx tsx scripts/day-to-day.ts
```

**Verified result:** `TOTAL: 18 | PASS: 18 | GAP: 0 | FAIL: 0`.

### D. High-Concurrency Load Simulator (`scripts/simulate.ts`)
Simulates 100 moving riders sending continuous GPS pings while dispatching 200–300 concurrent orders, verifying zero double-assignments and full capacity adherence.

```bash
BASE_URL="<worker-url>" RIDERS=100 ORDERS=300 npm run simulate
```

**Verified result:** `300/300 READY` orders processed, `200/200` rider capacity slots respected, zero double assignments.
