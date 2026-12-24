import type { DelayReason, Env, OrderRecord } from '../types.ts';
import { computeDecomposedEta, haversineMeters } from './geo.ts';
import type { RiderLocationState } from './redis.ts';

export interface ForensicAttribution {
  order_id: string;
  status: OrderRecord['status'];
  payment_status: OrderRecord['payment_status'];
  rider_id: string | null;
  delay_reason: DelayReason;
  is_delayed: boolean;
  eta_sec: number | null;
  eta_breakdown: {
    remaining_prep_sec: number;
    rider_to_restaurant_sec: number;
    pickup_buffer_sec: number;
    restaurant_to_customer_sec: number;
  };
  latency_budget_sec: {
    payment_lag_sec: number;
    kitchen_prep_sec: number;
    kitchen_prep_overrun_sec: number;
    dispatch_wait_sec: number;
    offer_cascade_count: number;
  };
  rider_telemetry: {
    online: boolean;
    speed_mps: number | null;
    distance_to_target_m: number | null;
    wrong_direction_or_stalled: boolean;
  };
  facts_summary: string;
}

function msBetween(startIso: string | null, endMs: number): number {
  if (!startIso) return 0;
  const s = Date.parse(startIso);
  return Number.isFinite(s) ? Math.max(0, endMs - s) : 0;
}

