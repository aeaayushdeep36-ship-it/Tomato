import { create } from 'zustand';
import {
  acceptRiderOffer,
  createOrder,
  fetchRiderOffers,
  provisionEvalActors,
  sendRiderLocation,
  settleOrderPayment,
  transitionOrderStatus,
} from '../api/client';
import {
  DISHES,
  KITCHENS,
  MUMBAI_NEIGHBORHOODS,
  encodeCustomizedItemName,
} from '../data/catalog';
import type {
  BagLineItem,
  CraveMood,
  DietFilter,
  DishItem,
  EvalActorsResponse,
  LatLng,
  OrderLocalMeta,
  OrderRecord,
  OrderStatus,
  OrderTrackEvent,
  PerspectiveRole,
  SortMode,
} from '../types';

export type DispatchPhase =
  | 'idle'
  | 'provisioning'
  | 'creating'
  | 'stamped'
  | 'error';

export interface PendingAddRequest {
  dish: DishItem;
  spiceLevel?: string;
  addOnLabels: string[];
  addOnExtraInr: number;
  kitchenNote?: string;
}

interface TomatoStore {
  selectedNeighborhoodId: string;
  selectedKitchenId: string | 'all';
  selectedMood: CraveMood;
  searchQuery: string;
  dietFilter: DietFilter;
  sortMode: SortMode;

  bag: BagLineItem[];
  bagKitchenId: string | null;
  deliveryNote: string;
  isBagOpen: boolean;
  customizingDish: DishItem | null;
  pendingSwitchRequest: PendingAddRequest | null;

  actors: EvalActorsResponse | null;
  activeOrder: OrderRecord | null;
  orderMetaById: Record<string, OrderLocalMeta>;
  activePerspective: PerspectiveRole;
  dispatchPhase: DispatchPhase;
  dispatchError: string | null;
  liveEtaSec: number | null;
  liveRiderCoords: LatLng | null;
  demoRunning: boolean;
  demoStage: string | null;
  demoError: string | null;
  demoRunToken: number;

  setNeighborhood: (id: string) => void;
  setSelectedKitchen: (id: string | 'all') => void;
  setSelectedMood: (mood: CraveMood) => void;
  setSearchQuery: (q: string) => void;
  setDietFilter: (f: DietFilter) => void;
  setSortMode: (s: SortMode) => void;

  openBag: () => void;
  closeBag: () => void;
  openCustomizeModal: (dish: DishItem) => void;
  closeCustomizeModal: () => void;
  setDeliveryNote: (note: string) => void;
  requestAddToBag: (req: PendingAddRequest) => void;
  confirmKitchenSwitch: () => void;
  cancelKitchenSwitch: () => void;
  incrementLine: (lineId: string) => void;
  decrementLine: (lineId: string) => void;
  removeLine: (lineId: string) => void;
  clearBag: () => void;

  placeOrder: () => Promise<void>;
  settleActiveOrderPayment: () => Promise<void>;
  dismissDispatchError: () => void;
  setPerspective: (role: PerspectiveRole) => void;
  applyTrackEvent: (ev: OrderTrackEvent) => void;
  setAssignedRider: (riderId: string) => void;
  advanceOrderStatus: (
    role: 'kitchen' | 'rider',
    status: OrderStatus,
    reason?: string,
    actorTokenOverride?: string
  ) => Promise<void>;
  updateRiderCoords: (coords: LatLng) => void;
  runLiveDeliveryDemo: () => Promise<void>;
  stopLiveDeliveryDemo: () => void;
  returnToStorefront: () => void;
}

function makeLineId(
  dishId: string,
  encodedName: string,
  kitchenNote?: string
): string {
  return `${dishId}::${encodedName}::${(kitchenNote ?? '').trim()}`;
}

