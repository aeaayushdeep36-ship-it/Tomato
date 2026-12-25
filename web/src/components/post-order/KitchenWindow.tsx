import { useEffect, useState } from 'react';
import { Check, ChefHat, XCircle } from 'lucide-react';
import { useOrderStore } from '../../store/orderStore';
import type { OrderStatus } from '../../types';
import { KitchenNoteBox, OrderStepRail } from './PostOrderPrimitives';

const KDS_LANES: {
  status: 'PLACED' | 'ACCEPTED' | 'READY';
  title: string;
  headerBg: string;
}[] = [
  { status: 'PLACED', title: '01 · PLACED (INCOMING)', headerBg: '#8A4B08' },
  { status: 'ACCEPTED', title: '02 · ACCEPTED (ON LINE)', headerBg: '#245434' },
  { status: 'READY', title: '03 · READY (PASS)', headerBg: '#1D4E89' },
];

export function KitchenWindow() {
  const {
    activeOrder,
    orderMetaById,
    advanceOrderStatus,
    settleActiveOrderPayment,
  } = useOrderStore();
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  if (!activeOrder) return null;

  const meta = orderMetaById[activeOrder.id];
  const elapsedMin = meta
    ? Math.max(0, Math.floor((nowMs - meta.createdAtMs) / 60000))
    : 0;
  const paceLabel =
    elapsedMin >= 15 ? 'RUSH' : elapsedMin >= 8 ? 'WATCH' : 'ON PACE';
  const paceBg =
    paceLabel === 'RUSH'
      ? '#C93118'
      : paceLabel === 'WATCH'
      ? '#E59F10'
      : '#245434';
  const paceFg = paceLabel === 'WATCH' ? '#1C1613' : '#FFFDF9';

  const handleTransition = async (next: OrderStatus, reason?: string) => {
    setBusy(true);
    setError(null);
    try {
      await advanceOrderStatus('kitchen', next, reason);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Unable to transition to ${next}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSettlePayment = async () => {
    setBusy(true);
    setError(null);
    try {
      await settleActiveOrderPayment();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to settle order payment'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="tl-container" style={{ padding: '26px 20px 64px', position: 'relative', zIndex: 1 }}>
      <div className="tl-card" style={{ padding: '18px 20px', marginBottom: '22px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            marginBottom: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ChefHat size={24} color="#C93118" aria-hidden="true" />
            <div>
              <span className="tl-mono" style={{ fontSize: '11px', fontWeight: 700, color: '#59483D' }}>
                KITCHEN DISPLAY SYSTEM · 3-LANE CANONICAL FSM
              </span>
              <h1 className="tl-display" style={{ margin: 0, fontSize: '28px', fontWeight: 900 }}>
                {meta?.kitchenName ?? 'Mumbai Concept Kitchen'}
              </h1>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              className="tl-mono"
              style={{
                backgroundColor:
                  activeOrder.payment_status === 'PAID' ? '#245434' : '#8A4B08',
                color: '#FFFDF9',
                border: '1.5px solid #1C1613',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              PAYMENT: {activeOrder.payment_status ?? 'PENDING'}
            </span>
            <span
              className="tl-mono"
              style={{
                backgroundColor: paceBg,
                color: paceFg,
                border: '1.5px solid #1C1613',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              PACE: {paceLabel} ({elapsedMin}m ELAPSED)
            </span>
          </div>
        </div>

        <OrderStepRail
          status={activeOrder.status}
          reason={activeOrder.reason}
          surface="paper"
        />

        {error && (
          <div
            role="alert"
            style={{
              marginTop: '12px',
              padding: '10px 12px',
              border: '1.5px solid #C93118',
              backgroundColor: '#FFFDF9',
              color: '#C93118',
              fontSize: '13px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
              flexWrap: 'wrap',
            }}
          >
            <span>{error}</span>
            {activeOrder.payment_status !== 'PAID' && (
              <button
                type="button"
                className="tl-btn tl-btn-saffron"
                disabled={busy}
                onClick={() => void handleSettlePayment()}
                style={{ padding: '6px 10px', fontSize: '11px' }}
              >
                {busy ? 'Settling...' : 'Confirm Payment (HMAC)'}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="tl-kds-grid">
        {KDS_LANES.map((lane) => {
          const isTicketInLane = activeOrder.status === lane.status;

          return (
            <section
              key={lane.status}
              aria-label={lane.title}
              style={{
                backgroundColor: '#F2EAE0',
                border: '1.5px solid #1C1613',
                borderRadius: '8px',
                padding: '14px',
                minHeight: '360px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              <div
                className="tl-mono"
                style={{
                  backgroundColor: lane.headerBg,
                  color: '#FFFDF9',
                  padding: '8px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>{lane.title}</span>
                <span>{isTicketInLane ? '1' : '0'}</span>
              </div>

              {!isTicketInLane ? (
                <div
                  className="tl-mono"
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1.5px dashed #C9BEB0',
                    color: '#59483D',
                    fontSize: '12px',
                    padding: '24px',
                    textAlign: 'center',
                  }}
                >
                  {activeOrder.status === 'PICKED_UP' ||
                  activeOrder.status === 'DELIVERED'
                    ? 'Handed off to Delivery Rider'
                    : 'No tickets in this lane'}
                </div>
              ) : (
                <article className="tl-receipt-wrap">
                  <div className="tl-receipt-edge-top" aria-hidden="true" />
                  <div className="tl-receipt">
                    <div
                      className="tl-mono"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '12px',
                        fontWeight: 700,
                        marginBottom: '10px',
                      }}
                    >
                      <span>TICKET #{activeOrder.id.slice(0, 8).toUpperCase()}</span>
                      <span>{elapsedMin}m AGO</span>
                    </div>

                    <hr className="tl-double-rule" />

                    <ul
                      style={{
                        listStyle: 'none',
                        padding: 0,
                        margin: '12px 0',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                      }}
                    >
                      {activeOrder.items.map((item, idx) => {
                        const done = Boolean(checkedItems[idx]);
                        return (
                          <li key={`${item.name}-${idx}`}>
                            <button
                              type="button"
                              aria-pressed={done}
                              onClick={() =>
                                setCheckedItems((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '9px',
                                border: '1px solid #C9BEB0',
                                backgroundColor: done ? '#E9F3EC' : '#FAF5EC',
                                padding: '8px 10px',
                                cursor: 'pointer',
                                color: '#1C1613',
                              }}
                            >
                              <span
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  border: '1.5px solid #1C1613',
                                  backgroundColor: done ? '#245434' : '#FFFDF9',
                                  color: '#FFFDF9',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                  marginTop: '1px',
                                }}
                              >
                                {done && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                              </span>
                              <span
                                style={{
                                  fontSize: '13px',
                                  fontWeight: 700,
                                  textDecoration: done ? 'line-through' : 'none',
                                }}
                              >
                                {item.qty}× {item.name}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    {meta?.kitchenNotes.map((note, idx) => (
                      <KitchenNoteBox key={idx} note={note} surface="paper" />
                    ))}

                    <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {lane.status === 'PLACED' && (
                        <button
                          type="button"
                          className="tl-btn tl-btn-primary"
                          disabled={busy}
                          onClick={() => void handleTransition('ACCEPTED')}
                          style={{ width: '100%' }}
                        >
                          {busy ? 'Stamping...' : 'MARK ACCEPTED'}
                        </button>
                      )}
                      {lane.status === 'ACCEPTED' && (
                        <button
                          type="button"
                          className="tl-btn tl-btn-saffron"
                          disabled={busy}
                          onClick={() => void handleTransition('READY')}
                          style={{ width: '100%' }}
                        >
                          {busy ? 'Stamping...' : 'MARK READY'}
                        </button>
                      )}
                      {lane.status === 'READY' && (
                        <div
                          className="tl-mono"
                          style={{
                            padding: '10px',
                            border: '1.5px solid #1D4E89',
                            backgroundColor: '#FAF5EC',
                            color: '#1D4E89',
                            fontSize: '11px',
                            fontWeight: 700,
                            textAlign: 'center',
                          }}
                        >
                          AWAITING RIDER PICKUP (SWITCH TO DELIVERY RIDER)
                        </div>
                      )}

                      <div
                        style={{
                          marginTop: '8px',
                          paddingTop: '10px',
                          borderTop: '1px dashed #C9BEB0',
                          display: 'flex',
                          gap: '6px',
                        }}
                      >
                        <input
                          type="text"
                          aria-label="Cancellation reason"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Cancel reason (optional)"
                          style={{
                            flex: 1,
                            padding: '6px 8px',
                            border: '1px solid #7D7066',
                            backgroundColor: '#FAF5EC',
                            fontSize: '12px',
                          }}
                        />
                        <button
                          type="button"
                          className="tl-btn"
                          disabled={busy}
                          onClick={() =>
                            void handleTransition(
                              'CANCELLED',
                              cancelReason || 'Cancelled by kitchen'
                            )
                          }
                          style={{ padding: '6px 10px', fontSize: '11px', color: '#C93118' }}
                        >
                          <XCircle size={13} aria-hidden="true" />
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="tl-receipt-edge-bottom" aria-hidden="true" />
                </article>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
