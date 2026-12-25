const WORKER_ORIGIN = 'https://tomato-live.lookingforit.workers.dev';

export const onRequest = async (context: { request: Request }): Promise<Response> => {
  const incomingUrl = new URL(context.request.url);
  const targetUrl = new URL(incomingUrl.pathname + incomingUrl.search, WORKER_ORIGIN);

  const headers = new Headers(context.request.headers);
  headers.delete('host');

  const init: RequestInit = {
    method: context.request.method,
    headers,
    redirect: 'manual',
  };

  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    init.body = context.request.body;
  }

  return fetch(targetUrl.toString(), init);
};