function commitAdd(
  state: TomatoStore,
  req: PendingAddRequest
): Partial<TomatoStore> {
  const encodedName = encodeCustomizedItemName(
    req.dish.name,
    req.spiceLevel,
    req.addOnLabels
  );
  const lineId = makeLineId(req.dish.id, encodedName, req.kitchenNote);
  const unitPriceInr = req.dish.priceInr + req.addOnExtraInr;
  const existing = state.bag.find((item) => item.lineId === lineId);

  if (existing) {
    return {
      bag: state.bag.map((item) =>
        item.lineId === lineId ? { ...item, qty: item.qty + 1 } : item
      ),
      bagKitchenId: req.dish.kitchenId,
    };
  }

  const nextItem: BagLineItem = {
    lineId,
    dishId: req.dish.id,
    kitchenId: req.dish.kitchenId,
    name: req.dish.name,
    encodedName,
    imageUrl: req.dish.imageUrl,
    isVeg: req.dish.isVeg,
    unitPriceInr,
    qty: 1,
    spiceLevel: req.spiceLevel,
    addOnLabels: [...req.addOnLabels].sort((a, b) => a.localeCompare(b)),
    kitchenNote: req.kitchenNote?.trim() || undefined,
  };

  return {
    bag: [...state.bag, nextItem],
    bagKitchenId: req.dish.kitchenId,
  };
}

