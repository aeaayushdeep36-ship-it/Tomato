import { neon } from '@neondatabase/serverless';
import type { OrderItem, OrderRecord, OrderStatus, Role } from '../types.ts';

export type SqlClient = ReturnType<typeof neon>;

export function createDb(databaseUrl: string): SqlClient {
  return neon(databaseUrl);
}

export interface SeedActorRow {
  id: string;
  role: Role;
  name: string;
  lat: number | null;
  lng: number | null;
  capacity: number;
}

/**
 * Single batched INSERT using Postgres unnest() — 1 HTTP subrequest for all actors.
 */
export async function insertActorsBatch(sql: SqlClient, actors: SeedActorRow[]): Promise<void> {
  if (actors.length === 0) return;
  const ids = actors.map((a) => a.id);
  const roles = actors.map((a) => a.role);
  const names = actors.map((a) => a.name);
  const lats = actors.map((a) => a.lat);
  const lngs = actors.map((a) => a.lng);
  const caps = actors.map((a) => a.capacity);

  await sql`
    INSERT INTO actors (id, role, name, lat, lng, capacity)
    SELECT * FROM unnest(
      ${ids}::text[],
      ${roles}::text[],
      ${names}::text[],
      ${lats}::double precision[],
      ${lngs}::double precision[],
      ${caps}::integer[]
    )
    ON CONFLICT (id) DO UPDATE SET
      lat = EXCLUDED.lat,
      lng = EXCLUDED.lng,
      capacity = EXCLUDED.capacity
  `;
}

export async function getActorById(
  sql: SqlClient,
  id: string,
): Promise<{ id: string; role: Role; name: string; lat: number | null; lng: number | null; capacity: number } | null> {
  const rows = (await sql`
    SELECT id, role, name, lat, lng, capacity FROM actors WHERE id = ${id} LIMIT 1
  `) as Array<{ id: string; role: Role; name: string; lat: number | null; lng: number | null; capacity: number }>;
  return rows[0] ?? null;
}

export async function getOrderById(sql: SqlClient, orderId: string): Promise<OrderRecord | null> {
  const rows = (await sql`
    SELECT * FROM orders WHERE id = ${orderId} LIMIT 1
  `) as OrderRecord[];
  return rows[0] ?? null;
}

export async function getActiveOrdersForRider(sql: SqlClient, riderId: string): Promise<OrderRecord[]> {
  return (await sql`
    SELECT * FROM orders
    WHERE rider_id = ${riderId} AND status IN ('READY', 'PICKED_UP')
    ORDER BY placed_at ASC
  `) as OrderRecord[];
}

export async function getDispatchEvents(
  sql: SqlClient,
  orderId: string,
): Promise<Array<Record<string, unknown>>> {
  return (await sql`
    SELECT event_id, order_id, rider_id, offer_id, dispatch_epoch, event_type,
           prev_status, new_status, active_orders_after, rider_capacity, metadata, created_at
    FROM dispatch_events
    WHERE order_id = ${orderId}
    ORDER BY created_at ASC
  `) as Array<Record<string, unknown>>;
}

export async function claimIdempotencyKey(
  sql: SqlClient,
  actorId: string,
  key: string,
  requestHash: string,
): Promise<
  | { state: 'CLAIMED' }
  | { state: 'MISMATCH' }
  | { state: 'IN_PROGRESS' }
  | { state: 'COMPLETED'; responseStatus: number; responseBody: unknown }
> {
  const inserted = (await sql`
    INSERT INTO idempotency_keys (actor_id, idempotency_key, request_hash, status)
    VALUES (${actorId}, ${key}, ${requestHash}, 'IN_PROGRESS')
    ON CONFLICT (actor_id, idempotency_key) DO NOTHING
    RETURNING actor_id
  `) as Array<{ actor_id: string }>;

  if (inserted.length > 0) return { state: 'CLAIMED' };

  const existing = (await sql`
    SELECT request_hash, status, response_status, response_body
    FROM idempotency_keys
    WHERE actor_id = ${actorId} AND idempotency_key = ${key}
    LIMIT 1
  `) as Array<{
    request_hash: string;
    status: string;
    response_status: number | null;
    response_body: unknown;
  }>;

  const row = existing[0];
  if (!row) return { state: 'IN_PROGRESS' };
  if (row.request_hash !== requestHash) return { state: 'MISMATCH' };
  if (row.status === 'COMPLETED' && row.response_status !== null) {
    return { state: 'COMPLETED', responseStatus: row.response_status, responseBody: row.response_body };
  }
  return { state: 'IN_PROGRESS' };
}

