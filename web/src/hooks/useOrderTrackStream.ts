import { useCallback, useEffect, useRef, useState } from 'react';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import type { OrderTrackEvent } from '../types';

export type StreamConnectionState = 'CONNECTING' | 'LIVE' | 'STALE' | 'CLOSED';

const KEEPALIVE_WATCHDOG_MS = 25_000;

export function useOrderTrackStream(
  orderId: string | null,
  token: string | null,
  onEvent?: (ev: OrderTrackEvent) => void
) {
  const [event, setEvent] = useState<OrderTrackEvent | null>(null);
  const [connectionState, setConnectionState] =
    useState<StreamConnectionState>('CLOSED');
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [lastKeepaliveAt, setLastKeepaliveAt] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const lastEventIdRef = useRef<string | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const [triggerNonce, setTriggerNonce] = useState(0);
  const manualReconnect = useCallback(() => {
    setReconnectAttempt(0);
    setTriggerNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!orderId || !token) {
      setConnectionState('CLOSED');
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;
    let watchdogTimer: number | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        window.clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const armWatchdog = (controller: AbortController) => {
      clearWatchdog();
      watchdogTimer = window.setTimeout(() => {
        if (!cancelled) {
          setConnectionState('STALE');
          controller.abort();
        }
      }, KEEPALIVE_WATCHDOG_MS);
    };

    const connect = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      activeController = controller;
      setConnectionState(attempt === 0 ? 'CONNECTING' : 'STALE');

      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${token}`,
      };
      if (lastEventIdRef.current) {
        headers['Last-Event-ID'] = lastEventIdRef.current;
      }

      try {
        const res = await fetch(
          `/api/orders/${encodeURIComponent(orderId)}/track`,
          {
            method: 'GET',
            headers,
            signal: controller.signal,
          }
        );

        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }

        attempt = 0;
        setReconnectAttempt(0);
        setConnectionState('LIVE');
        armWatchdog(controller);

        const eventStream = res.body
          .pipeThrough(new TextDecoderStream())
          .pipeThrough(
            new EventSourceParserStream({
              onComment: (comment) => {
                if (/keepalive/i.test(comment) || comment.trim().length >= 0) {
                  setLastKeepaliveAt(Date.now());
                  armWatchdog(controller);
                }
              },
            })
          );

        const reader = eventStream.getReader();
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          armWatchdog(controller);

          if (value.id) {
            lastEventIdRef.current = value.id;
            setLastEventId(value.id);
          }

          if (value.data) {
            try {
              const parsed = JSON.parse(value.data) as OrderTrackEvent;
              setEvent(parsed);
              onEventRef.current?.(parsed);
            } catch {
              // Ignore non-JSON frames safely
            }
          }
        }
      } catch (err) {
        if (cancelled) return;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        if (!isAbort) {
          setConnectionState('STALE');
        }
      } finally {
        clearWatchdog();
      }

      if (!cancelled) {
        attempt += 1;
        setReconnectAttempt(attempt);
        const backoff = Math.min(10_000, 500 * Math.pow(2, attempt - 1)) + Math.random() * 250;
        retryTimer = window.setTimeout(connect, backoff);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      clearWatchdog();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      activeController?.abort();
    };
  }, [orderId, token, triggerNonce]);

  return {
    event,
    connectionState,
    lastEventId,
    lastKeepaliveAt,
    reconnectAttempt,
    manualReconnect,
  };
}
