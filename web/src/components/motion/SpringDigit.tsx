import { AnimatePresence, motion } from 'motion/react';

interface SpringDigitProps {
  value: number;
  className?: string;
}

export function SpringDigit({ value, className }: SpringDigitProps) {
  return (
    <span
      className={`tl-mono ${className ?? ''}`}
      style={{
        display: 'inline-flex',
        position: 'relative',
        overflow: 'hidden',
        height: '1.2em',
        lineHeight: '1.2em',
        verticalAlign: 'middle',
        minWidth: '1ch',
        justifyContent: 'center',
      }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ y: '75%', opacity: 0 }}
          animate={{ y: '0%', opacity: 1 }}
          exit={{ y: '-75%', opacity: 0 }}
          transition={{ type: 'spring', stiffness: 460, damping: 32 }}
          style={{ display: 'inline-block' }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
