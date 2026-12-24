import { Hono } from 'hono';
import { z } from 'zod';
import { getTrackingHubStub } from '../do/dispatch-coordinator.ts';
import { verifyWebhookSignature } from '../lib/crypto.ts';
import { createDb, processPaymentWebhookIdempotent } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import type { TrackingEvent } from '../types.ts';
import { type AppEnv, requireSecret } from './auth.ts';

const webhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    order_id: z.string().min(1),
    amount: z.number().int().min(0),
  }),
});

export const paymentRoutes = new Hono<AppEnv>();

paymentRoutes.post('/webhook', async (c) => {
  // Always read raw bytes BEFORE JSON parsing so HMAC-SHA256 matches exact wire payload.
  const rawBody = await c.req.text();
  const signature = c.req.header('X-Signature');
  const secret = requireSecret(c.env.PAYMENT_WEBHOOK_SECRET, 'PAYMENT_WEBHOOK_SECRET');

  const check = await verifyWebhookSignature(rawBody, signature, secret);
  if (!check.valid) {
    throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', check.reason);
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Malformed webhook JSON');
  }

  const parsed = webhookSchema.safeParse(jsonBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid webhook payload', {
      issues: parsed.error.issues,
    });
  }

  const sql = createDb(c.env.DATABASE_URL);
  const result = await processPaymentWebhookIdempotent(sql, {
    webhookId: parsed.data.id,
    orderId: parsed.data.data.order_id,
    eventType: parsed.data.type,
    amount: parsed.data.data.amount,
    signatureTs: check.timestampSec,
  });

  if (!result.order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${parsed.data.data.order_id} not found`);
  }
  if (result.amountMismatch) {
    throw new AppError(
      422,
      'PAYMENT_AMOUNT_MISMATCH',
      `Payment amount ${parsed.data.data.amount} does not match order total ${result.expectedAmount}`,
    );
  }

  if (!result.replayed && parsed.data.type === 'payment.succeeded' && result.order.status !== 'CANCELLED') {
    const event: TrackingEvent = {
      type: 'STATUS_CHANGED',
      order_id: result.order.id,
      status: result.order.status,
      rider_id: result.order.rider_id,
      dispatch_epoch: result.order.dispatch_epoch,
      timestamp: new Date().toISOString(),
    };
    c.executionCtx.waitUntil(
      getTrackingHubStub(c.env, result.order.id).fetch('https://tracking-hub/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      }),
    );
  }

  c.header('X-Idempotency-Replayed', String(result.replayed));
  return c.json({
    ok: true,
    replayed: result.replayed,
    order_id: result.order.id,
    status: result.order.status,
    payment_status: result.order.payment_status,
    refund_required: Boolean(result.refundRequired),
  });
});
