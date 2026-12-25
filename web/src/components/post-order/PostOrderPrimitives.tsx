import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { ORDER_FSM_STEPS, type OrderStatus } from '../../types';

/* 1. Canonical 5-State FSM Step Rail */
interface OrderStepRailProps {
  status: OrderStatus;
  reason?: string | null;
  surface?: 'paper' | 'espresso';
}

export function OrderStepRail({
  status,
  reason,
  surface = 'paper',
}: OrderStepRailProps) {
  const isDark = surface === 'espresso';
  const activeIdx = ORDER_FSM_STEPS.findIndex((s) => s.status === status);
  const isCancelled = status === 'CANCELLED';

  return (
    <div>
      <ol
        aria-label="Order lifecycle"
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
          gap: '8px',
        }}
      >
        {ORDER_FSM_STEPS.map((step, idx) => {
          const isCurrent = !isCancelled && idx === activeIdx;
          const isDone = !isCancelled && activeIdx > idx;

          const bg = isCurrent
            ? '#C93118'
            : isDone
            ? isDark
              ? '#261E1A'
              : '#E9F3EC'
            : isDark
            ? '#261E1A'
            : '#FAF5EC';

          const fg = isCurrent
            ? '#FFFDF9'
            : isDone
            ? isDark
              ? '#5EDB96'
              : '#245434'
            : isDark
            ? '#C9BFB3'
            : '#59483D';

          const border = isCurrent
            ? '#1C1613'
            : isDone
            ? isDark
              ? '#5EDB96'
              : '#245434'
            : isDark
            ? '#918276'
            : '#C9BEB0';

          return (
            <li
              key={step.status}
              aria-current={isCurrent ? 'step' : undefined}
              data-state={isDone ? 'done' : isCurrent ? 'active' : 'pending'}
              className="tl-mono"
              style={{
                border: `1.5px solid ${border}`,
                backgroundColor: bg,
                color: fg,
                padding: '8px 6px',
                borderRadius: '2px',
                fontSize: '11px',
                fontWeight: isCurrent || isDone ? 700 : 500,
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
              }}
            >
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>{step.index}</span>
                {isDone && <Check size={12} strokeWidth={3} aria-hidden="true" />}
              </span>
              <span
                style={{
                  fontSize: '10px',
                  letterSpacing: '0.03em',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>

      {isCancelled && (
        <div
          role="alert"
          style={{
            marginTop: '10px',
            padding: '10px 12px',
            border: '1.5px solid #C93118',
            backgroundColor: isDark ? '#261E1A' : '#FFFDF9',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <span
            className="tl-mono"
            style={{
              backgroundColor: '#C93118',
              color: '#FFFDF9',
              padding: '3px 8px',
              fontSize: '11px',
              fontWeight: 700,
            }}
          >
            CANCELLED
          </span>
          <span
            style={{
              fontSize: '13px',
              color: isDark ? '#FAF5EC' : '#1C1613',
            }}
          >
            {reason?.trim() ? reason : 'Order cancelled before completion.'}
          </span>
        </div>
      )}
    </div>
  );
}

/* 2. KitchenNoteBox — Full 1.5px dashed border + inverted "KITCHEN NOTE" stamp */
interface KitchenNoteBoxProps {
  note?: string | null;
  surface?: 'paper' | 'espresso';
}

export function KitchenNoteBox({
  note,
  surface = 'paper',
}: KitchenNoteBoxProps) {
  if (!note || !note.trim()) return null;
  const isDark = surface === 'espresso';

  return (
    <aside
      aria-label="Kitchen note"
      style={{
        position: 'relative',
        border: isDark ? '1.5px dashed #FF6E52' : '1.5px dashed #C93118',
        backgroundColor: isDark ? '#261E1A' : '#FAF5EC',
        padding: '16px 14px 12px',
        borderRadius: '2px',
        marginTop: '12px',
      }}
    >
      <span
        className="tl-mono"
        style={{
          position: 'absolute',
          top: '-10px',
          left: '10px',
          backgroundColor: '#C93118',
          color: '#FFFDF9',
          fontSize: '10px',
          fontWeight: 700,
          letterSpacing: '0.08em',
          lineHeight: 1,
          padding: '4px 8px',
          textTransform: 'uppercase',
        }}
      >
        KITCHEN NOTE
      </span>
      <p
        style={{
          margin: 0,
          fontSize: '13px',
          lineHeight: 1.45,
          color: isDark ? '#FAF5EC' : '#1C1613',
        }}
      >
        {note}
      </p>
    </aside>
  );
}

/* 3. Mechanical 1ch AsciiTicker */
const TICKER_FRAMES = ['|', '/', '-', '\\'] as const;

interface AsciiTickerProps {
  active: boolean;
  intervalMs?: number;
}

export function AsciiTicker({ active, intervalMs = 120 }: AsciiTickerProps) {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      setIdx((prev) => (prev + 1) % TICKER_FRAMES.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [active, intervalMs]);

  if (!active) return null;

  return (
    <span
      aria-hidden="true"
      className="tl-mono"
      style={{
        display: 'inline-block',
        width: '1ch',
        minWidth: '1ch',
        maxWidth: '1ch',
        textAlign: 'center',
        lineHeight: 1,
        overflow: 'hidden',
        fontWeight: 700,
      }}
    >
      {TICKER_FRAMES[idx]}
    </span>
  );
}
