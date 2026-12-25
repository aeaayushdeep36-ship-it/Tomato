import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatInr } from '../../data/catalog';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useOrderStore } from '../../store/orderStore';
import { DietMark } from './DietMark';

export function DishCustomizationModal() {
  const { customizingDish, closeCustomizeModal, requestAddToBag } =
    useOrderStore();
  const dialogRef = useRef<HTMLDivElement>(null);

  const [spiceLevel, setSpiceLevel] = useState<string>('');
  const [selectedAddOns, setSelectedAddOns] = useState<string[]>([]);
  const [kitchenNote, setKitchenNote] = useState('');

  useEffect(() => {
    if (customizingDish) {
      setSpiceLevel(customizingDish.spiceLevels[0] ?? '');
      setSelectedAddOns([]);
      setKitchenNote('');
    }
  }, [customizingDish]);

  useFocusTrap(dialogRef, Boolean(customizingDish), closeCustomizeModal);

  const addOnExtra = customizingDish
    ? customizingDish.addOns
        .filter((a) => selectedAddOns.includes(a.id))
        .reduce((sum, a) => sum + a.priceInr, 0)
    : 0;

  const toggleAddOn = (id: string) => {
    setSelectedAddOns((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirm = () => {
    if (!customizingDish) return;
    const addOnLabels = customizingDish.addOns
      .filter((a) => selectedAddOns.includes(a.id))
      .map((a) => a.label);
    requestAddToBag({
      dish: customizingDish,
      spiceLevel: spiceLevel || undefined,
      addOnLabels,
      addOnExtraInr: addOnExtra,
      kitchenNote: kitchenNote.trim() || undefined,
    });
  };

  return (
    <AnimatePresence>
      {customizingDish && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={closeCustomizeModal}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 70,
            backgroundColor: 'rgba(28, 22, 19, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tl-customize-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            initial={{ y: 20, scale: 0.97, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 12, scale: 0.97, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="tl-receipt-wrap"
            style={{ width: '100%', maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="tl-receipt-edge-top" aria-hidden="true" />
            <div className="tl-receipt">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                  marginBottom: '14px',
                }}
              >
                <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                  <div
                    className="tl-plate-cutout"
                    style={{ width: '68px', height: '68px', flexShrink: 0 }}
                  >
                    <img
                      src={customizingDish.imageUrl}
                      alt={customizingDish.name}
                    />
                  </div>
                  <div>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        marginBottom: '4px',
                      }}
                    >
                      <DietMark isVeg={customizingDish.isVeg} />
                      <span
                        className="tl-mono"
                        style={{ fontSize: '11px', color: '#59483D' }}
                      >
                        {customizingDish.category.toUpperCase()} · {customizingDish.prepMinutes} MIN
                      </span>
                    </div>
                    <h2
                      id="tl-customize-title"
                      className="tl-display"
                      style={{ margin: 0, fontSize: '21px', fontWeight: 900 }}
                    >
                      {customizingDish.name}
                    </h2>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeCustomizeModal}
                  aria-label="Close customization dialog"
                  style={{
                    border: '1.5px solid #1C1613',
                    backgroundColor: '#FAF5EC',
                    color: '#1C1613',
                    width: '32px',
                    height: '32px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <hr className="tl-double-rule" />

              {customizingDish.spiceLevels.length > 0 && (
                <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0' }}>
                  <legend
                    className="tl-mono"
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      color: '#59483D',
                      textTransform: 'uppercase',
                      marginBottom: '8px',
                    }}
                  >
                    Preparation / Heat Level
                  </legend>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {customizingDish.spiceLevels.map((level) => {
                      const active = spiceLevel === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          className="tl-tab"
                          aria-pressed={active}
                          onClick={() => setSpiceLevel(level)}
                        >
                          {level}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {customizingDish.addOns.length > 0 && (
                <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0' }}>
                  <legend
                    className="tl-mono"
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      color: '#59483D',
                      textTransform: 'uppercase',
                      marginBottom: '8px',
                    }}
                  >
                    Optional Accompaniments
                  </legend>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {customizingDish.addOns.map((ao) => {
                      const checked = selectedAddOns.includes(ao.id);
                      return (
                        <label
                          key={ao.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '9px 12px',
                            border: '1.5px solid #1C1613',
                            backgroundColor: checked ? '#FEF5DE' : '#FAF5EC',
                            cursor: 'pointer',
                            fontSize: '14px',
                            fontWeight: 600,
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAddOn(ao.id)}
                            />
                            {ao.label}
                          </span>
                          <span className="tl-mono" style={{ fontSize: '13px' }}>
                            +{formatInr(ao.priceInr)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              <div style={{ marginTop: '16px' }}>
                <label
                  htmlFor="tl-kitchen-note-input"
                  className="tl-mono"
                  style={{
                    display: 'block',
                    fontSize: '11px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    color: '#59483D',
                    textTransform: 'uppercase',
                    marginBottom: '6px',
                  }}
                >
                  Kitchen Note (Printed on KDS Ticket)
                </label>
                <textarea
                  id="tl-kitchen-note-input"
                  rows={2}
                  maxLength={140}
                  value={kitchenNote}
                  onChange={(e) => setKitchenNote(e.target.value)}
                  placeholder="e.g., Extra crisp crust, pack chili oil on the side"
                  style={{
                    width: '100%',
                    padding: '9px 11px',
                    border: '1.5px solid #1C1613',
                    backgroundColor: '#FAF5EC',
                    color: '#1C1613',
                    fontSize: '14px',
                    resize: 'vertical',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: '18px',
                  paddingTop: '14px',
                  borderTop: '1.5px dashed #1C1613',
                }}
              >
                <div>
                  <span
                    className="tl-mono"
                    style={{ display: 'block', fontSize: '11px', color: '#59483D' }}
                  >
                    ITEM TOTAL
                  </span>
                  <span
                    className="tl-display tl-mono"
                    style={{ fontSize: '22px', fontWeight: 900 }}
                  >
                    {formatInr(customizingDish.priceInr + addOnExtra)}
                  </span>
                </div>
                <button
                  type="button"
                  className="tl-btn tl-btn-primary"
                  onClick={handleConfirm}
                >
                  Add to Bag
                </button>
              </div>
            </div>
            <div className="tl-receipt-edge-bottom" aria-hidden="true" />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
