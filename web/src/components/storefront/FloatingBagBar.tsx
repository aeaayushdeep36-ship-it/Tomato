import { ArrowRight, ShoppingBag } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { KITCHENS, formatInr } from '../../data/catalog';
import { useOrderStore } from '../../store/orderStore';
import { SpringDigit } from '../motion/SpringDigit';

export function FloatingBagBar() {
  const { bag, bagKitchenId, activeOrder, isBagOpen, openBag } = useOrderStore();
  const count = bag.reduce((sum, item) => sum + item.qty, 0);
  const subtotal = bag.reduce(
    (sum, item) => sum + item.unitPriceInr * item.qty,
    0
  );
  const kitchen = KITCHENS.find((k) => k.id === bagKitchenId);
  const visible = !activeOrder && !isBagOpen && count > 0;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ y: 90, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 90, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          style={{
            position: 'fixed',
            bottom: '20px',
            left: '50%',
            x: '-50%',
            zIndex: 50,
            width: 'calc(100% - 32px)',
            maxWidth: '540px',
          }}
        >
          <button
            type="button"
            onClick={openBag}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '13px 18px',
              backgroundColor: '#1C1613',
              color: '#FFFDF9',
              border: '2px solid #1C1613',
              boxShadow: '4px 5px 0 #C93118',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span
                style={{
                  backgroundColor: '#E59F10',
                  color: '#1C1613',
                  padding: '5px 9px',
                  fontWeight: 700,
                  fontSize: '13px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
                className="tl-mono"
              >
                <ShoppingBag size={14} aria-hidden="true" />
                <SpringDigit value={count} />
              </span>
              <div>
                <div
                  className="tl-display"
                  style={{ fontSize: '16px', fontWeight: 900, lineHeight: 1.1 }}
                >
                  {formatInr(subtotal)}
                </div>
                <div
                  className="tl-mono"
                  style={{ fontSize: '11px', color: '#C9BFB3' }}
                >
                  {kitchen?.name ?? 'Active Mumbai Kitchen'}
                </div>
              </div>
            </div>
            <span
              className="tl-mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: '#C93118',
                color: '#FFFDF9',
                padding: '7px 12px',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              View Bag
              <ArrowRight size={14} aria-hidden="true" />
            </span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