export function analyzeOrderDelays(
  order: OrderRecord,
  riderState: RiderLocationState | null,
  nowMs = Date.now(),
): ForensicAttribution {
  const placedMs = Date.parse(order.placed_at);
  const paidMs = order.paid_at ? Date.parse(order.paid_at) : null;
  const acceptedMs = order.accepted_at ? Date.parse(order.accepted_at) : null;
  const readyMs = order.ready_at ? Date.parse(order.ready_at) : null;
  const assignedMs = order.assigned_at ? Date.parse(order.assigned_at) : null;
  const pickedUpMs = order.picked_up_at ? Date.parse(order.picked_up_at) : null;

  const paymentLagSec = paidMs
    ? Math.max(0, Math.round((paidMs - placedMs) / 1000))
    : Math.round(msBetween(order.placed_at, nowMs) / 1000);

  const kitchenPrepSec =
    acceptedMs !== null
      ? Math.max(0, Math.round(((readyMs ?? nowMs) - acceptedMs) / 1000))
      : 0;
  const kitchenOverrunSec = Math.max(0, kitchenPrepSec - order.estimated_prep_sec);

  const dispatchWaitSec =
    readyMs !== null
      ? Math.max(0, Math.round(((assignedMs ?? nowMs) - readyMs) / 1000))
      : 0;

  const riderOnline = riderState !== null && nowMs - riderState.last_seen_ms <= 60_000;
  const targetLat = order.status === 'PICKED_UP' ? order.dropoff_lat : order.pickup_lat;
  const targetLng = order.status === 'PICKED_UP' ? order.dropoff_lng : order.pickup_lng;

  let distanceToTargetM: number | null = null;
  let wrongDirectionOrStalled = false;

  if (riderState) {
    distanceToTargetM = Math.round(
      haversineMeters(riderState.lat, riderState.lng, targetLat, targetLng),
    );
    if (
      riderState.prev_lat !== undefined &&
      riderState.prev_lng !== undefined &&
      riderState.prev_ts_ms !== undefined
    ) {
      const prevDist = haversineMeters(
        riderState.prev_lat,
        riderState.prev_lng,
        targetLat,
        targetLng,
      );
      const movedAwayM = distanceToTargetM - prevDist;
      const elapsedSec = (riderState.last_seen_ms - riderState.prev_ts_ms) / 1000;
      // Detect rider moving >200m away from destination or stalled >90s with <15m movement.
      if (movedAwayM > 200 || (elapsedSec > 90 && Math.abs(movedAwayM) < 15 && distanceToTargetM > 150)) {
        wrongDirectionOrStalled = true;
      }
    }
  }

  const eta = computeDecomposedEta({
    status: order.status,
    pickupLat: order.pickup_lat,
    pickupLng: order.pickup_lng,
    dropoffLat: order.dropoff_lat,
    dropoffLng: order.dropoff_lng,
    riderLat: riderState?.lat ?? null,
    riderLng: riderState?.lng ?? null,
    riderSpeedMps: riderState?.speed_mps ?? null,
    estimatedPrepSec: order.estimated_prep_sec,
    acceptedAtMs: acceptedMs,
    nowMs,
  });

  let delayReason: DelayReason = 'ON_TIME';
  if (order.status === 'DELIVERED') {
    delayReason = 'DELIVERED';
  } else if (order.status === 'CANCELLED') {
    delayReason = 'CANCELLED';
  } else if (order.payment_status !== 'PAID') {
    delayReason = 'PAYMENT_PENDING';
  } else if (order.status === 'PLACED' && paymentLagSec > 120) {
    delayReason = 'RESTAURANT_ACCEPT_DELAY';
  } else if (order.status === 'ACCEPTED' && kitchenOverrunSec > 120) {
    delayReason = 'KITCHEN_PREP_OVERRUN';
  } else if (order.status === 'READY' && !order.rider_id && (dispatchWaitSec > 45 || order.offer_cascade_count > 1)) {
    delayReason = 'DISPATCH_SUPPLY_WAIT';
  } else if ((order.status === 'READY' || order.status === 'PICKED_UP') && order.rider_id && wrongDirectionOrStalled) {
    delayReason = 'RIDER_STALL_OR_WRONG_DIRECTION';
  } else if ((order.status === 'READY' || order.status === 'PICKED_UP') && order.rider_id && !riderOnline) {
    delayReason = 'RIDER_OFFLINE_MID_DELIVERY';
  } else if (order.status === 'PICKED_UP' && pickedUpMs !== null && nowMs - pickedUpMs > 1800_000) {
    delayReason = 'RIDER_EN_ROUTE_DELAY';
  } else if (kitchenOverrunSec > 120) {
    delayReason = 'KITCHEN_PREP_OVERRUN';
  }

  const isDelayed = !['ON_TIME', 'DELIVERED', 'CANCELLED'].includes(delayReason);
  const etaMin = eta.eta_sec !== null ? Math.ceil(eta.eta_sec / 60) : null;
  const factsSummary = `Order ${order.id} is currently ${order.status} (payment: ${order.payment_status}, total: ${order.total}). Delay classification: ${delayReason}. ${
    etaMin !== null && order.status !== 'DELIVERED' && order.status !== 'CANCELLED'
      ? `Estimated time remaining: ~${etaMin} min.`
      : ''
  } ${order.rider_id ? `Assigned rider: ${order.rider_id} (${riderOnline ? 'online' : 'offline'}).` : 'No rider assigned yet.'}`.trim();

  return {
    order_id: order.id,
    status: order.status,
    payment_status: order.payment_status,
    rider_id: order.rider_id,
    delay_reason: delayReason,
    is_delayed: isDelayed,
    eta_sec: eta.eta_sec,
    eta_breakdown: eta.eta_breakdown,
    latency_budget_sec: {
      payment_lag_sec: paymentLagSec,
      kitchen_prep_sec: kitchenPrepSec,
      kitchen_prep_overrun_sec: kitchenOverrunSec,
      dispatch_wait_sec: dispatchWaitSec,
      offer_cascade_count: order.offer_cascade_count,
    },
    rider_telemetry: {
      online: riderOnline,
      speed_mps: riderState?.speed_mps ?? null,
      distance_to_target_m: distanceToTargetM,
      wrong_direction_or_stalled: wrongDirectionOrStalled,
    },
    facts_summary: factsSummary,
  };
}

