import { useEffect, useRef, useState } from 'react';
import {
  Bike,
  Check,
  ChefHat,
  ChevronDown,
  MapPin,
  PlusCircle,
  ShoppingBag,
  User,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { MUMBAI_NEIGHBORHOODS } from '../data/catalog';
import { useOrderStore } from '../store/orderStore';
import type { OrderStatus, PerspectiveRole } from '../types';
import { SpringDigit } from './motion/SpringDigit';

const PERSPECTIVES: {
  role: PerspectiveRole;
  label: string;
  subtitle: string;
  Icon: typeof User;
}[] = [
  {
    role: 'customer',
    label: 'Customer',
    subtitle: 'Live map, proof ledger & Ask Tomato AI',
    Icon: User,
  },
  {
    role: 'kitchen',
    label: 'Kitchen',
    subtitle: '3-lane KDS board (PLACED · ACCEPTED · READY)',
    Icon: ChefHat,
  },
  {
    role: 'rider',
    label: 'Delivery Rider',
    subtitle: 'Dark espresso dispatch desk & GPS telemetry',
    Icon: Bike,
  },
];

function nextActionForRole(
  role: PerspectiveRole,
  status: OrderStatus
): string | null {
  if (role === 'kitchen' && status === 'PLACED') return 'NEXT: ACCEPT';
  if (role === 'kitchen' && status === 'ACCEPTED') return 'NEXT: READY';
  if (role === 'rider' && status === 'READY') return 'NEXT: PICK UP';
  if (role === 'rider' && status === 'PICKED_UP') return 'NEXT: DELIVER';
  return null;
}

export function Header() {
  const {
    selectedNeighborhoodId,
    setNeighborhood,
    bag,
    openBag,
    activeOrder,
    activePerspective,
    setPerspective,
    returnToStorefront,
  } = useOrderStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const bagCount = bag.reduce((sum, item) => sum + item.qty, 0);
  const currentPerspective =
    PERSPECTIVES.find((p) => p.role === activePerspective) ?? PERSPECTIVES[0];
  const isDarkHeader = Boolean(activeOrder && activePerspective === 'rider');

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        backgroundColor: isDarkHeader ? '#1C1613' : '#FAF5EC',
        color: isDarkHeader ? '#FFFDF9' : '#1C1613',
        borderBottom: isDarkHeader
          ? '1.5px solid #918276'
          : '1.5px solid #1C1613',
      }}
    >
      <div
        className="tl-container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '14px',
          minHeight: '68px',
          flexWrap: 'wrap',
          paddingTop: '10px',
          paddingBottom: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button
            type="button"
            onClick={() => {
              if (activeOrder) setPerspective('customer');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '10px',
              background: 'transparent',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              color: 'inherit',
            }}
          >
            <span
              style={{
                width: '34px',
                height: '34px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#C93118',
                border: '1.5px solid #1C1613',
                boxShadow: '2px 2px 0 #1C1613',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="13" r="7.5" fill="#FFFDF9" />
                <path
                  d="M12 4.2C11.1 6.4 9.7 6.9 7.8 6.7C9.4 8.1 10.7 8.1 12 7.4C13.3 8.1 14.6 8.1 16.2 6.7C14.3 6.9 12.9 6.4 12 4.2Z"
                  fill="#245434"
                />
              </svg>
            </span>
            <span style={{ textAlign: 'left' }}>
              <span
                className="tl-display"
                style={{
                  display: 'block',
                  fontSize: '21px',
                  fontWeight: 900,
                  lineHeight: 1,
                }}
              >
                Tomato Live
              </span>
              <span
                className="tl-mono"
                style={{
                  display: 'block',
                  fontSize: '10px',
                  letterSpacing: '0.1em',
                  color: isDarkHeader ? '#C9BFB3' : '#59483D',
                  textTransform: 'uppercase',
                  marginTop: '2px',
                }}
              >
                Mumbai Dispatch
              </span>
            </span>
          </button>

          {!activeOrder && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: '#FFFDF9',
                border: '1.5px solid #1C1613',
                borderRadius: '2px',
                padding: '6px 10px',
                fontSize: '13px',
                fontWeight: 700,
              }}
            >
              <MapPin size={14} color="#C93118" aria-hidden="true" />
              <span className="tl-mono" style={{ fontSize: '11px', color: '#59483D' }}>
                DELIVER TO
              </span>
              <select
                aria-label="Select Mumbai delivery neighborhood"
                value={selectedNeighborhoodId}
                onChange={(e) => setNeighborhood(e.target.value)}
                style={{
                  border: 0,
                  background: 'transparent',
                  fontWeight: 700,
                  fontSize: '13px',
                  color: '#1C1613',
                  cursor: 'pointer',
                }}
              >
                {MUMBAI_NEIGHBORHOODS.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label} ({n.area})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {!activeOrder ? (
          <button
            type="button"
            className="tl-btn tl-btn-espresso"
            onClick={openBag}
            aria-label={`Open bag with ${bagCount} items`}
          >
            <ShoppingBag size={16} aria-hidden="true" />
            <span>Bag</span>
            <span
              style={{
                backgroundColor: bagCount > 0 ? '#E59F10' : '#312722',
                color: bagCount > 0 ? '#1C1613' : '#FFFDF9',
                padding: '2px 7px',
                borderRadius: '2px',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              <SpringDigit value={bagCount} />
            </span>
          </button>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              className="tl-mono"
              style={{
                fontSize: '12px',
                fontWeight: 700,
                padding: '6px 10px',
                border: isDarkHeader ? '1px solid #918276' : '1.5px solid #1C1613',
                backgroundColor: isDarkHeader ? '#261E1A' : '#FFFDF9',
                color: isDarkHeader ? '#FAF5EC' : '#1C1613',
              }}
            >
              ORDER #{activeOrder.id.slice(0, 8).toUpperCase()} · {activeOrder.status}
            </span>

            <div ref={menuRef} style={{ position: 'relative' }}>
              <button
                ref={triggerRef}
                type="button"
                className="tl-btn tl-btn-saffron"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-controls="tl-perspective-menu"
                onClick={() => setMenuOpen((v) => !v)}
              >
                <currentPerspective.Icon size={16} aria-hidden="true" />
                <span>Perspective: {currentPerspective.label}</span>
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  style={{
                    transform: menuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 160ms ease',
                  }}
                />
              </button>

              <AnimatePresence>
                {menuOpen && (
                  <motion.div
                    id="tl-perspective-menu"
                    role="menu"
                    aria-label="Switch live order perspective"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: 'calc(100% + 8px)',
                      width: '300px',
                      backgroundColor: '#FFFDF9',
                      color: '#1C1613',
                      border: '1.5px solid #1C1613',
                      boxShadow: '4px 5px 0 #1C1613',
                      padding: '6px',
                      zIndex: 60,
                    }}
                  >
                    <div
                      className="tl-mono"
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        letterSpacing: '0.1em',
                        color: '#59483D',
                        padding: '6px 8px 8px',
                        borderBottom: '1px solid #E8DDD0',
                        textTransform: 'uppercase',
                      }}
                    >
                      Isolated Role Windows
                    </div>
                    {PERSPECTIVES.map(({ role, label, subtitle, Icon }) => {
                      const checked = activePerspective === role;
                      const nextTag = nextActionForRole(role, activeOrder.status);
                      return (
                        <button
                          key={role}
                          type="button"
                          role="menuitemradio"
                          aria-checked={checked}
                          onClick={() => {
                            setPerspective(role);
                            setMenuOpen(false);
                          }}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '10px 8px',
                            marginTop: '4px',
                            border: checked
                              ? '1.5px solid #1C1613'
                              : '1.5px solid transparent',
                            backgroundColor: checked ? '#FAF5EC' : 'transparent',
                            color: '#1C1613',
                            cursor: 'pointer',
                          }}
                        >
                          <span style={{ display: 'flex', gap: '9px' }}>
                            <Icon
                              size={16}
                              style={{ marginTop: '2px', flexShrink: 0 }}
                              aria-hidden="true"
                            />
                            <span>
                              <span
                                style={{
                                  display: 'block',
                                  fontWeight: 700,
                                  fontSize: '14px',
                                }}
                              >
                                {label}
                              </span>
                              <span
                                style={{
                                  display: 'block',
                                  fontSize: '12px',
                                  color: '#59483D',
                                  marginTop: '2px',
                                }}
                              >
                                {subtitle}
                              </span>
                              {nextTag && (
                                <span
                                  className="tl-mono"
                                  style={{
                                    display: 'inline-block',
                                    marginTop: '5px',
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    backgroundColor: '#C93118',
                                    color: '#FFFDF9',
                                    padding: '2px 6px',
                                  }}
                                >
                                  {nextTag}
                                </span>
                              )}
                            </span>
                          </span>
                          {checked && (
                            <Check
                              size={16}
                              color="#245434"
                              style={{ flexShrink: 0, marginTop: '2px' }}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              className="tl-btn"
              onClick={returnToStorefront}
              style={{
                backgroundColor: isDarkHeader ? '#261E1A' : '#FFFDF9',
                color: isDarkHeader ? '#FFFDF9' : '#1C1613',
                borderColor: isDarkHeader ? '#918276' : '#1C1613',
              }}
            >
              <PlusCircle size={15} aria-hidden="true" />
              <span>New Order</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
