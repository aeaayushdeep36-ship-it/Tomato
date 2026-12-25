import type {
  CreateOrderPayload,
  EvalActorsResponse,
  LatLng,
  OfferExpiredError,
  OrderProofResponse,
  OrderRecord,
  OrderStatus,
  RiderLocationResponse,
  RiderOffer,
  SupportAskResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  payload: unknown;
  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (obj.error && typeof obj.error === 'object') {
      const inner = obj.error as Record<string, unknown>;
      if (typeof inner.message === 'string' && inner.message.trim().length > 0) {
        return inner.message;
      }
    }
    if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
      return obj.message;
    }
  }
  return fallback;
}

function normalizeOrder(raw: unknown): OrderRecord {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let items: OrderRecord['items'] = [];
  if (Array.isArray(rec.items)) {
    items = rec.items as OrderRecord['items'];
  } else if (typeof rec.items === 'string') {
    try {
      const parsed = JSON.parse(rec.items);
      if (Array.isArray(parsed)) {
        items = parsed as OrderRecord['items'];
      }
    } catch {
      items = [];
    }
  }
  return {
    ...(rec as unknown as OrderRecord),
    items,
    total: Number(rec.total ?? 0),
    pickup_lat: Number(rec.pickup_lat ?? 0),
    pickup_lng: Number(rec.pickup_lng ?? 0),
    dropoff_lat: Number(rec.dropoff_lat ?? 0),
    dropoff_lng: Number(rec.dropoff_lng ?? 0),
    estimated_prep_sec:
      rec.estimated_prep_sec != null ? Number(rec.estimated_prep_sec) : undefined,
    dispatch_epoch:
      rec.dispatch_epoch != null ? Number(rec.dispatch_epoch) : undefined,
  };
}

export async function provisionEvalActors(near: LatLng): Promise<EvalActorsResponse> {
  const res = await fetch('/api/eval/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riders: 2,
      restaurants: 1,
      customers: 1,
      near,
      rider_capacity: 2,
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Failed to provision dispatch actors'),
      res.status,
      data
    );
  }
  return data as EvalActorsResponse;
}

export async function createOrder(
  customerToken: string,
  idempotencyKey: string,
  payload: CreateOrderPayload
): Promise<{ order: OrderRecord; idempotencyReplayed: boolean }> {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerToken}`,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Order creation failed'),
      res.status,
      data
    );
  }
  const replayed =
    res.headers.get('X-Idempotency-Replayed')?.toLowerCase() === 'true';
  return {
    order: normalizeOrder(data),
    idempotencyReplayed: replayed,
  };
}

export async function settleOrderPayment(
  token: string,
  orderId: string
): Promise<{
  ok: boolean;
  replayed: boolean;
  order_id: string;
  status: OrderStatus;
  payment_status: string;
}> {
  const res = await fetch('/api/eval/settle-payment', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ order_id: orderId }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Payment settlement failed'),
      res.status,
      data
    );
  }
  return data as {
    ok: boolean;
    replayed: boolean;
    order_id: string;
    status: OrderStatus;
    payment_status: string;
  };
}

export async function transitionOrderStatus(
  token: string,
  orderId: string,
  status: OrderStatus,
  reason?: string
): Promise<OrderRecord> {
  const body: { status: OrderStatus; reason?: string } = { status };
  if (reason && reason.trim().length > 0) {
    body.reason = reason.trim();
  }
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, `Transition to ${status} failed`),
      res.status,
      data
    );
  }
  return normalizeOrder(data);
}

export async function fetchOrderProof(
  token: string,
  orderId: string
): Promise<OrderProofResponse> {
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/proof`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Failed to load forensic proof ledger'),
      res.status,
      data
    );
  }
  return data as OrderProofResponse;
}

export async function askTomatoSupport(
  token: string,
  orderId: string,
  question: string
): Promise<SupportAskResponse> {
  const res = await fetch('/api/support/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ order_id: orderId, question }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Support query failed'),
      res.status,
      data
    );
  }
  return data as SupportAskResponse;
}

export async function fetchRiderOffers(
  riderToken: string,
  riderId: string
): Promise<{ offers: RiderOffer[] }> {
  const res = await fetch(`/api/riders/${encodeURIComponent(riderId)}/offers`, {
    headers: { Authorization: `Bearer ${riderToken}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Failed to fetch rider offers'),
      res.status,
      data
    );
  }
  return (data as { offers: RiderOffer[] }) ?? { offers: [] };
}

export async function acceptRiderOffer(
  riderToken: string,
  riderId: string,
  offerId: string
): Promise<
  | { ok: true; payload: unknown }
  | { ok: false; expired: OfferExpiredError }
> {
  const res = await fetch(
    `/api/riders/${encodeURIComponent(riderId)}/offers/${encodeURIComponent(offerId)}/accept`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${riderToken}` },
    }
  );
  const data = await parseJsonSafe(res);
  if (res.status === 409) {
    const rec = (data && typeof data === 'object' ? data : {}) as Record<
      string,
      unknown
    >;
    const nestedErr = (
      rec.error && typeof rec.error === 'object' ? rec.error : {}
    ) as Record<string, unknown>;
    const details = (
      nestedErr.details && typeof nestedErr.details === 'object'
        ? nestedErr.details
        : {}
    ) as Record<string, unknown>;
    const rawEpoch = details.current_epoch ?? rec.current_epoch;
    return {
      ok: false,
      expired: {
        code: 'OFFER_EXPIRED',
        current_epoch: typeof rawEpoch === 'number' ? rawEpoch : 0,
        message: extractErrorMessage(data, 'Offer expired'),
      },
    };
  }
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, 'Offer acceptance failed'),
      res.status,
      data
    );
  }
  return { ok: true, payload: data };
}

export async function sendRiderLocation(
  riderToken: string,
  riderId: string,
  coords: LatLng
): Promise<RiderLocationResponse> {
  const res = await fetch(
    `/api/riders/${encodeURIComponent(riderId)}/location`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${riderToken}`,
      },
      body: JSON.stringify({ lat: coords.lat, lng: coords.lng }),
    }
  );
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError('Rider location telemetry failed', res.status, data);
  }
  return data as RiderLocationResponse;
}
