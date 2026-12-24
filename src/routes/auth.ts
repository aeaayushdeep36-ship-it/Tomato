import type { Context, MiddlewareHandler } from 'hono';
import { verifyJwt } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import type { AuthActor, Env, OrderRecord } from '../types.ts';

export type AppVariables = {
  requestId: string;
  actor: AuthActor;
};

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export function getDispatchCoordinatorStub(env: Env): DurableObjectStub {
  const id = env.DISPATCH_COORDINATOR.idFromName('city-main');
  return env.DISPATCH_COORDINATOR.get(id);
}

export function requireSecret(value: string | undefined, name: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    console.error(JSON.stringify({ level: 'error', event: 'MISCONFIGURED_SECRET', secret: name }));
    throw new AppError(500, 'MISCONFIGURED_SECRET', 'Server security configuration is incomplete');
  }
  return trimmed;
}

export function requireAuth(options?: { allowQueryToken?: boolean }): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authHeader = c.req.header('Authorization');
    let token: string | undefined;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (options?.allowQueryToken) {
      token = c.req.query('token')?.trim();
    }

    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing Bearer token');
    }

    const secret = requireSecret(c.env.JWT_SECRET, 'JWT_SECRET');
    const actor = await verifyJwt(token, secret);
    if (!actor) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired JWT');
    }

    c.set('actor', actor);
    await next();
  };
}

export function assertOrderReadAccess(order: OrderRecord, actor: AuthActor): void {
  if (actor.role === 'admin') return;
  if (
    (actor.role === 'customer' && order.customer_id === actor.id) ||
    (actor.role === 'restaurant' && order.restaurant_id === actor.id) ||
    (actor.role === 'rider' && order.rider_id === actor.id)
  ) {
    return;
  }
  throw new AppError(403, 'FORBIDDEN', 'You do not have access to this order');
}

export function assertRiderSelfOrAdmin(c: Context<AppEnv>, riderId: string): void {
  const actor = c.get('actor');
  if (actor.role === 'admin') return;
  if (actor.role === 'rider' && actor.id === riderId) return;
  throw new AppError(403, 'FORBIDDEN', 'Rider can only access their own resources');
}
