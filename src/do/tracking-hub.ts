import { DurableObject } from 'cloudflare:workers';
import type { Env, TrackingEvent } from '../types.ts';

interface Subscriber {
  writer: WritableStreamDefaultWriter<Uint8Array>;
  keepalive: ReturnType<typeof setInterval>;
  idleTimer: ReturnType<typeof setTimeout>;
}

const MAX_RING_BUFFER = 50;
const KEEPALIVE_MS = 20_000;
const IDLE_CLOSE_MS = 10 * 60_000; // 10 min cap to protect Workers Free 13k GB-s/day DO duration.
const encoder = new TextEncoder();

function formatSseFrame(seq: number, event: TrackingEvent): Uint8Array {
  const payload = JSON.stringify({ ...event, seq });
  return encoder.encode(`id: ${seq}\nevent: ${event.type}\ndata: ${payload}\n\n`);
}

/**
 * Multiplexed SSE tracking hub (1-4 shards across all orders).
 * Stores a bounded in-memory ring buffer per order (zero DO SQLite writes on 5s pings)
 * and honors Last-Event-ID for zero-gap reconnect replay.
 */
export class TrackingHubDO extends DurableObject<Env> {
  private readonly subscribers = new Map<string, Set<Subscriber>>();
  private readonly buffers = new Map<string, Array<{ seq: number; event: TrackingEvent }>>();
  private readonly seqCounters = new Map<string, number>();

  private closeSubscriber(orderId: string, sub: Subscriber): void {
    clearInterval(sub.keepalive);
    clearTimeout(sub.idleTimer);
    const set = this.subscribers.get(orderId);
    if (set) {
      set.delete(sub);
      if (set.size === 0) this.subscribers.delete(orderId);
    }
    sub.writer.close().catch(() => {});
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/publish') {
      const event = (await request.json()) as TrackingEvent;
      const orderId = event.order_id;
      const nextSeq = (this.seqCounters.get(orderId) ?? 0) + 1;
      this.seqCounters.set(orderId, nextSeq);

      const buf = this.buffers.get(orderId) ?? [];
      buf.push({ seq: nextSeq, event });
      if (buf.length > MAX_RING_BUFFER) buf.shift();
      this.buffers.set(orderId, buf);

      const frame = formatSseFrame(nextSeq, event);
      const subs = this.subscribers.get(orderId);
      const isTerminal = event.status === 'DELIVERED' || event.status === 'CANCELLED';

      if (subs) {
        for (const sub of Array.from(subs)) {
          try {
            await sub.writer.write(frame);
            if (isTerminal) {
              this.closeSubscriber(orderId, sub);
            }
          } catch {
            this.closeSubscriber(orderId, sub);
          }
        }
      }
      return Response.json({ ok: true, seq: nextSeq });
    }

    if (request.method === 'GET' && url.pathname === '/subscribe') {
      const orderId = url.searchParams.get('order_id') ?? '';
      const lastEventIdRaw =
        request.headers.get('Last-Event-ID') ?? url.searchParams.get('lastEventId') ?? '0';
      const lastSeq = Number.isFinite(Number(lastEventIdRaw)) ? Number(lastEventIdRaw) : 0;
      const snapshotRaw = url.searchParams.get('snapshot');

      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();

      const sub: Subscriber = {
        writer,
        keepalive: setInterval(() => {
          writer.write(encoder.encode(': keepalive\n\n')).catch(() => {
            this.closeSubscriber(orderId, sub);
          });
        }, KEEPALIVE_MS),
        idleTimer: setTimeout(() => {
          this.closeSubscriber(orderId, sub);
        }, IDLE_CLOSE_MS),
      };

      const set = this.subscribers.get(orderId) ?? new Set<Subscriber>();
      set.add(sub);
      this.subscribers.set(orderId, set);

      // Replay missed events or emit initial snapshot immediately.
      const replay = (this.buffers.get(orderId) ?? []).filter((entry) => entry.seq > lastSeq);
      this.ctx.waitUntil(
        (async () => {
          try {
            if (replay.length > 0) {
              for (const entry of replay) {
                await writer.write(formatSseFrame(entry.seq, entry.event));
              }
              const lastEvent = replay[replay.length - 1]!.event;
              if (lastEvent.status === 'DELIVERED' || lastEvent.status === 'CANCELLED') {
                this.closeSubscriber(orderId, sub);
              }
            } else if (snapshotRaw) {
              const snap = JSON.parse(snapshotRaw) as TrackingEvent;
              const seq = this.seqCounters.get(orderId) ?? 0;
              await writer.write(formatSseFrame(seq, snap));
              if (snap.status === 'DELIVERED' || snap.status === 'CANCELLED') {
                this.closeSubscriber(orderId, sub);
              }
            }
          } catch {
            this.closeSubscriber(orderId, sub);
          }
        })(),
      );

      request.signal.addEventListener('abort', () => this.closeSubscriber(orderId, sub));

      return new Response(readable, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown TrackingHub route' } }, { status: 404 });
  }
}
