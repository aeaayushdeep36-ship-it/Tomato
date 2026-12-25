import { useCallback, useEffect, useState } from 'react';
import {
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Store,
} from 'lucide-react';
import { askTomatoSupport, fetchOrderProof } from '../../api/client';
import { formatInr } from '../../data/catalog';
import { useOrderTrackStream } from '../../hooks/useOrderTrackStream';
import { useOrderStore } from '../../store/orderStore';
import type { OrderProofResponse, SupportAskResponse } from '../../types';
import { LiveMap } from './LiveMap';
import {
  AsciiTicker,
  KitchenNoteBox,
  OrderStepRail,
} from './PostOrderPrimitives';

const QUICK_AI_CHIPS = [
  'Why is my order taking this long?',
  'Has a rider accepted my dispatch offer?',
  'What is my exact grounded ETA right now?',
];

export function CustomerWindow() {
  const {
    activeOrder,
    actors,
    orderMetaById,
    liveEtaSec,
    liveRiderCoords,
    demoRunning,
    demoStage,
    demoError,
    applyTrackEvent,
    runLiveDeliveryDemo,
    stopLiveDeliveryDemo,
    returnToStorefront,
  } = useOrderStore();

  const customerToken = actors?.customers[0]?.token ?? null;
  const orderId = activeOrder?.id ?? null;
  const meta = orderId ? orderMetaById[orderId] : undefined;

  const {
    connectionState,
    lastEventId,
    lastKeepaliveAt,
    manualReconnect,
  } = useOrderTrackStream(orderId, customerToken, applyTrackEvent);

  const [proof, setProof] = useState<OrderProofResponse | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);

  const [question, setQuestion] = useState('');
  const [aiPending, setAiPending] = useState(false);
  const [aiReply, setAiReply] = useState<SupportAskResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const loadProof = useCallback(async () => {
    if (!orderId || !customerToken) return;
    setProofLoading(true);
    setProofError(null);
    try {
      const data = await fetchOrderProof(customerToken, orderId);
      setProof(data);
    } catch (err) {
      setProofError(
        err instanceof Error ? err.message : 'Unable to load proof ledger'
      );
    } finally {
      setProofLoading(false);
    }
  }, [orderId, customerToken]);

  useEffect(() => {
    void loadProof();
  }, [loadProof, activeOrder?.status, activeOrder?.dispatch_epoch]);

  if (!activeOrder) return null;

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed || !customerToken || aiPending) return;
    setAiPending(true);
    setAiError(null);
    try {
      const res = await askTomatoSupport(customerToken, activeOrder.id, trimmed);
      setAiReply(res);
      setQuestion('');
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Unable to reach Ask Tomato AI'
      );
    } finally {
      setAiPending(false);
    }
  };

  const etaMinutes =
    typeof liveEtaSec === 'number' ? Math.max(1, Math.round(liveEtaSec / 60)) : null;

  const streamBadgeColor =
    connectionState === 'LIVE'
      ? '#245434'
      : connectionState === 'CONNECTING'
      ? '#8A4B08'
      : connectionState === 'STALE'
      ? '#C93118'
      : '#59483D';

  return (
    <main className="tl-container" style={{ padding: '26px 20px 64px', position: 'relative', zIndex: 1 }}>
      <div
        className="tl-card"
        style={{
          padding: '18px 20px',
          marginBottom: '22px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div>
            <span
              className="tl-mono"
              style={{ fontSize: '11px', fontWeight: 700, color: '#59483D' }}
            >
              CUSTOMER TRACKING WINDOW · {meta?.kitchenName ?? activeOrder.restaurant_id}
            </span>
            <h1
              className="tl-display"
              style={{ margin: '2px 0 0', fontSize: '28px', fontWeight: 900 }}
            >
              Order #{activeOrder.id.slice(0, 8).toUpperCase()}
            </h1>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              className="tl-mono"
              style={{
                backgroundColor: streamBadgeColor,
                color: '#FFFDF9',
                padding: '5px 10px',
                fontSize: '11px',
                fontWeight: 700,
              }}
            >
              SSE: {connectionState}
            </span>
            <span
              className="tl-mono"
              style={{
                border: '1.5px solid #1C1613',
                backgroundColor: '#FAF5EC',
                padding: '4px 9px',
                fontSize: '11px',
                color: '#3B2E26',
              }}
            >
              Last-Event-ID: {lastEventId ?? '—'}
            </span>
            {lastKeepaliveAt && (
              <span className="tl-mono" style={{ fontSize: '11px', color: '#59483D' }}>
                Keepalive: {new Date(lastKeepaliveAt).toLocaleTimeString()}
              </span>
            )}
            <button
              type="button"
              className="tl-btn"
              onClick={manualReconnect}
              style={{ padding: '6px 10px', fontSize: '12px' }}
            >
              <RefreshCw size={13} aria-hidden="true" />
              Reconnect
            </button>
          </div>
        </div>

        <OrderStepRail
          status={activeOrder.status}
          reason={activeOrder.reason}
          surface="paper"
        />
      </div>

      <div className="tl-split-customer">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section className="tl-card" style={{ padding: '14px', position: 'relative' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div
                  style={{
                    backgroundColor: '#E59F10',
                    color: '#1C1613',
                    border: '1.5px solid #1C1613',
                    padding: '6px 12px',
                    fontWeight: 700,
                    fontSize: '13px',
                  }}
                  className="tl-mono"
                >
                  ESTIMATED ARRIVAL: {activeOrder.status === 'DELIVERED' ? 'ARRIVED' : etaMinutes ? `${etaMinutes} MIN` : 'SYNCING'}
                </div>
                {activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED' && (
                  demoRunning ? (
                    <button
                      type="button"
                      className="tl-btn"
                      onClick={stopLiveDeliveryDemo}
                      style={{ padding: '6px 11px', fontSize: '12px', borderColor: '#C93118', color: '#C93118' }}
                    >
                      <Square size={12} aria-hidden="true" />
                      Stop Live Demo
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="tl-btn tl-btn-primary"
                      onClick={() => void runLiveDeliveryDemo()}
                      style={{ padding: '6px 12px', fontSize: '12px' }}
                    >
                      <Play size={12} aria-hidden="true" />
                      Watch Live Delivery Demo
                    </button>
                  )
                )}
              </div>
              <span className="tl-mono" style={{ fontSize: '11px', color: '#59483D' }}>
                DROP-OFF: {meta?.deliveryAddressLabel ?? `${activeOrder.dropoff_lat.toFixed(4)}, ${activeOrder.dropoff_lng.toFixed(4)}`}
              </span>
            </div>

            {(demoStage || demoError) && (
              <div
                role={demoError ? 'alert' : 'status'}
                className="tl-mono"
                style={{
                  marginBottom: '12px',
                  padding: '8px 12px',
                  fontSize: '11px',
                  fontWeight: 700,
                  border: `1.5px solid ${demoError ? '#C93118' : '#245434'}`,
                  backgroundColor: demoError ? '#FFF3F0' : '#EEF6F0',
                  color: demoError ? '#A52712' : '#245434',
                }}
              >
                {demoError ? `DEMO ERROR: ${demoError}` : `LIVE DEMO · ${demoStage}`}
              </div>
            )}

            <LiveMap
              pickup={{ lat: activeOrder.pickup_lat, lng: activeOrder.pickup_lng }}
              dropoff={{ lat: activeOrder.dropoff_lat, lng: activeOrder.dropoff_lng }}
              rider={liveRiderCoords}
              kitchenName={meta?.kitchenName ?? 'Kitchen'}
              dropoffLabel={meta?.deliveryAddressLabel ?? 'Drop-off'}
            />
          </section>

          <section className="tl-card" style={{ padding: '18px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px',
              }}
            >
              <h2 className="tl-display" style={{ margin: 0, fontSize: '20px', fontWeight: 900 }}>
                Dishes in This Dispatch
              </h2>
              <span className="tl-mono" style={{ fontWeight: 700, fontSize: '16px' }}>
                {formatInr(activeOrder.total)}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {(Array.isArray(activeOrder.items) ? activeOrder.items : []).map((item, idx) => {
                const thumb = meta?.itemImagesByName[item.name];
                return (
                  <div
                    key={`${item.name}-${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      paddingBottom: '10px',
                      borderBottom: '1px solid #E8DDD0',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      {thumb && (
                        <div
                          className="tl-plate-cutout"
                          style={{ width: '44px', height: '44px', flexShrink: 0 }}
                        >
                          <img src={thumb} alt={item.name} />
                        </div>
                      )}
                      <div>
                        <strong style={{ fontSize: '14px' }}>{item.name}</strong>
                        <div className="tl-mono" style={{ fontSize: '11px', color: '#59483D' }}>
                          QTY {item.qty} × {formatInr(item.price)}
                        </div>
                      </div>
                    </div>
                    <span className="tl-mono" style={{ fontWeight: 700, fontSize: '14px' }}>
                      {formatInr(item.price * item.qty)}
                    </span>
                  </div>
                );
              })}
            </div>

            {meta?.kitchenNotes.map((note, idx) => (
              <KitchenNoteBox key={idx} note={note} surface="paper" />
            ))}

            <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="tl-btn" onClick={returnToStorefront}>
                <Store size={15} aria-hidden="true" />
                New Order / Explore Kitchens
              </button>
            </div>
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section className="tl-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <MessageSquare size={18} color="#C93118" aria-hidden="true" />
              <h2 className="tl-display" style={{ margin: 0, fontSize: '20px', fontWeight: 900 }}>
                Ask Tomato AI
              </h2>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
              {QUICK_AI_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="tl-tab"
                  disabled={aiPending}
                  onClick={() => void submitQuestion(chip)}
                  style={{ fontSize: '12px', padding: '5px 10px' }}
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(question);
              }}
              style={{ display: 'flex', gap: '8px' }}
            >
              <input
                type="text"
                aria-label="Ask Tomato AI about this order"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about ETA, delay reason, or rider status..."
                disabled={aiPending}
                style={{
                  flex: 1,
                  padding: '9px 11px',
                  border: '1.5px solid #1C1613',
                  backgroundColor: '#FAF5EC',
                  fontSize: '14px',
                }}
              />
              <button
                type="submit"
                className="tl-btn tl-btn-primary"
                disabled={aiPending || !question.trim()}
              >
                <Send size={14} aria-hidden="true" />
                Ask
              </button>
            </form>

            {aiPending && (
              <div
                aria-live="polite"
                className="tl-mono"
                style={{
                  marginTop: '12px',
                  padding: '10px 12px',
                  border: '1.5px solid #1C1613',
                  backgroundColor: '#FAF5EC',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '12px',
                  color: '#1C1613',
                }}
              >
                <AsciiTicker active />
                <span>Querying live telemetry via POST /api/support/ask...</span>
              </div>
            )}

            {aiError && (
              <div
                role="alert"
                style={{
                  marginTop: '12px',
                  padding: '10px 12px',
                  border: '1.5px solid #C93118',
                  backgroundColor: '#FFFDF9',
                  color: '#C93118',
                  fontSize: '13px',
                }}
              >
                {aiError}
              </div>
            )}

            {aiReply && !aiPending && (
              <div
                style={{
                  marginTop: '14px',
                  padding: '14px',
                  border: '1.5px solid #1C1613',
                  backgroundColor: '#FFFDF9',
                }}
              >
                <p style={{ margin: '0 0 12px', fontSize: '14px', lineHeight: 1.55 }}>
                  {aiReply.answer}
                </p>

                <div
                  className="tl-mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: '8px',
                    fontSize: '11px',
                    paddingTop: '10px',
                    borderTop: '1px solid #E8DDD0',
                  }}
                >
                  <div>
                    <span style={{ color: '#59483D', display: 'block' }}>GROUNDED STATUS</span>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '3px',
                        backgroundColor: '#1C1613',
                        color: '#FFFDF9',
                        padding: '2px 7px',
                        fontWeight: 700,
                      }}
                    >
                      {aiReply.grounded_status}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: '#59483D', display: 'block' }}>ETA_SEC</span>
                    <strong>
                      {typeof aiReply.eta_sec === 'number'
                        ? `${Math.round(aiReply.eta_sec / 60)}m (${aiReply.eta_sec}s)`
                        : '—'}
                    </strong>
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span style={{ color: '#59483D', display: 'block' }}>DELAY REASON</span>
                    <strong>{aiReply.delay_reason ?? 'None reported'}</strong>
                  </div>
                </div>

                {Array.isArray(aiReply.tool_calls_executed) && aiReply.tool_calls_executed.length > 0 && (
                  <div style={{ marginTop: '10px' }}>
                    <span
                      className="tl-mono"
                      style={{ fontSize: '10px', color: '#59483D', display: 'block', marginBottom: '4px' }}
                    >
                      TOOL CALLS EXECUTED
                    </span>
                    <ul
                      style={{
                        listStyle: 'none',
                        padding: 0,
                        margin: 0,
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '6px',
                      }}
                    >
                      {aiReply.tool_calls_executed.map((tool, i) => (
                        <li
                          key={`${tool}-${i}`}
                          className="tl-mono"
                          style={{
                            fontSize: '11px',
                            padding: '2px 7px',
                            border: '1px solid #1C1613',
                            backgroundColor: '#FAF5EC',
                          }}
                        >
                          {tool}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="tl-mono" style={{ marginTop: '10px', fontSize: '11px', color: '#59483D' }}>
                  Model: {aiReply.model_used}
                </div>
              </div>
            )}
          </section>

          <section className="tl-receipt-wrap" aria-label="Forensic Proof Ledger">
            <div className="tl-receipt-edge-top" aria-hidden="true" />
            <div className="tl-receipt">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldCheck size={18} color="#245434" aria-hidden="true" />
                  <h2 className="tl-display" style={{ margin: 0, fontSize: '20px', fontWeight: 900 }}>
                    Forensic Proof Ledger
                  </h2>
                </div>
                <button
                  type="button"
                  className="tl-tab"
                  onClick={() => void loadProof()}
                  disabled={proofLoading}
                  style={{ fontSize: '11px', padding: '4px 9px' }}
                >
                  Refresh
                </button>
              </div>

              <hr className="tl-double-rule" />

              {proofError ? (
                <div style={{ marginTop: '12px', fontSize: '13px', color: '#C93118' }}>
                  {proofError}
                </div>
              ) : !proof ? (
                <div className="tl-mono" style={{ marginTop: '12px', fontSize: '12px', color: '#59483D' }}>
                  Loading GET /api/orders/{activeOrder.id.slice(0, 8)}/proof...
                </div>
              ) : (
                <div style={{ marginTop: '12px' }}>
                  <div
                    className="tl-mono"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: '8px',
                      fontSize: '11px',
                      marginBottom: '12px',
                    }}
                  >
                    <div>
                      <span style={{ color: '#59483D', display: 'block' }}>ORDER_ID</span>
                      <strong>{proof.order_id.slice(0, 10)}</strong>
                    </div>
                    <div>
                      <span style={{ color: '#59483D', display: 'block' }}>STATUS</span>
                      <strong>{proof.status}</strong>
                    </div>
                    <div>
                      <span style={{ color: '#59483D', display: 'block' }}>DISPATCH_EPOCH</span>
                      <strong>EPOCH #{proof.dispatch_epoch}</strong>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '10px',
                      backgroundColor: '#FAF5EC',
                      border: '1px solid #C9BEB0',
                      fontSize: '12px',
                      marginBottom: '12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <span
                      className="tl-mono"
                      style={{ display: 'block', fontSize: '10px', fontWeight: 700, color: '#59483D' }}
                    >
                      FORENSIC ATTRIBUTION
                    </span>
                    {typeof proof.forensic_attribution === 'string' ? (
                      <span style={{ color: '#1C1613' }}>{proof.forensic_attribution}</span>
                    ) : proof.forensic_attribution ? (
                      <>
                        <div
                          className="tl-mono"
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '6px',
                            fontSize: '10px',
                            fontWeight: 700,
                          }}
                        >
                          <span
                            style={{
                              backgroundColor: proof.forensic_attribution.is_delayed
                                ? '#C93118'
                                : '#245434',
                              color: '#FFFDF9',
                              padding: '2px 6px',
                            }}
                          >
                            {proof.forensic_attribution.delay_reason}
                          </span>
                          <span
                            style={{
                              border: '1px solid #1C1613',
                              backgroundColor: '#FFFDF9',
                              color: '#1C1613',
                              padding: '2px 6px',
                            }}
                          >
                            PAYMENT: {proof.forensic_attribution.payment_status}
                          </span>
                          {proof.forensic_attribution.latency_budget_sec &&
                            typeof proof.forensic_attribution.latency_budget_sec.offer_cascade_count === 'number' && (
                              <span
                                style={{
                                  border: '1px solid #1C1613',
                                  backgroundColor: '#FFFDF9',
                                  color: '#1C1613',
                                  padding: '2px 6px',
                                }}
                              >
                                CASCADES: {proof.forensic_attribution.latency_budget_sec.offer_cascade_count}
                              </span>
                            )}
                        </div>
                        <span style={{ color: '#1C1613', lineHeight: 1.45 }}>
                          {proof.forensic_attribution.facts_summary}
                        </span>
                      </>
                    ) : (
                      <span style={{ color: '#59483D' }}>No forensic summary recorded yet.</span>
                    )}
                  </div>

                  <div style={{ overflowX: 'auto' }}>
                    <table
                      className="tl-mono"
                      style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}
                    >
                      <thead>
                        <tr style={{ borderBottom: '1.5px solid #1C1613', textAlign: 'left' }}>
                          <th scope="col" style={{ padding: '6px 4px' }}>EPOCH</th>
                          <th scope="col" style={{ padding: '6px 4px' }}>EVENT</th>
                          <th scope="col" style={{ padding: '6px 4px' }}>ACTOR</th>
                          <th scope="col" style={{ padding: '6px 4px' }}>TIME</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!Array.isArray(proof.dispatch_ledger) ||
                        proof.dispatch_ledger.length === 0 ? (
                          <tr>
                            <td colSpan={4} style={{ padding: '10px 4px', color: '#59483D' }}>
                              No ledger entries recorded yet.
                            </td>
                          </tr>
                        ) : (
                          proof.dispatch_ledger.map((row, idx) => (
                            <tr key={row.event_id ?? idx} style={{ borderBottom: '1px dashed #C9BEB0' }}>
                              <td style={{ padding: '6px 4px' }}>
                                #{row.dispatch_epoch ?? proof.dispatch_epoch}
                              </td>
                              <td style={{ padding: '6px 4px', fontWeight: 700 }}>
                                {row.event_type ?? row.new_status ?? row.status ?? 'EVENT'}
                              </td>
                              <td style={{ padding: '6px 4px' }}>
                                {row.rider_id ?? row.actor_id ?? '—'}
                              </td>
                              <td style={{ padding: '6px 4px' }}>
                                {row.timestamp ?? row.created_at ?? '—'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <div className="tl-receipt-edge-bottom" aria-hidden="true" />
          </section>
        </div>
      </div>
    </main>
  );
}
