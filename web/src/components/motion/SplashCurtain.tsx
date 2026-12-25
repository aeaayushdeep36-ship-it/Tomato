import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

const SPLASH_KEY = 'tl_splash_seen_v2';

export function SplashCurtain() {
  const prefersReduced = useReducedMotion();
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(SPLASH_KEY) !== '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!visible) return;
    if (prefersReduced) {
      try {
        window.sessionStorage.setItem(SPLASH_KEY, '1');
      } catch {
        // ignore storage errors
      }
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(SPLASH_KEY, '1');
      } catch {
        // ignore
      }
      setVisible(false);
    }, 860);
    return () => window.clearTimeout(timer);
  }, [visible, prefersReduced]);

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      // ignore
    }
    setVisible(false);
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="dialog"
          aria-label="Tomato Live opening title"
          onClick={dismiss}
          initial={{ y: 0 }}
          exit={{ y: '-100%' }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            backgroundColor: '#1C1613',
            color: '#FAF5EC',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
            cursor: 'pointer',
            borderBottom: '3px solid #C93118',
          }}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '12px',
              padding: '10px 18px',
              border: '1.5px solid #FAF5EC',
              backgroundColor: '#C93118',
              color: '#FFFDF9',
            }}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="13" r="8" fill="#FFFDF9" />
              <path
                d="M12 4C11 6.5 9.5 7 7.5 6.8C9.2 8.2 10.6 8.3 12 7.5C13.4 8.3 14.8 8.2 16.5 6.8C14.5 7 13 6.5 12 4Z"
                fill="#245434"
              />
            </svg>
            <span
              className="tl-display"
              style={{ fontSize: '28px', fontWeight: 900, letterSpacing: '-0.03em' }}
            >
              TOMATO LIVE
            </span>
          </motion.div>
          <motion.p
            className="tl-mono"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12, duration: 0.24 }}
            style={{
              margin: 0,
              fontSize: '12px',
              letterSpacing: '0.14em',
              color: '#C9BFB3',
              textTransform: 'uppercase',
            }}
          >
            MUMBAI KITCHEN DISPATCH · CLICK ANYWHERE TO SKIP
          </motion.p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
