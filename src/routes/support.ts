import { Hono } from 'hono';
import { z } from 'zod';
import { createDb, getOrderById } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { answerSupportQuestion } from '../lib/forensics.ts';
import { rateLimit } from '../lib/ratelimit.ts';
import { getRiderLocationState } from '../lib/redis.ts';
import { type AppEnv, assertOrderReadAccess, requireAuth } from './auth.ts';

const supportAskSchema = z.object({
  order_id: z.string().min(1),
  question: z.string().min(1).max(500),
});

export const supportRoutes = new Hono<AppEnv>();

supportRoutes.post('/ask', requireAuth(), rateLimit({ bucket: 'support', limit: 20, windowSec: 60 }), async (c) => {
  const actor = c.get('actor');
  const parsed = supportAskSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid support question payload', {
      issues: parsed.error.issues,
    });
  }

  const sql = createDb(c.env.DATABASE_URL);
  const order = await getOrderById(sql, parsed.data.order_id);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${parsed.data.order_id} not found`);
  }
  assertOrderReadAccess(order, actor);

  const riderState = order.rider_id
    ? await getRiderLocationState(
        { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
        order.rider_id,
      )
    : null;

  const result = await answerSupportQuestion(c.env, parsed.data.question, order, riderState);
  return c.json(result);
});
