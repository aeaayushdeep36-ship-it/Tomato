import type { AuthActor, OrderRecord, OrderStatus } from '../types.ts';
import { AppError } from './errors.ts';

const LEGAL_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export function isLegalTransition(from: OrderStatus, to: OrderStatus): boolean {
  return LEGAL_TRANSITIONS[from].includes(to);
}

export function assertTransitionAllowed(
  order: Pick<OrderRecord, 'id' | 'status' | 'payment_status' | 'customer_id' | 'restaurant_id' | 'rider_id'>,
  nextStatus: OrderStatus,
  actor: AuthActor,
): void {
  // 1. Authorization first so unauthorized actors never learn order state/preconditions.
  if (actor.role !== 'admin') {
    if (nextStatus === 'ACCEPTED' || nextStatus === 'READY') {
      if (actor.role !== 'restaurant' || actor.id !== order.restaurant_id) {
        throw new AppError(403, 'FORBIDDEN', 'Only the order restaurant can perform this transition');
      }
    } else if (nextStatus === 'PICKED_UP' || nextStatus === 'DELIVERED') {
      if (actor.role !== 'rider' || actor.id !== order.rider_id) {
        throw new AppError(403, 'FORBIDDEN', 'Only the assigned rider can perform this transition');
      }
    } else if (nextStatus === 'CANCELLED') {
      const isOwner =
        (actor.role === 'customer' && actor.id === order.customer_id) ||
        (actor.role === 'restaurant' && actor.id === order.restaurant_id);
      if (!isOwner) {
        throw new AppError(403, 'FORBIDDEN', 'Only the customer, restaurant, or admin can cancel this order');
      }
    } else {
      throw new AppError(403, 'FORBIDDEN', 'Only an admin can perform this transition');
    }
  }

  // 2. State machine & precondition checks run only for authorized actors (and admin).
  if (!isLegalTransition(order.status, nextStatus)) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot transition order from ${order.status} to ${nextStatus}`,
      { order_id: order.id, current_status: order.status, requested_status: nextStatus },
    );
  }

  // M6: Never allow ACCEPTED unless payment has succeeded.
  if (nextStatus === 'ACCEPTED' && order.payment_status !== 'PAID') {
    throw new AppError(
      409,
      'PAYMENT_REQUIRED',
      'Order cannot be accepted before payment succeeds',
      { order_id: order.id, payment_status: order.payment_status },
    );
  }

  if (nextStatus === 'PICKED_UP' && !order.rider_id) {
    throw new AppError(
      409,
      'RIDER_NOT_ASSIGNED',
      'Order cannot be picked up before a rider is assigned',
      { order_id: order.id },
    );
  }
}
