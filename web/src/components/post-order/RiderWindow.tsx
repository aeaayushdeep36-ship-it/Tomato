import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bike, Navigation, Radio, Zap } from 'lucide-react';
import {
  acceptRiderOffer,
  fetchRiderOffers,
  sendRiderLocation,
} from '../../api/client';
import { useOrderStore } from '../../store/orderStore';
import type { OfferExpiredError, RiderOffer } from '../../types';
import { KitchenNoteBox, OrderStepRail } from './PostOrderPrimitives';

interface TelemetryPoint {
  speedMps: number;
  speedKmh: number;
  spikeRejected: boolean;
  recordedAtMs: number;
}

export function RiderWindow() {
  const {
    activeOrder,
    actors,
    orderMetaById,
    setAssignedRider,
    advanceOrderStatus,
    updateRiderCoords,
    setPerspective,
    returnToStorefront,
  } = useOrderStore();

  const riders = actors?.riders ?? [];
  const [selectedRiderIdx, setSelectedRiderIdx] = useState(0);
  const currentRider = riders[selectedRiderIdx] ?? riders[0];

  const [offersByRiderId, setOffersByRiderId] = useState<Record<string, RiderOffer[]>>({});
  const [offerBusy, setOfferBusy] = useState(false);
  const [expiredError, setExpiredError] = useState<OfferExpiredError | null>(null);
  const [offerMessage, setOfferMessage] = useState<string | null>(null);
  const [countdownSec, setCountdownSec] = useState(30);

  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [lastCoordsByRider, setLastCoordsByRider] = useState<
    Record<string, { lat: number; lng: number }>
  >({});
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const offers = currentRider ? (offersByRiderId[currentRider.id] ?? []) : [];

  const loadOffers = useCallback(async () => {
    if (riders.length === 0) return;
    const entries = await Promise.all(
      riders.map(async (r, idx) => {
        try {
          const res = await fetchRiderOffers(r.token, r.id);
          return { idx, id: r.id, offers: Array.isArray(res.offers) ? res.offers : [] };
        } catch {
          return { idx, id: r.id, offers: null };
        }
      })
    );
    setOffersByRiderId((prev) => {
      const next = { ...prev };
      for (const e of entries) {
        if (e.offers !== null) next[e.id] = e.offers;
      }
      return next;
    });
    // Auto-focus whichever rider holds a pending offer for the active order.
    if (activeOrder) {
      const matched = entries.find((e) =>
        e.offers?.some((o) => o.order_id === activeOrder.id)
      );
      if (matched) {
        setSelectedRiderIdx(matched.idx);
      }
    }
  }, [riders, activeOrder?.id]);

  useEffect(() => {
    if (activeOrder?.rider_id && riders.length > 0) {
      const idx = riders.findIndex((r) => r.id === activeOrder.rider_id);
      if (idx >= 0) setSelectedRiderIdx(idx);
    }
  }, [activeOrder?.rider_id, riders]);

  useEffect(() => {
    void loadOffers();
    const poll = window.setInterval(() => void loadOffers(), 2500);
    return () => window.clearInterval(poll);
  }, [loadOffers]);

  useEffect(() => {
    if (offers.length === 0) {
      setCountdownSec(30);
      return;
    }
    const tick = window.setInterval(() => {
      setCountdownSec((prev) => (prev <= 1 ? 30 : prev - 1));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [offers.length]);

  if (!activeOrder) return null;

  const meta = orderMetaById[activeOrder.id];

  const handleAcceptOffer = async (offerId: string) => {
    if (!currentRider || offerBusy) return;
    setOfferBusy(true);
    setExpiredError(null);
    setOfferMessage(null);
    setStatusError(null);
    try {
      const result = await acceptRiderOffer(
        currentRider.token,
        currentRider.id,
        offerId
      );
      if (!result.ok) {
        setExpiredError(result.expired);
        await loadOffers();
      } else {
        setAssignedRider(currentRider.id);
        setOfferMessage(`Offer ${offerId.slice(0, 8)} accepted by ${currentRider.id}`);
        await loadOffers();
      }
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Offer accept failed'
      );
    } finally {
      setOfferBusy(false);
    }
  };

  const handleGpsPing = async (spoofSpike: boolean) => {
    if (!currentRider) return;
    setStatusError(null);

    const anchor =
      lastCoordsByRider[currentRider.id] ??
      (typeof currentRider.lat === 'number' && typeof currentRider.lng === 'number'
        ? { lat: currentRider.lat, lng: currentRider.lng }
        : { lat: activeOrder.pickup_lat, lng: activeOrder.pickup_lng });

    let lat: number;
    let lng: number;
    if (spoofSpike) {
      lat = anchor.lat + 0.45;
      lng = anchor.lng + 0.45;
    } else {
      const dLat = activeOrder.dropoff_lat - anchor.lat;
      const dLng = activeOrder.dropoff_lng - anchor.lng;
      const dist = Math.hypot(dLat, dLng);
      const maxStepDeg = 0.00022; // ~24 m per ping, safely under 120 km/h (33.33 m/s)
      if (dist > maxStepDeg) {
        lat = Number((anchor.lat + (dLat / dist) * maxStepDeg).toFixed(6));
        lng = Number((anchor.lng + (dLng / dist) * maxStepDeg).toFixed(6));
      } else {
        lat = Number((anchor.lat + 0.0001).toFixed(6));
        lng = Number((anchor.lng + 0.0001).toFixed(6));
      }
    }

    try {
      const res = await sendRiderLocation(currentRider.token, currentRider.id, {
        lat,
        lng,
      });
      const safeSpeedMps =
        typeof res.speed_mps === 'number' && Number.isFinite(res.speed_mps)
          ? res.speed_mps
          : 0;
      const speedKmh = safeSpeedMps * 3.6;
      setTelemetry((prev) => [
        ...prev.slice(-11),
        {
          speedMps: safeSpeedMps,
          speedKmh,
          spikeRejected: Boolean(res.spike_rejected),
          recordedAtMs: res.recorded_at_ms || Date.now(),
        },
      ]);
      if (typeof res.lat === 'number' && typeof res.lng === 'number') {
        setLastCoordsByRider((prev) => ({
          ...prev,
          [currentRider.id]: { lat: res.lat, lng: res.lng },
        }));
        if (!res.spike_rejected) {
          updateRiderCoords({ lat: res.lat, lng: res.lng });
        }
      }
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Location ping failed'
      );
    }
  };

  const handleRiderTransition = async (next: 'PICKED_UP' | 'DELIVERED') => {
    setStatusBusy(true);
    setStatusError(null);
    try {
      await advanceOrderStatus('rider', next, undefined, currentRider?.token);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : `Unable to mark ${next}`
      );
    } finally {
      setStatusBusy(false);
    }
  };

  const maxKmh = Math.max(
    140,
    ...telemetry.map((pt) => pt.speedKmh * 1.15)
  );
  const scaleY = (kmh: number) => 104 - (Math.min(kmh, maxKmh) / maxKmh) * 88;
  const thresholdY = scaleY(120);
  const polylinePoints = telemetry
    .map((pt, idx) => {
      const x =
        telemetry.length <= 1
          ? 180
          : 18 + (idx / (telemetry.length - 1)) * 324;
      return `${x.toFixed(1)},${scaleY(pt.speedKmh).toFixed(1)}`;
    })
    .join(' ');

  const ringCircumference = 2 * Math.PI * 26;
  const ringOffset = ringCircumference * (1 - countdownSec / 30);

  return (
    <main
      style={{
        backgroundColor: '#1C1613',
        color: '#FFFDF9',
        minHeight: 'calc(100vh - 68px)',
        padding: '26px 0 64px',
        position: 'relative',
        zIndex: 1,
      }}
    >
      <div className="tl-container">
        <section
          style={{
            backgroundColor: '#261E1A',
            border: '1.5px solid #918276',
            borderRadius: '8px',
            padding: '18px 20px',
            marginBottom: '22px',
          }}
        >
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
              <Bike size={24} color="#F5B942" aria-hidden="true" />
              <div>
                <span
                  className="tl-mono"
                  style={{ fontSize: '11px', fontWeight: 700, color: '#C9BFB3' }}
                >
                  DARK ESPRESSO DISPATCH DESK · EPOCH FENCING &amp; GPS TELEMETRY
                </span>
                <h1
                  className="tl-display"
                  style={{ margin: 0, fontSize: '28px', fontWeight: 900, color: '#FFFDF9' }}
                >
                  Delivery Rider Console
                </h1>
              </div>
            </div>

            {riders.length > 0 && (
              <div
                role="group"
                aria-label="Select active rider identity"
                style={{ display: 'flex', gap: '8px' }}
              >
                {riders.map((r, idx) => {
                  const active = idx === selectedRiderIdx;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedRiderIdx(idx);
                        setExpiredError(null);
                      }}
                      className="tl-mono"
                      style={{
                        padding: '7px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: active ? '1.5px solid #F5B942' : '1.5px solid #918276',
                        backgroundColor: active ? '#F5B942' : '#312722',
                        color: active ? '#1C1613' : '#FAF5EC',
                      }}
                    >
                      Rider {idx + 1} ({r.id.slice(0, 6)})
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <OrderStepRail
            status={activeOrder.status}
            reason={activeOrder.reason}
            surface="espresso"
          />

          {statusError && (
            <div
              role="alert"
              style={{
                marginTop: '12px',
                padding: '10px 12px',
                border: '1px solid #FF6E52',
                backgroundColor: '#312722',
                color: '#FF6E52',
                fontSize: '13px',
              }}
            >
              {statusError}
            </div>
          )}
        </section>

        <div className="tl-split-customer">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <section
              style={{
                backgroundColor: '#261E1A',
                border: '1.5px solid #918276',
                borderRadius: '8px',
                padding: '18px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '12px',
                }}
              >
                <h2 className="tl-display" style={{ margin: 0, fontSize: '20px', color: '#FFFDF9' }}>
                  Dispatch Offers ({offers.length})
                </h2>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <svg width="60" height="60" viewBox="0 0 60 60" aria-label={`Offer window ${countdownSec} seconds`}>
                    <circle cx="30" cy="30" r="26" fill="none" stroke="#312722" strokeWidth="4" />
                    <circle
                      cx="30"
                      cy="30"
                      r="26"
                      fill="none"
                      stroke="#F5B942"
                      strokeWidth="4"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      transform="rotate(-90 30 30)"
                    />
                    <text
                      x="30"
                      y="34"
                      textAnchor="middle"
                      fill="#FFFDF9"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {countdownSec}s
                    </text>
                  </svg>
                </div>
              </div>

              {expiredError && (
                <div
                  role="alert"
                  className="tl-mono"
                  style={{
                    marginBottom: '12px',
                    padding: '12px',
                    border: '1.5px solid #FF6E52',
                    backgroundColor: '#312722',
                    color: '#FF6E52',
                    fontSize: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>
                    OFFER_EXPIRED · current_epoch: {expiredError.current_epoch}
                  </span>
                </div>
              )}

              {offerMessage && (
                <div
                  className="tl-mono"
                  style={{
                    marginBottom: '12px',
                    padding: '10px 12px',
                    border: '1px solid #5EDB96',
                    backgroundColor: '#312722',
                    color: '#5EDB96',
                    fontSize: '12px',
                  }}
                >
                  {offerMessage}
                </div>
              )}

              {offers.length === 0 ? (
                <p className="tl-mono" style={{ color: '#C9BFB3', fontSize: '12px', margin: 0 }}>
                  No pending offers for {currentRider?.id ?? 'rider'}. Accept or mark order READY in Kitchen to trigger dispatch offers.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {offers.map((offer) => (
                    <div
                      key={offer.offer_id}
                      style={{
                        backgroundColor: '#312722',
                        border: '1px solid #918276',
                        padding: '12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <div className="tl-mono" style={{ fontSize: '12px' }}>
                        <div style={{ fontWeight: 700, color: '#FFFDF9' }}>
                          OFFER #{offer.offer_id.slice(0, 8)}
                        </div>
                        <div style={{ color: '#C9BFB3' }}>
                          ORDER #{offer.order_id.slice(0, 8)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="tl-btn tl-btn-saffron"
                        disabled={offerBusy}
                        onClick={() => void handleAcceptOffer(offer.offer_id)}
                      >
                        Accept Offer
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {meta?.deliveryNote && (
                <KitchenNoteBox
                  note={`Drop-off: ${meta.deliveryNote}`}
                  surface="espresso"
                />
              )}

              {activeOrder.status === 'DELIVERED' ? (
                <div
                  className="tl-mono"
                  style={{
                    marginTop: '18px',
                    padding: '14px',
                    border: '1.5px solid #5EDB96',
                    backgroundColor: '#1C1613',
                    color: '#5EDB96',
                    fontSize: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <strong>ORDER DELIVERED · DISPATCH COMPLETE</strong>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tl-btn tl-btn-saffron"
                      onClick={() => setPerspective('customer')}
                      style={{ flex: 1 }}
                    >
                      View Customer Proof Ledger
                    </button>
                    <button
                      type="button"
                      className="tl-btn"
                      onClick={returnToStorefront}
                      style={{
                        flex: 1,
                        backgroundColor: '#312722',
                        color: '#FAF5EC',
                        borderColor: '#918276',
                      }}
                    >
                      Start New Order
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    marginTop: '18px',
                    paddingTop: '14px',
                    borderTop: '1px solid #918276',
                    display: 'flex',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    className="tl-btn tl-btn-primary"
                    disabled={statusBusy || activeOrder.status !== 'READY'}
                    onClick={() => void handleRiderTransition('PICKED_UP')}
                    style={{ flex: 1 }}
                  >
                    CONFIRM PICK_UP
                  </button>
                  <button
                    type="button"
                    className="tl-btn tl-btn-saffron"
                    disabled={statusBusy || activeOrder.status !== 'PICKED_UP'}
                    onClick={() => void handleRiderTransition('DELIVERED')}
                    style={{ flex: 1 }}
                  >
                    CONFIRM DELIVERED
                  </button>
                </div>
              )}
            </section>
          </div>

          <section
            style={{
              backgroundColor: '#261E1A',
              border: '1.5px solid #918276',
              borderRadius: '8px',
              padding: '18px',
            }}
          >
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
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Radio size={18} color="#7CC4FA" aria-hidden="true" />
                <h2 className="tl-display" style={{ margin: 0, fontSize: '20px', color: '#FFFDF9' }}>
                  GPS Velocity Guard
                </h2>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="tl-btn"
                  onClick={() => void handleGpsPing(false)}
                  style={{
                    backgroundColor: '#312722',
                    color: '#FAF5EC',
                    borderColor: '#918276',
                    padding: '7px 11px',
                    fontSize: '12px',
                  }}
                >
                  <Navigation size={13} aria-hidden="true" />
                  Send GPS Ping
                </button>
                <button
                  type="button"
                  className="tl-btn"
                  onClick={() => void handleGpsPing(true)}
                  style={{
                    backgroundColor: '#312722',
                    color: '#FF6E52',
                    borderColor: '#FF6E52',
                    padding: '7px 11px',
                    fontSize: '12px',
                  }}
                >
                  <Zap size={13} aria-hidden="true" />
                  Test Spoof Spike
                </button>
              </div>
            </div>

            <svg
              viewBox="0 0 360 120"
              role="img"
              aria-label="Rider GPS velocity sparkline against 120 km/h threshold"
              style={{
                width: '100%',
                height: 'auto',
                backgroundColor: '#1C1613',
                border: '1px solid #918276',
                display: 'block',
              }}
            >
              <title>Rider GPS Velocity Telemetry</title>
              <desc>
                Plots speed_mps converted to km/h against the 120 km/h spoofing threshold.
              </desc>
              <line
                x1="12"
                y1={thresholdY}
                x2="348"
                y2={thresholdY}
                stroke="#F5B942"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <text
                x="344"
                y={Math.max(14, thresholdY - 5)}
                textAnchor="end"
                fill="#F5B942"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="700"
              >
                MAX 120 km/h
              </text>

              {telemetry.length > 1 && (
                <polyline
                  points={polylinePoints}
                  fill="none"
                  stroke="#7CC4FA"
                  strokeWidth="2"
                />
              )}

              {telemetry.map((pt, idx) => {
                const x =
                  telemetry.length <= 1
                    ? 180
                    : 18 + (idx / (telemetry.length - 1)) * 324;
                const y = scaleY(pt.speedKmh);
                return (
                  <g key={`${pt.recordedAtMs}-${idx}`}>
                    {pt.spikeRejected && (
                      <line
                        x1={x}
                        y1={y}
                        x2={x}
                        y2={thresholdY}
                        stroke="#FF7A66"
                        strokeWidth="1"
                        strokeDasharray="2 2"
                      />
                    )}
                    <circle
                      cx={x}
                      cy={y}
                      r={pt.spikeRejected ? 4.5 : 3.2}
                      fill={pt.spikeRejected ? '#FF7A66' : '#7CC4FA'}
                      stroke="#1C1613"
                      strokeWidth="1.5"
                    />
                  </g>
                );
              })}
            </svg>

            <div
              className="tl-mono"
              style={{
                display: 'flex',
                gap: '14px',
                flexWrap: 'wrap',
                fontSize: '11px',
                marginTop: '10px',
                color: '#C9BFB3',
              }}
            >
              <span style={{ color: '#7CC4FA' }}>● Accepted km/h</span>
              <span style={{ color: '#FF7A66' }}>● spike_rejected</span>
              <span style={{ color: '#F5B942' }}>--- MAX 120 km/h</span>
            </div>

            {telemetry.length > 0 && (
              <div style={{ marginTop: '12px', overflowX: 'auto' }}>
                <table
                  className="tl-mono"
                  style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid #918276', textAlign: 'left', color: '#C9BFB3' }}>
                      <th scope="col" style={{ padding: '5px 4px' }}>SPEED_MPS</th>
                      <th scope="col" style={{ padding: '5px 4px' }}>SPEED_KMH</th>
                      <th scope="col" style={{ padding: '5px 4px' }}>SPIKE_REJECTED</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...telemetry].reverse().slice(0, 5).map((pt, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #312722' }}>
                        <td style={{ padding: '5px 4px' }}>{pt.speedMps.toFixed(2)} m/s</td>
                        <td style={{ padding: '5px 4px', fontWeight: 700 }}>
                          {pt.speedKmh.toFixed(1)} km/h
                        </td>
                        <td
                          style={{
                            padding: '5px 4px',
                            color: pt.spikeRejected ? '#FF7A66' : '#5EDB96',
                            fontWeight: 700,
                          }}
                        >
                          {pt.spikeRejected ? 'TRUE (REJECTED)' : 'FALSE (OK)'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
