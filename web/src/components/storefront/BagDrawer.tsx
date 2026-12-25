import { useRef } from 'react';
import { ArrowRight, MapPin, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  KITCHENS,
  MUMBAI_NEIGHBORHOODS,
  estimateDeliveryMinutes,
  formatInr,
} from '../../data/catalog';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useOrderStore } from '../../store/orderStore';
import { SpringDigit } from '../motion/SpringDigit';
import { DietMark } from './DietMark';

export function BagDrawer() {
  const {
    isBagOpen,
    closeBag,
    bag,
    bagKitchenId,
    selectedNeighborhoodId,
    deliveryNote,
    setDeliveryNote,
    incrementLine,
    decrementLine,
    removeLine,
    placeOrder,
  } = useOrderStore();

  const drawerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(drawerRef, isBagOpen, closeBag);

  const kitchen = KITCHENS.find((k) => k.id === bagKitchenId);
  const neighborhood =
    MUMBAI_NEIGHBORHOODS.find((n) => n.id === selectedNeighborhoodId) ??
    MUMBAI_NEIGHBORHOODS[0];

  const subtotal = bag.reduce(
    (sum, item) => sum + item.unitPriceInr * item.qty,
    0
  );
  const etaMin = kitchen
    ? estimateDeliveryMinutes(kitchen, neighborhood.coords)
    : null;

  return (
    <AnimatePresence>
      {isBagOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={closeBag}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 65,
            backgroundColor: 'rgba(28, 22, 19, 0.45)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <motion.aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Order bag drawer"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 410, damping: 36 }}
            style={{
              width: '100%',
              maxWidth: '430px',
              height: '100%',
              backgroundColor: '#FAF5EC',
              borderLeft: '2px solid #1C1613',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '18px 20px',
                backgroundColor: '#FFFDF9',
                borderBottom: '1.5px solid #1C1613',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <h2
                  className="tl-display"
                  style={{ margin: 0, fontSize: '22px', fontWeight: 900 }}
                >
                  Your Order Bag
                </h2>
                <p
                  className="tl-mono"
                  style={{
                    margin: '2px 0 0',
                    fontSize: '11px',
                    color: '#59483D',
                  }}
                >
                  {kitchen
                    ? `${kitchen.name.toUpperCase()} · EST ${etaMin} MIN`
                    : 'SELECT ANY MUMBAI KITCHEN'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close bag drawer"
                onClick={closeBag}
                style={{
                  border: '1.5px solid #1C1613',
                  backgroundColor: '#FAF5EC',
                  color: '#1C1613',
                  width: '34px',
                  height: '34px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px' }}>
              {bag.length === 0 ? (
                <div
                  className="tl-card"
                  style={{
                    padding: '28px 20px',
                    textAlign: 'center',
                    marginTop: '24px',
                  }}
                >
                  <ShoppingBag
                    size={32}
                    color="#59483D"
                    style={{ marginBottom: '10px' }}
                    aria-hidden="true"
                  />
                  <h3
                    className="tl-display"
                    style={{ margin: '0 0 6px', fontSize: '20px' }}
                  >
                    Your bag is empty
                  </h3>
                  <p
                    style={{
                      margin: '0 0 18px',
                      fontSize: '14px',
                      color: '#59483D',
                      lineHeight: 1.5,
                    }}
                  >
                    Browse 4 live Mumbai kitchens and add fresh dishes to launch
                    real-time dispatch telemetry.
                  </p>
                  <button
                    type="button"
                    className="tl-btn tl-btn-primary"
                    onClick={closeBag}
                  >
                    Explore Mumbai Kitchens
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div
                    style={{
                      padding: '10px 12px',
                      backgroundColor: '#FFFDF9',
                      border: '1.5px solid #1C1613',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      fontSize: '13px',
                    }}
                  >
                    <MapPin size={16} color="#C93118" aria-hidden="true" />
                    <div>
                      <strong style={{ display: 'block' }}>
                        {neighborhood.label}
                      </strong>
                      <span style={{ color: '#59483D', fontSize: '12px' }}>
                        {neighborhood.deliveryLandmark}
                      </span>
                    </div>
                  </div>

                  {bag.map((line) => (
                    <div
                      key={line.lineId}
                      className="tl-card"
                      style={{
                        padding: '12px',
                        display: 'flex',
                        gap: '12px',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div
                        className="tl-plate-cutout"
                        style={{ width: '54px', height: '54px', flexShrink: 0 }}
                      >
                        <img src={line.imageUrl} alt={line.name} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <DietMark isVeg={line.isVeg} size={13} />
                          <strong style={{ fontSize: '14px' }}>{line.name}</strong>
                        </div>
                        {(line.spiceLevel || line.addOnLabels.length > 0) && (
                          <div
                            className="tl-mono"
                            style={{
                              fontSize: '11px',
                              color: '#59483D',
                              marginTop: '3px',
                            }}
                          >
                            {[
                              line.spiceLevel,
                              ...line.addOnLabels.map((a) => `+${a}`),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        {line.kitchenNote && (
                          <div
                            style={{
                              marginTop: '6px',
                              padding: '5px 8px',
                              border: '1px dashed #C93118',
                              backgroundColor: '#FAF5EC',
                              fontSize: '12px',
                              color: '#1C1613',
                            }}
                          >
                            <span
                              className="tl-mono"
                              style={{
                                fontSize: '10px',
                                fontWeight: 700,
                                color: '#C93118',
                                marginRight: '6px',
                              }}
                            >
                              NOTE:
                            </span>
                            {line.kitchenNote}
                          </div>
                        )}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginTop: '10px',
                          }}
                        >
                          <span
                            className="tl-mono"
                            style={{ fontWeight: 700, fontSize: '14px' }}
                          >
                            {formatInr(line.unitPriceInr * line.qty)}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                border: '1.5px solid #1C1613',
                                backgroundColor: '#FAF5EC',
                              }}
                            >
                              <button
                                type="button"
                                aria-label={`Decrease ${line.name}`}
                                onClick={() => decrementLine(line.lineId)}
                                style={{
                                  border: 0,
                                  background: 'transparent',
                                  padding: '4px 7px',
                                  cursor: 'pointer',
                                }}
                              >
                                <Minus size={13} aria-hidden="true" />
                              </button>
                              <span
                                style={{
                                  minWidth: '22px',
                                  textAlign: 'center',
                                  fontWeight: 700,
                                  fontSize: '13px',
                                }}
                              >
                                <SpringDigit value={line.qty} />
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase ${line.name}`}
                                onClick={() => incrementLine(line.lineId)}
                                style={{
                                  border: 0,
                                  background: 'transparent',
                                  padding: '4px 7px',
                                  cursor: 'pointer',
                                }}
                              >
                                <Plus size={13} aria-hidden="true" />
                              </button>
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove ${line.name}`}
                              onClick={() => removeLine(line.lineId)}
                              style={{
                                border: '1.5px solid #1C1613',
                                backgroundColor: '#FFFDF9',
                                padding: '5px',
                                cursor: 'pointer',
                              }}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}

                  <div>
                    <label
                      htmlFor="tl-delivery-note"
                      className="tl-mono"
                      style={{
                        display: 'block',
                        fontSize: '11px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        color: '#59483D',
                        marginBottom: '6px',
                      }}
                    >
                      RIDER DROP-OFF INSTRUCTION
                    </label>
                    <input
                      id="tl-delivery-note"
                      type="text"
                      maxLength={120}
                      value={deliveryNote}
                      onChange={(e) => setDeliveryNote(e.target.value)}
                      placeholder="e.g., Leave at security desk, do not ring bell"
                      style={{
                        width: '100%',
                        padding: '9px 11px',
                        border: '1.5px solid #1C1613',
                        backgroundColor: '#FFFDF9',
                        color: '#1C1613',
                        fontSize: '13px',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {bag.length > 0 && (
              <div
                style={{
                  padding: '16px 20px',
                  backgroundColor: '#FFFDF9',
                  borderTop: '1.5px solid #1C1613',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    marginBottom: '12px',
                  }}
                >
                  <span className="tl-mono" style={{ fontSize: '12px', color: '#59483D' }}>
                    ORDER TOTAL (LIVE DISPATCH)
                  </span>
                  <span
                    className="tl-display tl-mono"
                    style={{ fontSize: '24px', fontWeight: 900 }}
                  >
                    {formatInr(subtotal)}
                  </span>
                </div>
                <button
                  type="button"
                  className="tl-btn tl-btn-primary"
                  onClick={() => void placeOrder()}
                  style={{ width: '100%', padding: '13px 16px', fontSize: '15px' }}
                >
                  <span>Place Live Order</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
              </div>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
