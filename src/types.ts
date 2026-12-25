export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED';

export type DelayReason =
  | 'ON_TIME'
  | 'PAYMENT_PENDING'
  | 'RESTAURANT_ACCEPT_DELAY'
  | 'KITCHEN_PREP_OVERRUN'
  | 'DISPATCH_SUPPLY_WAIT'
  | 'RIDER_EN_ROUTE_DELAY'
  | 'RIDER_STALL_OR_WRONG_DIRECTION'
  | 'RIDER_OFFLINE_MID_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface AuthActor {
  id: string;
  role: Role;
}

export interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

export interface OrderRecord {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  payment_status: PaymentStatus;
  items: OrderItem[];
  total: number;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  estimated_prep_sec: number;
  status_version: number;
  dispatch_epoch: number;
  offer_cascade_count: number;
  placed_at: string;
  paid_at: string | null;
  accepted_at: string | null;
  ready_at: string | null;
  assigned_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  updated_at: string;
}

export interface DispatchQueueMessage {
  order_id: string;
  restaurant_id: string;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  enqueued_at_ms: number;
}

export interface TrackingEvent {
  seq?: number;
  type:
    | 'SNAPSHOT'
    | 'STATUS_CHANGED'
    | 'OFFER_SENT'
    | 'RIDER_ASSIGNED'
    | 'RIDER_LOCATION'
    | 'ETA_UPDATED'
    | 'ORDER_CANCELLED';
  order_id: string;
  status: OrderStatus;
  rider_id?: string | null;
  lat?: number;
  lng?: number;
  eta_sec?: number | null;
  eta_breakdown?: {
    remaining_prep_sec: number;
    rider_to_restaurant_sec: number;
    pickup_buffer_sec: number;
    restaurant_to_customer_sec: number;
  };
  dispatch_epoch?: number;
  timestamp: string;
}

export interface Env {
  ASSETS?: Fetcher;
  DISPATCH_COORDINATOR: DurableObjectNamespace;
  TRACKING_HUB: DurableObjectNamespace;
  DISPATCH_QUEUE: Queue<DispatchQueueMessage>;
  DATABASE_URL: string;
  UPSTASH_REDIS_REST_URL: string;
  UPSTASH_REDIS_REST_TOKEN: string;
  GROQ_API_KEY: string;
  JWT_SECRET: string;
  PAYMENT_WEBHOOK_SECRET: string;
  ENABLE_EVAL_ENDPOINTS?: string;
  TRACKING_SHARD_COUNT?: string;
  GROQ_PRIMARY_MODEL?: string;
  GROQ_FALLBACK_MODEL?: string;
  GROQ_TERTIARY_MODEL?: string;
}
