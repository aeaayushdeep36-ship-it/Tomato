import { Minus, Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SpringDigit } from './SpringDigit';

interface AddStepperProps {
  qty: number;
  dishName: string;
  onAdd: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
}

export function AddStepper({
  qty,
  dishName,
  onAdd,
  onIncrement,
  onDecrement,
}: AddStepperProps) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {qty === 0 ? (
        <motion.button
          key="add-btn"
          type="button"
          className="tl-btn tl-btn-primary"
          aria-label={`Add ${dishName} to bag`}
          onClick={onAdd}
          initial={{ scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.92, opacity: 0 }}
          transition={{ duration: 0.14 }}
          style={{ padding: '8px 14px', fontSize: '13px' }}
        >
          <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
          Add
        </motion.button>
      ) : (
        <motion.div
          key="stepper"
          initial={{ scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.92, opacity: 0 }}
          transition={{ duration: 0.14 }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            border: '1.5px solid #1C1613',
            borderRadius: '2px',
            backgroundColor: '#1C1613',
            color: '#FFFDF9',
            boxShadow: '2px 3px 0 #1C1613',
          }}
        >
          <button
            type="button"
            aria-label={`Decrease quantity of ${dishName}`}
            onClick={onDecrement}
            style={{
              background: 'transparent',
              border: 0,
              color: '#FFFDF9',
              padding: '7px 9px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <Minus size={14} strokeWidth={2.5} aria-hidden="true" />
          </button>
          <span
            style={{
              minWidth: '28px',
              textAlign: 'center',
              fontWeight: 700,
              fontSize: '13px',
            }}
          >
            <SpringDigit value={qty} />
          </span>
          <button
            type="button"
            aria-label={`Increase quantity of ${dishName}`}
            onClick={onIncrement}
            style={{
              background: 'transparent',
              border: 0,
              color: '#FFFDF9',
              padding: '7px 9px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
