// Pre-serialized OpenAPI 3.1 document served directly from memory (<1ms CPU on Workers Free).

const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'Tomato Live — Order Dispatch & Live Tracking API',
    version: '1.0.0',
    description:
      'Linearizable food-delivery order dispatch, high-frequency geospatial rider tracking, HMAC-verified payment webhooks, SSE live ETA streaming, and grounded AI support.',
  },
  components: {
    securitySchemes: {
      BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      ErrorEnvelope: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'object' },
              request_id: { type: 'string' },
            },
            required: ['code', 'message', 'request_id'],
          },
        },
        required: ['error'],
      },
      Order: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
          },
          total: { type: 'integer' },
          payment_status: { type: 'string', enum: ['PENDING', 'PAID', 'FAILED'] },
          rider_id: { type: ['string', 'null'] },
          dispatch_epoch: { type: 'integer' },
          eta_sec: { type: ['integer', 'null'] },
        },
        required: ['id', 'status', 'total'],
      },
    },
  },
  paths: {
    '/health': {
      get: { summary: 'Health check (Postgres + Redis connectivity)', responses: { '200': { description: 'Healthy' } } },
    },
    '/api/eval/actors': {
      post: {
        summary: 'Seed test riders, restaurants, and customers (env-flag gated)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  riders: { type: 'integer' },
                  restaurants: { type: 'integer' },
                  customers: { type: 'integer' },
                  near: {
                    type: 'object',
                    properties: { lat: { type: 'number' }, lng: { type: 'number' } },
                    required: ['lat', 'lng'],
                  },
                  rider_capacity: { type: 'integer', default: 2 },
                },
                required: ['near'],
              },
            },
          },
        },
        responses: { '201': { description: 'Actors seeded with JWT tokens' } },
      },
    },
    '/api/orders': {
      post: {
        summary: 'Create an order idempotently',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': {
            description: 'Order created (or replayed idempotently)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } },
          },
          '409': { description: 'Idempotency request in progress' },
          '422': { description: 'Idempotency-Key reused with different payload' },
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Get order details with live decomposed ETA',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Order JSON including id, status, total, and eta_sec',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } },
          },
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        summary: 'Transition order state (enqueues async dispatch when READY)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Order transitioned' },
          '409': { description: 'Illegal state transition or payment required' },
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        summary: 'Realtime SSE stream of rider location, order status, and live ETA',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'token', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'Last-Event-ID', in: 'header', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'text/event-stream' } },
      },
    },
    '/api/orders/{id}/proof': {
      get: {
        summary: 'Read-only dispatch epoch audit ledger and forensic delay attribution',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Audit proof payload' } },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        summary: 'Ingest 5-second rider GPS ping into Redis GEO + update live SSE ETAs',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Location recorded' } },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        summary: 'List active non-expired dispatch offers for a rider',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{"offers": [{"offer_id", "order_id"}]}' } },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        summary: 'Atomically accept a dispatch offer (fencing epoch + capacity guarded)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Offer accepted and rider assigned' },
          '409': { description: 'OFFER_EXPIRED or RIDER_AT_CAPACITY' },
        },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'Signed payment webhook (HMAC-SHA256 X-Signature, idempotent)',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            schema: { type: 'string', example: 't=1735080000,v1=<hex>' },
          },
        ],
        responses: {
          '200': { description: 'Webhook processed idempotently' },
          '401': { description: 'Forged or expired signature rejected' },
        },
      },
    },
    '/api/support/ask': {
      post: {
        summary: 'Grounded AI support via Groq tool-calling + forensic delay classification',
        security: [{ BearerAuth: [] }],
        responses: { '200': { description: 'Grounded support answer + delay_reason' } },
      },
    },
  },
};

export const OPENAPI_JSON = JSON.stringify(OPENAPI_SPEC);

export const DOCS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tomato Live — OpenAPI Docs</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; background: #0f1115; color: #e6edf3; }
      h1 { margin-bottom: 0.25rem; }
      a { color: #58a6ff; }
      .ep { border: 1px solid #30363d; border-radius: 8px; padding: 1rem; margin: 0.75rem 0; background: #161b22; }
      .method { display: inline-block; font-weight: 700; padding: 0.15rem 0.5rem; border-radius: 4px; margin-right: 0.5rem; font-size: 0.85rem; }
      .GET { background: #1f6feb; color: #fff; }
      .POST { background: #238636; color: #fff; }
      code { font-family: ui-monospace, SFMono-Regular, monospace; }
      pre { background: #0d1117; padding: 0.75rem; border-radius: 6px; overflow-x: auto; font-size: 0.85rem; }
    </style>
  </head>
  <body>
    <h1>Tomato Live API</h1>
    <p>OpenAPI 3.1 Specification: <a href="/openapi.json">/openapi.json</a></p>
    <div id="endpoints">Loading OpenAPI spec...</div>
    <script>
      fetch('/openapi.json').then(r => r.json()).then(spec => {
        const root = document.getElementById('endpoints');
        root.innerHTML = '';
        for (const [path, methods] of Object.entries(spec.paths)) {
          for (const [method, info] of Object.entries(methods)) {
            const div = document.createElement('div');
            div.className = 'ep';
            const upper = method.toUpperCase();
            div.innerHTML = '<span class="method ' + upper + '">' + upper + '</span><code>' + path + '</code><p>' + (info.summary || '') + '</p>';
            root.appendChild(div);
          }
        }
      });
    </script>
  </body>
</html>`;
