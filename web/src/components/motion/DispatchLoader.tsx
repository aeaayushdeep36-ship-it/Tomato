import { AnimatePresence, motion } from 'motion/react';
import type { DispatchPhase } from '../../store/orderStore';

interface DispatchLoaderProps {
  phase: DispatchPhase;
  errorMessage: string | null;
  onDismissError: () => void;
}

export function DispatchLoader({
  phase,
  errorMessage,
  onDismissError,
}: DispatchLoaderProps) {
  const isOpen = phase !== 'idle';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="status"
          aria-live="assertive"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 85,
            backgroundColor: 'rgba(28, 22, 19, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <motion.div
            initial={{ scale: 0.94, y: 12 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.96, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="tl-receipt-wrap"
            style={{ width: '100%', maxWidth: '420px' }}
          >
            <div className="tl-receipt-edge-top" aria-hidden="true" />
            <div className="tl-receipt" style={{ textAlign: 'center' }}>
              <div
                className="tl-mono"
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  letterSpacing: '0.12em',
                  color: '#59483D',
                  textTransform: 'uppercase',
                  marginBottom: '10px',
                }}
              >
                TOMATO LIVE DISPATCH LEDGER
              </div>

              {phase === 'error' ? (
                <>
                  <h2
                    className="tl-display"
                    style={{
                      margin: '0 0 8px',
                      fontSize: '24px',
                      color: '#C93118',
                    }}
                  >
                    Dispatch Interrupted
                  </h2>
                  <p
                    style={{
                      margin: '0 0 18px',
                      fontSize: '14px',
                      color: '#3B2E26',
                    }}
                  >
                    {errorMessage ?? 'Unable to reach dispatch worker.'}
                  </p>
                  <button
                    type="button"
                    className="tl-btn tl-btn-espresso"
                    onClick={onDismissError}
                  >
                    Return to Bag
                  </button>
                </>
              ) : phase === 'stamped' ? (
                <motion.div
                  initial={{ scale: 1.35, rotate: -9, opacity: 0 }}
                  animate={{ scale: 1, rotate: -3, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                  style={{
                    display: 'inline-block',
                    border: '2.5px solid #245434',
                    backgroundColor: '#E9F3EC',
                    color: '#245434',
                    padding: '12px 20px',
                    margin: '12px 0',
                  }}
                >
                  <div
                    className="tl-display"
                    style={{ fontSize: '24px', fontWeight: 900, letterSpacing: '0.04em' }}
                  >
                    SENT TO KITCHEN
                  </div>
                  <div className="tl-mono" style={{ fontSize: '11px', fontWeight: 600 }}>
                    01/05 PLACED · SSE TELEMETRY ARMED
                  </div>
                </motion.div>
              ) : (
                <>
                  <h2
                    className="tl-display"
                    style={{
                      margin: '0 0 8px',
                      fontSize: '26px',
                      fontWeight: 900,
                      color: '#1C1613',
                    }}
                  >
                    {phase === 'provisioning'
                      ? 'Assigning Kitchen & Riders'
                      : 'Stamping Order Ticket'}
                  </h2>
                  <p
                    className="tl-mono"
                    style={{
                      margin: '0 0 18px',
                      fontSize: '12px',
                      color: '#59483D',
                    }}
                  >
                    {phase === 'provisioning'
                      ? 'POST /api/eval/actors -> JWT credentials'
                      : 'POST /api/orders -> Idempotency-Key guard'}
                  </p>
                  <div
                    style={{
                      height: '6px',
                      width: '100%',
                      backgroundColor: '#F2EAE0',
                      border: '1px solid #1C1613',
                      overflow: 'hidden',
                    }}
                  >
                    <motion.div
                      initial={{ x: '-100%' }}
                      animate={{ x: '100%' }}
                      transition={{
                        repeat: Infinity,
                        duration: 0.9,
                        ease: 'linear',
                      }}
                      style={{
                        height: '100%',
                        width: '45%',
                        backgroundColor: '#C93118',
                      }}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="tl-receipt-edge-bottom" aria-hidden="true" />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
