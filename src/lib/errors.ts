import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class AppError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function getRequestId(c: Context): string {
  const existing = c.get('requestId') as string | undefined;
  return existing ?? crypto.randomUUID();
}

export function errorResponse(c: Context, err: unknown): Response {
  const requestId = getRequestId(c);
  if (err instanceof AppError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          request_id: requestId,
        },
      },
      err.status,
    );
  }
  console.error(
    JSON.stringify({
      level: 'error',
      request_id: requestId,
      message: err instanceof Error ? err.message : String(err),
    }),
  );
  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        request_id: requestId,
      },
    },
    500,
  );
}