export async function releaseIdempotencyKey(
  sql: SqlClient,
  actorId: string,
  key: string,
): Promise<void> {
  await sql`
    DELETE FROM idempotency_keys
    WHERE actor_id = ${actorId}
      AND idempotency_key = ${key}
      AND status = 'IN_PROGRESS'
  `;
}

export async function createOrderAndCompleteIdempotency(
  sql: SqlClient,
  params: {
    id: string;
    customerId: string;
    restaurantId: string;
    items: OrderItem[];
    total: number;
    pickupLat: number;
    pickupLng: number;
    dropoffLat: number;
    dropoffLng: number;
    estimatedPrepSec: number;
    idempotencyKey: string;
  },
): Promise<OrderRecord> {
  const itemsJson = JSON.stringify(params.items);
  const rows = (await sql`
    INSERT INTO orders (
      id, customer_id, restaurant_id, status, payment_status, items, total,
      pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, estimated_prep_sec
    )
    VALUES (
      ${params.id}, ${params.customerId}, ${params.restaurantId}, 'PLACED', 'PENDING',
      ${itemsJson}::jsonb, ${params.total},
      ${params.pickupLat}, ${params.pickupLng}, ${params.dropoffLat}, ${params.dropoffLng},
      ${params.estimatedPrepSec}
    )
    RETURNING *
  `) as OrderRecord[];

  const order = rows[0]!;
  await sql`
    UPDATE idempotency_keys
    SET status = 'COMPLETED', response_status = 201, response_body = ${JSON.stringify(order)}::jsonb
    WHERE actor_id = ${params.customerId} AND idempotency_key = ${params.idempotencyKey}
  `;
  return order;
}

export async function processPaymentWebhookIdempotent(
  sql: SqlClient,
  params: {
    webhookId: string;
    orderId: string;
    eventType: string;
    amount: number;
    signatureTs: number;
  },
): Promise<{
  replayed: boolean;
  order: OrderRecord | null;
  amountMismatch?: boolean;
  expectedAmount?: number;
  refundRequired?: boolean;
}> {
  const order = await getOrderById(sql, params.orderId);
  if (!order) {
    return { replayed: false, order: null };
  }

  if (params.eventType === 'payment.succeeded' && Number(params.amount) !== Number(order.total)) {
    return {
      replayed: false,
      order,
      amountMismatch: true,
      expectedAmount: Number(order.total),
    };
  }

  const inserted = (await sql`
    INSERT INTO payment_webhooks (webhook_id, order_id, event_type, amount, signature_ts)
    VALUES (${params.webhookId}, ${params.orderId}, ${params.eventType}, ${params.amount}, ${params.signatureTs})
    ON CONFLICT (webhook_id) DO NOTHING
    RETURNING webhook_id
  `) as Array<{ webhook_id: string }>;

  if (inserted.length === 0) {
    return {
      replayed: true,
      order,
      refundRequired: params.eventType === 'payment.succeeded' && order.status === 'CANCELLED',
    };
  }

  if (params.eventType === 'payment.succeeded') {
    const updated = (await sql`
      UPDATE orders
      SET payment_status = 'PAID',
          paid_at = COALESCE(paid_at, NOW()),
          status = CASE WHEN status = 'PLACED' THEN 'ACCEPTED' ELSE status END,
          accepted_at = CASE WHEN status = 'PLACED' THEN COALESCE(accepted_at, NOW()) ELSE accepted_at END,
          status_version = status_version + 1,
          updated_at = NOW()
      WHERE id = ${params.orderId}
        AND total = ${params.amount}
        AND status <> 'CANCELLED'
      RETURNING *
    `) as OrderRecord[];

    // Late payment arrived after order was already CANCELLED: record durable refund reconciliation audit event.
    if (updated.length === 0 && order.status === 'CANCELLED') {
      const metaJson = JSON.stringify({
        webhook_id: params.webhookId,
        amount: params.amount,
        reason: 'LATE_PAYMENT_ON_CANCELLED_ORDER',
      });
      await sql`
        INSERT INTO dispatch_events (
          event_id, order_id, dispatch_epoch, event_type, prev_status, new_status, metadata
        )
        VALUES (
          ${`refund_${params.webhookId}`}, ${params.orderId}, ${order.dispatch_epoch},
          'PAYMENT_REFUND_REQUIRED', 'CANCELLED', 'CANCELLED', ${metaJson}::jsonb
        )
        ON CONFLICT (event_id) DO NOTHING
      `;
      return { replayed: false, order, refundRequired: true };
    }

    return { replayed: false, order: updated[0] ?? order, refundRequired: false };
  }

  return { replayed: false, order, refundRequired: false };
}

