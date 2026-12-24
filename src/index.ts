import { Hono } from 'hono';
import { DispatchCoordinatorDO } from './do/dispatch-coordinator.ts';
import { TrackingHubDO } from './do/tracking-hub.ts';
import { createDb } from './lib/db.ts';
import { AppError, errorResponse } from './lib/errors.ts';
import { pingRedis } from './lib/redis.ts';
import { DOCS_HTML, OPENAPI_JSON } from './openapi.ts';
import { type AppEnv, getDispatchCoordinatorStub } from './routes/auth.ts';
import { evalRoutes } from './routes/eval.ts';
import { orderRoutes } from './routes/orders.ts';
import { paymentRoutes } from './routes/payments.ts';
import { riderRoutes } from './routes/riders.ts';
import { supportRoutes } from './routes/support.ts';
import type { DispatchQueueMessage, Env } from './types.ts';

const app = new Hono<AppEnv>();

// Request ID + Server-Timing telemetry headers on every route.
app.use('*', async (c, next) => {
  const start = Date.now();
  const requestId = c.req.header('X-Request-Id') ?? `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  c.set('requestId', requestId);
  await next();
  c.header('X-Request-Id', requestId);
  c.header('Server-Timing', `total;dur=${Date.now() - start}`);
});

app.onError((err, c) => errorResponse(c, err));

app.notFound((c) =>
  errorResponse(c, new AppError(404, 'NOT_FOUND', `Route ${c.req.method} ${c.req.path} not found`)),
);

app.get('/docs', (c) =>
  c.html(DOCS_HTML, 200, { 'Cache-Control': 'public, max-age=300' }),
);

app.get('/openapi.json', (c) =>
  c.body(OPENAPI_JSON, 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
  }),
);

app.get('/health', async (c) => {
  const start = Date.now();
  let postgresOk = false;
  let redisOk = false;

  try {
    const sql = createDb(c.env.DATABASE_URL);
    await sql`SELECT 1`;
    postgresOk = true;
  } catch {
    postgresOk = false;
  }

  try {
    redisOk = await pingRedis({
      url: c.env.UPSTASH_REDIS_REST_URL,
      token: c.env.UPSTASH_REDIS_REST_TOKEN,
    });
  } catch {
    redisOk = false;
  }

  const healthy = postgresOk && redisOk;
  return c.json(
    {
      status: healthy ? 'ok' : 'degraded',
      components: {
        postgres: postgresOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
        dispatch_do: 'bound',
        dispatch_queue: 'bound',
      },
      latency_ms: Date.now() - start,
    },
    healthy ? 200 : 503,
  );
});

app.route('/api/eval', evalRoutes);
app.route('/api/orders', orderRoutes);
app.route('/api/riders', riderRoutes);
app.route('/api/payments', paymentRoutes);
app.route('/api/support', supportRoutes);

export { DispatchCoordinatorDO, TrackingHubDO };

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<DispatchQueueMessage>, env: Env): Promise<void> {
    const stub = getDispatchCoordinatorStub(env);
    for (const msg of batch.messages) {
      try {
        const res = await stub.fetch('https://dispatch-coordinator/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg.body),
        });
        if (res.ok) {
          msg.ack();
        } else {
          msg.retry({ delaySeconds: 2 });
        }
      } catch {
        msg.retry({ delaySeconds: 2 });
      }
    }
  },
};
