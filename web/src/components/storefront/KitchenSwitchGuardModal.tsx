import { useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { KITCHENS } from '../../data/catalog';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useOrderStore } from '../../store/orderStore';

export function KitchenSwitchGuardModal() {
  const {
    pendingSwitchRequest,
    bagKitchenId,
    confirmKitchenSwitch,
    cancelKitchenSwitch,
  } = useOrderStore();
  const boxRef = useRef<HTMLDivElement>(null);

  useFocusTrap(boxRef, Boolean(pendingSwitchRequest), cancelKitchenSwitch);

  const currentKitchen = KITCHENS.find((k) => k.id === bagKitchenId);
  const nextKitchen = pendingSwitchRequest
    ? KITCHENS.find((k) => k.id === pendingSwitchRequest.dish.kitchenId)
    : null;

  return (
    <AnimatePresence>
      {pendingSwitchRequest && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={cancelKitchenSwitch}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 75,
            backgroundColor: 'rgba(28, 22, 19, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <motion.div
            ref={boxRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tl-switch-kitchen-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            initial={{ scale: 0.95, y: 12 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 12 }}
            className="tl-card"
            style={{
              width: '100%',
              maxWidth: '430px',
              padding: '22px',
              backgroundColor: '#FFFDF9',
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: '#E59F10',
                color: '#1C1613',
                border: '1.5px solid #1C1613',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: 700,
                marginBottom: '12px',
              }}
              className="tl-mono"
            >
              <AlertTriangle size={14} aria-hidden="true" />
              SINGLE-KITCHEN DISPATCH GUARD
            </div>
            <h2
              id="tl-switch-kitchen-title"
              className="tl-display"
              style={{ margin: '0 0 8px', fontSize: '22px', fontWeight: 900 }}
            >
              Start a fresh bag from {nextKitchen?.name ?? 'this kitchen'}?
            </h2>
            <p
              style={{
                margin: '0 0 18px',
                fontSize: '14px',
                lineHeight: 1.5,
                color: '#3B2E26',
              }}
            >
              Your bag currently holds dishes from{' '}
              <strong>{currentKitchen?.name ?? 'another kitchen'}</strong>. Each
              Tomato Live order dispatches a dedicated rider from one Mumbai
              kitchen.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="tl-btn"
                onClick={cancelKitchenSwitch}
              >
                Keep Current Bag
              </button>
              <button
                type="button"
                className="tl-btn tl-btn-primary"
                onClick={confirmKitchenSwitch}
              >
                Replace Bag &amp; Add
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