export const useOrderStore = create<TomatoStore>((set, get) => ({
  selectedNeighborhoodId: MUMBAI_NEIGHBORHOODS[0].id,
  selectedKitchenId: 'all',
  selectedMood: 'all',
  searchQuery: '',
  dietFilter: 'all',
  sortMode: 'recommended',

  bag: [],
  bagKitchenId: null,
  deliveryNote: '',
  isBagOpen: false,
  customizingDish: null,
  pendingSwitchRequest: null,

  actors: null,
  activeOrder: null,
  orderMetaById: {},
  activePerspective: 'customer',
  dispatchPhase: 'idle',
  dispatchError: null,
  liveEtaSec: null,
  liveRiderCoords: null,
  demoRunning: false,
  demoStage: null,
  demoError: null,
  demoRunToken: 0,

  setNeighborhood: (id) => set({ selectedNeighborhoodId: id }),
  setSelectedKitchen: (id) => set({ selectedKitchenId: id }),
  setSelectedMood: (mood) => set({ selectedMood: mood }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setDietFilter: (f) => set({ dietFilter: f }),
  setSortMode: (s) => set({ sortMode: s }),

  openBag: () => set({ isBagOpen: true }),
  closeBag: () => set({ isBagOpen: false }),
  openCustomizeModal: (dish) => set({ customizingDish: dish }),
  closeCustomizeModal: () => set({ customizingDish: null }),
  setDeliveryNote: (note) => set({ deliveryNote: note }),

  requestAddToBag: (req) => {
    const state = get();
    if (
      state.bag.length > 0 &&
      state.bagKitchenId &&
      state.bagKitchenId !== req.dish.kitchenId
    ) {
      set({ pendingSwitchRequest: req, customizingDish: null });
      return;
    }
    set({ ...commitAdd(state, req), customizingDish: null });
  },

  confirmKitchenSwitch: () => {
    const state = get();
    const req = state.pendingSwitchRequest;
    if (!req) return;
    const clearedState: TomatoStore = {
      ...state,
      bag: [],
      bagKitchenId: null,
    };
    set({
      ...commitAdd(clearedState, req),
      pendingSwitchRequest: null,
    });
  },

  cancelKitchenSwitch: () => set({ pendingSwitchRequest: null }),

  incrementLine: (lineId) =>
    set((state) => ({
      bag: state.bag.map((item) =>
        item.lineId === lineId ? { ...item, qty: item.qty + 1 } : item
      ),
    })),

  decrementLine: (lineId) =>
    set((state) => {
      const next = state.bag
        .map((item) =>
          item.lineId === lineId ? { ...item, qty: item.qty - 1 } : item
        )
        .filter((item) => item.qty > 0);
      return {
        bag: next,
        bagKitchenId: next.length > 0 ? state.bagKitchenId : null,
      };
    }),

  removeLine: (lineId) =>
    set((state) => {
      const next = state.bag.filter((item) => item.lineId !== lineId);
      return {
        bag: next,
        bagKitchenId: next.length > 0 ? state.bagKitchenId : null,
      };
    }),

  clearBag: () => set({ bag: [], bagKitchenId: null }),

  placeOrder: async () => {
    const state = get();
    if (state.bag.length === 0 || !state.bagKitchenId) return;

    const kitchen =
      KITCHENS.find((k) => k.id === state.bagKitchenId) ?? KITCHENS[0];
    const neighborhood =
      MUMBAI_NEIGHBORHOODS.find((n) => n.id === state.selectedNeighborhoodId) ??
      MUMBAI_NEIGHBORHOODS[0];

    set({
      isBagOpen: false,
      dispatchPhase: 'provisioning',
      dispatchError: null,
    });

    try {
      const actors = await provisionEvalActors(kitchen.coords);
      const customer = actors.customers[0];
      const restaurant = actors.restaurants[0];
      if (!customer || !restaurant) {
        throw new Error('Dispatch actors response missing customer or restaurant');
      }

      set({ actors, dispatchPhase: 'creating' });

      const wireItems = state.bag.map((line) => ({
        name: line.encodedName,
        qty: line.qty,
        price: line.unitPriceInr,
      }));
      const total = wireItems.reduce(
        (sum, item) => sum + item.price * item.qty,
        0
      );
      const maxPrepMin = state.bag.reduce((max, line) => {
        const dish = DISHES.find((d) => d.id === line.dishId);
        return Math.max(max, dish?.prepMinutes ?? kitchen.basePrepMin);
      }, kitchen.basePrepMin);

      const idempotencyKey =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? `tl-${crypto.randomUUID()}`
          : `tl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const { order, idempotencyReplayed } = await createOrder(
        customer.token,
        idempotencyKey,
        {
          restaurant_id: restaurant.id,
          items: wireItems,
          total,
          pickup_lat: kitchen.coords.lat,
          pickup_lng: kitchen.coords.lng,
          dropoff_lat: neighborhood.coords.lat,
          dropoff_lng: neighborhood.coords.lng,
          estimated_prep_sec: maxPrepMin * 60,
        }
      );

      let settledStatus = order.status;
      let settledPaymentStatus = order.payment_status ?? 'PENDING';
      try {
        const settled = await settleOrderPayment(customer.token, order.id);
        settledStatus = settled.status;
        settledPaymentStatus = settled.payment_status;
      } catch {
        // Non-fatal if eval settlement is disabled; Kitchen offers manual settle retry.
      }

      const settledOrder: OrderRecord = {
        ...order,
        status: settledStatus,
        payment_status: settledPaymentStatus,
      };

      const itemImagesByName: Record<string, string> = {};
      const kitchenNotes: string[] = [];
      for (const line of state.bag) {
        itemImagesByName[line.encodedName] = line.imageUrl;
        if (line.kitchenNote) {
          kitchenNotes.push(`${line.name}: ${line.kitchenNote}`);
        }
      }

      const meta: OrderLocalMeta = {
        kitchenId: kitchen.id,
        kitchenName: kitchen.name,
        kitchenNeighborhood: kitchen.neighborhood,
        deliveryAddressLabel: neighborhood.deliveryLandmark,
        deliveryNote: state.deliveryNote.trim(),
        kitchenNotes,
        itemImagesByName,
        createdAtMs: Date.now(),
        idempotencyKey,
        idempotencyReplayed,
      };

      set((prev) => ({
        activeOrder: settledOrder,
        orderMetaById: { ...prev.orderMetaById, [settledOrder.id]: meta },
        activePerspective: 'customer',
        liveEtaSec: settledOrder.estimated_prep_sec ?? maxPrepMin * 60,
        liveRiderCoords: kitchen.coords,
        bag: [],
        bagKitchenId: null,
        deliveryNote: '',
        dispatchPhase: 'stamped',
      }));

      window.setTimeout(() => {
        if (get().dispatchPhase === 'stamped') {
          set({ dispatchPhase: 'idle' });
        }
      }, 650);
    } catch (err) {
      set({
        dispatchPhase: 'error',
        dispatchError:
          err instanceof Error
            ? err.message
            : 'Unable to dispatch order to kitchen',
      });
    }
  },

  settleActiveOrderPayment: async () => {
    const state = get();
    if (!state.activeOrder || !state.actors) return;
    const token =
      state.actors.customers[0]?.token ?? state.actors.restaurants[0]?.token;
    if (!token) return;
    const res = await settleOrderPayment(token, state.activeOrder.id);
    set((prev) => ({
      activeOrder: prev.activeOrder
        ? {
            ...prev.activeOrder,
            status: res.status,
            payment_status: res.payment_status,
          }
        : null,
    }));
  },

  dismissDispatchError: () =>
    set({ dispatchPhase: 'idle', dispatchError: null }),

  setPerspective: (role) => set({ activePerspective: role }),

  applyTrackEvent: (ev) =>
    set((state) => {
      if (!state.activeOrder || state.activeOrder.id !== ev.order_id) {
        return {};
      }
      const nextLat = typeof ev.lat === 'number' ? ev.lat : ev.rider_lat;
      const nextLng = typeof ev.lng === 'number' ? ev.lng : ev.rider_lng;
      return {
        activeOrder: {
          ...state.activeOrder,
          status: ev.status,
          rider_id: ev.rider_id ?? state.activeOrder.rider_id,
          reason: ev.reason ?? state.activeOrder.reason,
          dispatch_epoch: ev.dispatch_epoch ?? state.activeOrder.dispatch_epoch,
          updated_at:
            ev.timestamp ?? ev.updated_at ?? state.activeOrder.updated_at,
        },
        liveEtaSec:
          typeof ev.eta_sec === 'number' ? ev.eta_sec : state.liveEtaSec,
        liveRiderCoords:
          typeof nextLat === 'number' && typeof nextLng === 'number'
            ? { lat: nextLat, lng: nextLng }
            : state.liveRiderCoords,
      };
    }),

  setAssignedRider: (riderId) =>
    set((prev) => ({
      activeOrder: prev.activeOrder
        ? { ...prev.activeOrder, rider_id: riderId }
        : null,
    })),

  advanceOrderStatus: async (role, status, reason, actorTokenOverride) => {
    const state = get();
    if (!state.activeOrder || !state.actors) return;
    const assignedRider = state.activeOrder.rider_id
      ? state.actors.riders.find((r) => r.id === state.activeOrder?.rider_id)
      : undefined;
    const token =
      actorTokenOverride ??
      (role === 'kitchen'
        ? state.actors.restaurants[0]?.token
        : assignedRider?.token ?? state.actors.riders[0]?.token);
    if (!token) return;

    const updated = await transitionOrderStatus(
      token,
      state.activeOrder.id,
      status,
      reason
    );
    set((prev) => ({
      activeOrder: prev.activeOrder
        ? { ...prev.activeOrder, ...updated, status: updated.status ?? status }
        : updated,
    }));
  },

  updateRiderCoords: (coords) => set({ liveRiderCoords: coords }),

  stopLiveDeliveryDemo: () =>
    set((prev) => ({
      demoRunning: false,
      demoStage: null,
      demoRunToken: prev.demoRunToken + 1,
    })),

  runLiveDeliveryDemo: async () => {
    const initial = get();
    if (!initial.activeOrder || !initial.actors || initial.demoRunning) return;
    if (initial.activeOrder.status === 'DELIVERED' || initial.activeOrder.status === 'CANCELLED') {
      return;
    }

    const runToken = initial.demoRunToken + 1;
    const orderId = initial.activeOrder.id;
    const isStillActive = () => {
      const cur = get();
      return (
        cur.demoRunToken === runToken &&
        cur.activeOrder?.id === orderId &&
        cur.activeOrder.status !== 'CANCELLED' &&
        cur.activeOrder.status !== 'DELIVERED'
      );
    };
    const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

    set({
      demoRunning: true,
      demoRunToken: runToken,
      demoError: null,
      demoStage: 'Starting live end-to-end delivery...',
    });

    try {
      // 1. Ensure HMAC payment is settled
      let curOrder = get().activeOrder;
      if (!curOrder || !isStillActive()) return;
      if (curOrder.status === 'PLACED' || curOrder.payment_status !== 'PAID') {
        set({ demoStage: 'Settling payment via HMAC webhook...' });
        await get().settleActiveOrderPayment();
        await sleep(350);
      }

      // 2. Kitchen marks READY -> enqueues to Cloudflare Queue
      curOrder = get().activeOrder;
      if (!curOrder || !isStillActive()) return;
      if (curOrder.status === 'ACCEPTED') {
        set({ demoStage: 'Kitchen marking order READY & enqueuing dispatch...' });
        await get().advanceOrderStatus('kitchen', 'READY');
        await sleep(500);
      }

      // 3. Wait for DispatchCoordinatorDO to assign a live offer & accept with that rider's JWT
      curOrder = get().activeOrder;
      const actors = get().actors;
      if (!curOrder || !actors || !isStillActive()) return;
      let assignedRider = curOrder.rider_id
        ? actors.riders.find((r) => r.id === curOrder?.rider_id)
        : undefined;

      if (!assignedRider && curOrder.status === 'READY') {
        set({ demoStage: 'Waiting for live rider dispatch offer...' });
        const deadline = Date.now() + 18_000;
        while (Date.now() < deadline && isStillActive() && !assignedRider) {
          for (const candidate of actors.riders) {
            try {
              const res = await fetchRiderOffers(candidate.token, candidate.id);
              const match = (res.offers ?? []).find((o) => o.order_id === orderId);
              if (match) {
                set({ demoStage: `Rider ${candidate.id.slice(0, 12)} accepting live offer...` });
                const accepted = await acceptRiderOffer(candidate.token, candidate.id, match.offer_id);
                if (accepted.ok) {
                  get().setAssignedRider(candidate.id);
                  assignedRider = candidate;
                  break;
                }
              }
            } catch {
              // keep polling
            }
          }
          if (!assignedRider) await sleep(600);
        }
      }

      if (!assignedRider || !isStillActive()) {
        if (isStillActive()) {
          set({ demoRunning: false, demoStage: null, demoError: 'No rider accepted offer within 18s.' });
        }
        return;
      }

      // 4. Rider picks up order
      curOrder = get().activeOrder;
      if (!curOrder || !isStillActive()) return;
      if (curOrder.status === 'READY') {
        set({ demoStage: `Rider ${assignedRider.id.slice(0, 12)} confirming PICK_UP at kitchen...` });
        await get().advanceOrderStatus('rider', 'PICKED_UP', undefined, assignedRider.token);
        await sleep(600);
      }

      // 5. Stream live GPS pings toward drop-off (real Redis + EWMA + SSE updates)
      curOrder = get().activeOrder;
      if (!curOrder || !isStillActive()) return;
      let anchor: LatLng =
        typeof assignedRider.lat === 'number' && typeof assignedRider.lng === 'number'
          ? { lat: assignedRider.lat, lng: assignedRider.lng }
          : { lat: curOrder.pickup_lat, lng: curOrder.pickup_lng };
      get().updateRiderCoords(anchor);

      const totalPings = 8;
      const stepDeg = 0.00027; // ~30m per 1.05s = ~28.5 m/s (< 33.33 m/s velocity guard)
      for (let i = 1; i <= totalPings; i++) {
        if (!isStillActive()) return;
        await sleep(1050);
        if (!isStillActive()) return;
        const dLat = curOrder.dropoff_lat - anchor.lat;
        const dLng = curOrder.dropoff_lng - anchor.lng;
        const dist = Math.hypot(dLat, dLng);
        const nextLat =
          dist > stepDeg
            ? Number((anchor.lat + (dLat / dist) * stepDeg).toFixed(6))
            : curOrder.dropoff_lat;
        const nextLng =
          dist > stepDeg
            ? Number((anchor.lng + (dLng / dist) * stepDeg).toFixed(6))
            : curOrder.dropoff_lng;
        set({ demoStage: `Rider en route · live GPS update ${i}/${totalPings}...` });
        const pingRes = await sendRiderLocation(assignedRider.token, assignedRider.id, {
          lat: nextLat,
          lng: nextLng,
        });
        if (typeof pingRes.lat === 'number' && typeof pingRes.lng === 'number') {
          anchor = { lat: pingRes.lat, lng: pingRes.lng };
          if (!pingRes.spike_rejected) {
            get().updateRiderCoords(anchor);
          }
        }
      }

      // 6. Rider confirms DELIVERED
      if (!isStillActive()) return;
      set({ demoStage: 'Arrived at drop-off · confirming DELIVERED...' });
      await get().advanceOrderStatus('rider', 'DELIVERED', undefined, assignedRider.token);
      if (get().demoRunToken === runToken && get().activeOrder?.id === orderId) {
        set({
          liveRiderCoords: { lat: curOrder.dropoff_lat, lng: curOrder.dropoff_lng },
          liveEtaSec: 0,
          demoRunning: false,
          demoStage: 'Order delivered! Full live end-to-end delivery complete.',
        });
      }
    } catch (err) {
      if (get().demoRunToken === runToken) {
        set({
          demoRunning: false,
          demoStage: null,
          demoError: err instanceof Error ? err.message : 'Live delivery demo interrupted',
        });
      }
    }
  },

  returnToStorefront: () =>
    set((prev) => ({
      activeOrder: null,
      activePerspective: 'customer',
      dispatchPhase: 'idle',
      dispatchError: null,
      liveEtaSec: null,
      liveRiderCoords: null,
      demoRunning: false,
      demoStage: null,
      demoError: null,
      demoRunToken: prev.demoRunToken + 1,
    })),
}));
