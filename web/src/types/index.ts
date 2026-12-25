/** Canonical 5-state active backend FSM + terminal cancellation. */
export type ActiveOrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED';

export type OrderStatus = ActiveOrderStatus | 'CANCELLED';

export type PerspectiveRole = 'customer' | 'kitchen' | 'rider';

export type DietFilter = 'all' | 'veg' | 'non-veg';
export type SortMode = 'recommended' | 'price-asc' | 'prep-asc' | 'rating-desc';
export type CraveMood = 'all' | 'comfort' | 'spicy' | 'crispy' | 'brew';

export const ORDER_FSM_STEPS: readonly {
  index: '01/05' | '02/05' | '03/05' | '04/05' | '05/05';
  status: ActiveOrderStatus;
  label: string;
}[] = [
  { index: '01/05', status: 'PLACED', label: 'PLACED' },
  { index: '02/05', status: 'ACCEPTED', label: 'ACCEPTED' },
  { index: '03/05', status: 'READY', label: 'READY' },
  { index: '04/05', status: 'PICKED_UP', label: 'PICKED_UP' },
  { index: '05/05', status: 'DELIVERED', label: 'DELIVERED' },
] as const;

export const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Neighborhood {
  id: string;
  label: string;
  area: string;
  coords: LatLng;
  deliveryLandmark: string;
}

export interface AddOnOption {
  id: string;
  label: string;
  priceInr: number;
}

export interface DishItem {
  id: string;
  kitchenId: string;
  name: string;
  subtitle: string;
  category: string;
  moods: CraveMood[];
  isVeg: boolean;
  priceInr: number;
  prepMinutes: number;
  rating: number;
  badge?: string;
  imageUrl: string;
  spiceLevels: string[];
  addOns: AddOnOption[];
}

export interface Kitchen {
  id: string;
  name: string;
  tagline: string;
  neighborhood: string;
  cuisine: string;
  rating: number;
  basePrepMin: number;
  coords: LatLng;
  accentTag: string;
}

export interface BagLineItem {
  lineId: string;
  dishId: string;
  kitchenId: string;
  name: string;
  encodedName: string;
  imageUrl: string;
  isVeg: boolean;
  unitPriceInr: number;
  qty: number;
  spiceLevel?: string;
  addOnLabels: string[];
  kitchenNote?: string;
}

export interface EvalActorToken {
  id: string;
  token: string;
  capacity?: number;
  lat?: number;
  lng?: number;
}

export interface EvalActorsResponse {
  riders: EvalActorToken[];
  restaurants: EvalActorToken[];
  customers: EvalActorToken[];
}

export interface OrderWireItem {
  name: string;
  qty: number;
  price: number;
}

export interface CreateOrderPayload {
  restaurant_id: string;
  items: OrderWireItem[];
  total: number;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  estimated_prep_sec: number;
}

export interface OrderRecord {
  id: string;
  restaurant_id: string;
  customer_id?: string;
  rider_id?: string | null;
  status: OrderStatus;
  payment_status?: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | string;
  reason?: string | null;
  items: OrderWireItem[];
  total: number;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  estimated_prep_sec?: number;
  dispatch_epoch?: number;
  created_at?: string;
  updated_at?: string;
}

export interface OrderTrackEvent {
  type?: string;
  order_id: string;
  status: OrderStatus;
  reason?: string | null;
  rider_id?: string | null;
  eta_sec?: number | null;
  dispatch_epoch?: number;
  lat?: number | null;
  lng?: number | null;
  rider_lat?: number | null;
  rider_lng?: number | null;
  timestamp?: string;
  updated_at?: string;
}

export interface DispatchLedgerEntry {
  event_id?: string;
  dispatch_epoch?: number;
  event_type?: string;
  prev_status?: string | null;
  new_status?: string | null;
  status?: string;
  actor_id?: string;
  rider_id?: string | null;
  offer_id?: string | null;
  timestamp?: string;
  created_at?: string;
  note?: string | null;
  detail?: string | null;
}

export interface ForensicAttribution {
  order_id: string;
  status: OrderStatus;
  payment_status: string;
  rider_id: string | null;
  delay_reason: string;
  is_delayed: boolean;
  eta_sec: number | null;
  eta_breakdown?: {
    remaining_prep_sec?: number;
    rider_to_restaurant_sec?: number;
    pickup_buffer_sec?: number;
    restaurant_to_customer_sec?: number;
  };
  latency_budget_sec?: {
    payment_lag_sec?: number | null;
    kitchen_prep_sec?: number | null;
    kitchen_prep_overrun_sec?: number | null;
    dispatch_wait_sec?: number | null;
    offer_cascade_count?: number;
  };
  rider_telemetry?: {
    online?: boolean;
    speed_mps?: number | null;
    distance_to_target_m?: number | null;
    wrong_direction_or_stalled?: boolean;
  };
  facts_summary: string;
}

export interface OrderProofResponse {
  order_id: string;
  status: OrderStatus;
  reason?: string | null;
  dispatch_epoch: number;
  forensic_attribution: ForensicAttribution | string;
  dispatch_ledger: DispatchLedgerEntry[];
}

export interface SupportAskResponse {
  answer: string;
  delay_reason: string | null;
  grounded_status: OrderStatus;
  eta_sec: number | null;
  tool_calls_executed: string[];
  model_used: string;
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
  dispatch_epoch?: number;
  status?: OrderStatus;
  expires_at?: string;
}

export interface OfferExpiredError {
  code: 'OFFER_EXPIRED';
  current_epoch: number;
  message?: string;
}

export interface RiderLocationResponse {
  ok: boolean;
  rider_id: string;
  lat: number;
  lng: number;
  speed_mps: number;
  spike_rejected: boolean;
  recorded_at_ms: number;
}

export interface OrderLocalMeta {
  kitchenId: string;
  kitchenName: string;
  kitchenNeighborhood: string;
  deliveryAddressLabel: string;
  deliveryNote: string;
  kitchenNotes: string[];
  itemImagesByName: Record<string, string>;
  createdAtMs: number;
  idempotencyKey: string;
  idempotencyReplayed: boolean;
}