export async function transitionOrderStatus(
  sql: SqlClient,
  params: {
    orderId: string;
    expectedStatus: OrderStatus;
    nextStatus: OrderStatus;
    riderId?: string | null;
    cancelReason?: string | null;
    dispatchEpoch?: number;
  },
): Promise<OrderRecord | null> {
  const rows = (await sql`
    UPDATE orders
    SET status = ${params.nextStatus},
        rider_id = COALESCE(${params.riderId ?? null}, rider_id),
        accepted_at = CASE WHEN ${params.nextStatus} = 'ACCEPTED' THEN COALESCE(accepted_at, NOW()) ELSE accepted_at END,
        ready_at = CASE WHEN ${params.nextStatus} = 'READY' THEN COALESCE(ready_at, NOW()) ELSE ready_at END,
        picked_up_at = CASE WHEN ${params.nextStatus} = 'PICKED_UP' THEN COALESCE(picked_up_at, NOW()) ELSE picked_up_at END,
        delivered_at = CASE WHEN ${params.nextStatus} = 'DELIVERED' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
        cancelled_at = CASE WHEN ${params.nextStatus} = 'CANCELLED' THEN COALESCE(cancelled_at, NOW()) ELSE cancelled_at END,
        cancel_reason = COALESCE(${params.cancelReason ?? null}, cancel_reason),
        dispatch_epoch = GREATEST(dispatch_epoch, ${params.dispatchEpoch ?? 0}),
        status_version = status_version + 1,
        updated_at = NOW()
    WHERE id = ${params.orderId} AND status = ${params.expectedStatus}
    RETURNING *
  `) as OrderRecord[];
  return rows[0] ?? null;
}

export async function applyDispatchSyncToPostgres(
  sql: SqlClient,
  event: {
    event_id: string;
    order_id: string;
    rider_id?: string | null;
    offer_id?: string | null;
    dispatch_epoch: number;
    event_type: string;
    prev_status?: string | null;
    new_status?: string | null;
    active_orders_after?: number | null;
    rider_capacity?: number | null;
    offer_cascade_count?: number;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await sql`
    INSERT INTO dispatch_events (
      event_id, order_id, rider_id, offer_id, dispatch_epoch, event_type,
      prev_status, new_status, active_orders_after, rider_capacity, metadata
    )
    VALUES (
      ${event.event_id}, ${event.order_id}, ${event.rider_id ?? null}, ${event.offer_id ?? null},
      ${event.dispatch_epoch}, ${event.event_type}, ${event.prev_status ?? null}, ${event.new_status ?? null},
      ${event.active_orders_after ?? null}, ${event.rider_capacity ?? null},
      ${JSON.stringify(event.metadata ?? {})}::jsonb
    )
    ON CONFLICT (event_id) DO NOTHING
  `;

  if (event.event_type === 'OFFER_ACCEPTED' && event.rider_id) {
    await sql`
      UPDATE orders
      SET rider_id = ${event.rider_id},
          assigned_at = COALESCE(assigned_at, NOW()),
          dispatch_epoch = GREATEST(dispatch_epoch, ${event.dispatch_epoch}),
          offer_cascade_count = GREATEST(offer_cascade_count, ${event.offer_cascade_count ?? 0}),
          status_version = status_version + 1,
          updated_at = NOW()
      WHERE id = ${event.order_id} AND rider_id IS NULL
    `;
  } else if (event.event_type === 'OFFER_SENT' || event.event_type === 'OFFER_TIMED_OUT') {
    await sql`
      UPDATE orders
      SET dispatch_epoch = GREATEST(dispatch_epoch, ${event.dispatch_epoch}),
          offer_cascade_count = GREATEST(offer_cascade_count, ${event.offer_cascade_count ?? 0}),
          updated_at = NOW()
      WHERE id = ${event.order_id}
    `;
  }
}
