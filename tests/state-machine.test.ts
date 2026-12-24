import { describe, expect, it } from 'vitest';
import { assertTransitionAllowed, isLegalTransition } from '../src/lib/state-machine.ts';

describe('Order State Machine & Role Guards', () => {
  const baseOrder = {
    id: 'ord_1',
    status: 'PLACED' as const,
    payment_status: 'PENDING' as const,
    customer_id: 'cust_1',
    restaurant_id: 'rest_1',
    rider_id: null as string | null,
  };

  it('allows only legal transitions and blocks backward/skip jumps', () => {
    expect(isLegalTransition('PLACED', 'ACCEPTED')).toBe(true);
    expect(isLegalTransition('PLACED', 'READY')).toBe(false);
    expect(isLegalTransition('ACCEPTED', 'READY')).toBe(true);
    expect(isLegalTransition('READY', 'PICKED_UP')).toBe(true);
    expect(isLegalTransition('PICKED_UP', 'DELIVERED')).toBe(true);
    expect(isLegalTransition('PICKED_UP', 'CANCELLED')).toBe(false);
    expect(isLegalTransition('DELIVERED', 'CANCELLED')).toBe(false);
  });

  it('rejects ACCEPTED before payment succeeds (M6)', () => {
    expect(() =>
      assertTransitionAllowed(baseOrder, 'ACCEPTED', { id: 'rest_1', role: 'restaurant' }),
    ).toThrow(/payment/i);

    expect(() =>
      assertTransitionAllowed(
        { ...baseOrder, payment_status: 'PAID' },
        'ACCEPTED',
        { id: 'rest_1', role: 'restaurant' },
      ),
    ).not.toThrow();
  });

  it('enforces actor ownership on status transitions', () => {
    expect(() =>
      assertTransitionAllowed(
        { ...baseOrder, status: 'ACCEPTED', payment_status: 'PAID' },
        'READY',
        { id: 'rest_other', role: 'restaurant' },
      ),
    ).toThrow(/restaurant/i);

    expect(() =>
      assertTransitionAllowed(
        { ...baseOrder, status: 'READY', payment_status: 'PAID', rider_id: 'rider_1' },
        'PICKED_UP',
        { id: 'rider_2', role: 'rider' },
      ),
    ).toThrow(/assigned rider/i);

    // RBAC-05: unauthorized restaurant on PLACED -> READY must get 403 FORBIDDEN, not 409 state leak
    try {
      assertTransitionAllowed(
        { ...baseOrder, status: 'PLACED', payment_status: 'PENDING' },
        'READY',
        { id: 'rest_other', role: 'restaurant' },
      );
      expect.unreachable('expected 403');
    } catch (err) {
      expect((err as { status?: number; code?: string }).status).toBe(403);
      expect((err as { code?: string }).code).toBe('FORBIDDEN');
    }
  });
});