export interface SupportAnswerResult {
  answer: string;
  delay_reason: DelayReason;
  grounded_status: OrderRecord['status'];
  eta_sec: number | null;
  tool_calls_executed: string[];
  model_used: string;
  attribution: ForensicAttribution;
}

async function callGroqChat(
  apiKey: string,
  model: string,
  messages: Array<Record<string, unknown>>,
  tools?: Array<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        ...(tools ? { tools, tool_choice: 'auto' } : {}),
        temperature: 0.1,
        max_tokens: 250,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Groq HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Grounded AI support via Groq tool-calling with per-model quota cascade + deterministic fallback.
 * Never invents order status or ETA.
 */
export async function answerSupportQuestion(
  env: Pick<Env, 'GROQ_API_KEY' | 'GROQ_PRIMARY_MODEL' | 'GROQ_FALLBACK_MODEL' | 'GROQ_TERTIARY_MODEL'>,
  question: string,
  order: OrderRecord,
  riderState: RiderLocationState | null,
): Promise<SupportAnswerResult> {
  const attribution = analyzeOrderDelays(order, riderState);

  if (!env.GROQ_API_KEY) {
    return {
      answer: attribution.facts_summary,
      delay_reason: attribution.delay_reason,
      grounded_status: order.status,
      eta_sec: attribution.eta_sec,
      tool_calls_executed: ['get_order_forensics'],
      model_used: 'deterministic-fallback',
      attribution,
    };
  }

  const models = [
    env.GROQ_PRIMARY_MODEL ?? 'openai/gpt-oss-20b',
    env.GROQ_FALLBACK_MODEL ?? 'qwen/qwen3.8-27b',
    env.GROQ_TERTIARY_MODEL ?? 'openai/gpt-oss-120b',
  ];

  const tools = [
    {
      type: 'function',
      function: {
        name: 'get_order_forensics',
        description: 'Fetch live verified order status, ETA breakdown, rider telemetry, and delay attribution.',
        parameters: {
          type: 'object',
          properties: { order_id: { type: 'string' } },
          required: ['order_id'],
        },
      },
    },
  ];

  const systemPrompt =
    'You are Tomato Live support. ALWAYS call get_order_forensics before answering. Never invent a status, rider, or ETA not present in the tool output. Keep answers concise (2-3 sentences), factual, and mention the verified status and delay reason when relevant.';

  for (const model of models) {
    try {
      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Order ID: ${order.id}. Customer question: ${question}` },
      ];

      const first = await callGroqChat(env.GROQ_API_KEY, model, messages, tools);
      const choice = (first.choices as Array<Record<string, unknown>> | undefined)?.[0];
      const msg = choice?.message as Record<string, unknown> | undefined;
      const toolCalls = msg?.tool_calls as Array<{ id: string; function: { name: string } }> | undefined;

      if (toolCalls && toolCalls.length > 0) {
        messages.push(msg!);
        const executed: string[] = [];
        for (const tc of toolCalls) {
          executed.push(tc.function.name);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(attribution),
          });
        }
        const second = await callGroqChat(env.GROQ_API_KEY, model, messages);
        const finalMsg = (
          (second.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message as
            | Record<string, unknown>
            | undefined
        )?.content;
        if (typeof finalMsg === 'string' && finalMsg.trim().length > 0) {
          return {
            answer: finalMsg.trim(),
            delay_reason: attribution.delay_reason,
            grounded_status: order.status,
            eta_sec: attribution.eta_sec,
            tool_calls_executed: executed,
            model_used: model,
            attribution,
          };
        }
      }
    } catch {
      // Cascade to next model or deterministic fallback.
    }
  }

  return {
    answer: attribution.facts_summary,
    delay_reason: attribution.delay_reason,
    grounded_status: order.status,
    eta_sec: attribution.eta_sec,
    tool_calls_executed: ['get_order_forensics'],
    model_used: 'deterministic-fallback',
    attribution,
  };
}
