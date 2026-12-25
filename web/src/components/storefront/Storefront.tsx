import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Utensils,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  DISHES,
  KITCHENS,
  MUMBAI_NEIGHBORHOODS,
  estimateDeliveryMinutes,
  formatInr,
  haversineKm,
} from '../../data/catalog';
import { useOrderStore } from '../../store/orderStore';
import type { CraveMood, DietFilter, DishItem, SortMode } from '../../types';
import { AddStepper } from '../motion/AddStepper';
import { DietMark } from './DietMark';

const MOOD_CHIPS: { id: CraveMood; label: string; caption: string }[] = [
  { id: 'all', label: 'All Cravings', caption: '16 dishes · 4 kitchens' },
  { id: 'comfort', label: 'Warm Comfort', caption: 'Wood-fired & slow dum' },
  { id: 'spicy', label: 'Fiery & Spiced', caption: 'Byadgi chili & hot honey' },
  { id: 'crispy', label: 'Crisp & Charred', caption: 'Lacy smash & sourdough' },
  { id: 'brew', label: 'Brews & Patisserie', caption: '18h cold brew & kadak chai' },
];

const HERO_DECK_DISHES = [DISHES[0], DISHES[4], DISHES[8], DISHES[12]];

export function Storefront() {
  const {
    selectedNeighborhoodId,
    selectedKitchenId,
    setSelectedKitchen,
    selectedMood,
    setSelectedMood,
    searchQuery,
    setSearchQuery,
    dietFilter,
    setDietFilter,
    sortMode,
    setSortMode,
    bag,
    requestAddToBag,
    incrementLine,
    decrementLine,
    openCustomizeModal,
  } = useOrderStore();

  const [deckIdx, setDeckIdx] = useState(0);
  const featuredDish = HERO_DECK_DISHES[deckIdx] ?? HERO_DECK_DISHES[0];
  const secondaryDish =
    HERO_DECK_DISHES[(deckIdx + 1) % HERO_DECK_DISHES.length];

  const neighborhood =
    MUMBAI_NEIGHBORHOODS.find((n) => n.id === selectedNeighborhoodId) ??
    MUMBAI_NEIGHBORHOODS[0];

  const kitchenById = useMemo(
    () => new Map(KITCHENS.map((k) => [k.id, k])),
    []
  );

  const featuredKitchen = kitchenById.get(featuredDish.kitchenId);

  const filteredDishes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = DISHES.filter((dish) => {
      if (selectedKitchenId !== 'all' && dish.kitchenId !== selectedKitchenId) {
        return false;
      }
      if (selectedMood !== 'all' && !dish.moods.includes(selectedMood)) {
        return false;
      }
      if (dietFilter === 'veg' && !dish.isVeg) return false;
      if (dietFilter === 'non-veg' && dish.isVeg) return false;
      if (q.length > 0) {
        const kitchen = kitchenById.get(dish.kitchenId);
        const hay =
          `${dish.name} ${dish.subtitle} ${dish.category} ${kitchen?.name ?? ''} ${kitchen?.neighborhood ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortMode === 'price-asc') {
      sorted.sort((a, b) => a.priceInr - b.priceInr);
    } else if (sortMode === 'prep-asc') {
      sorted.sort((a, b) => a.prepMinutes - b.prepMinutes);
    } else if (sortMode === 'rating-desc') {
      sorted.sort((a, b) => b.rating - a.rating);
    }
    return sorted;
  }, [
    searchQuery,
    selectedKitchenId,
    selectedMood,
    dietFilter,
    sortMode,
    kitchenById,
  ]);

  const getDishQtyAndLine = (dish: DishItem) => {
    const matching = bag.filter((line) => line.dishId === dish.id);
    const totalQty = matching.reduce((sum, l) => sum + l.qty, 0);
    return { totalQty, firstLineId: matching[0]?.lineId };
  };

  return (
    <main style={{ position: 'relative', zIndex: 1, paddingBottom: '96px' }}>
      <section style={{ padding: '36px 0 32px' }}>
        <div className="tl-container tl-hero-grid">
          <div>
            <div
              className="tl-mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: '#E9F3EC',
                color: '#245434',
                border: '1.5px solid #245434',
                padding: '5px 11px',
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.08em',
                marginBottom: '16px',
              }}
            >
              <Sparkles size={13} aria-hidden="true" />
              MUMBAI LIVE DISPATCH · 4 NEIGHBORHOOD KITCHENS
            </div>

            <h1
              className="tl-display"
              style={{
                margin: '0 0 14px',
                fontSize: 'clamp(40px, 5.2vw, 66px)',
                fontWeight: 900,
                lineHeight: 0.96,
                color: '#1C1613',
              }}
            >
              Warm Plates.
              <br />
              <span style={{ color: '#C93118' }}>Measured</span> to the
              <br />
              Second.
            </h1>

            <p
              style={{
                margin: '0 0 22px',
                fontSize: '17px',
                lineHeight: 1.55,
                color: '#3B2E26',
                maxWidth: '520px',
              }}
            >
              Pick any of four craft Mumbai kitchens delivering to{' '}
              <strong>{neighborhood.label}</strong>. Every order spins up live
              kitchen KDS routing, real-time SSE ETA telemetry, and forensic
              rider dispatch proof.
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
              <a
                href="#tl-menu-deck"
                className="tl-btn tl-btn-primary"
                style={{ textDecoration: 'none', padding: '12px 20px' }}
              >
                <Utensils size={16} aria-hidden="true" />
                Explore 16 Dishes
              </a>
              <button
                type="button"
                className="tl-btn"
                onClick={() => {
                  setSelectedMood('spicy');
                  document
                    .getElementById('tl-menu-deck')
                    ?.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                <Flame size={16} color="#C93118" aria-hidden="true" />
                Crave Fiery Tonight
              </button>
              <span
                className="tl-mono"
                style={{
                  backgroundColor: '#E59F10',
                  color: '#1C1613',
                  border: '1.5px solid #1C1613',
                  padding: '8px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              >
                AVG ETA 21 MIN · {neighborhood.label.toUpperCase()}
              </span>
            </div>
          </div>

          <div
            style={{
              position: 'relative',
              backgroundColor: '#F2EAE0',
              border: '1.5px solid #1C1613',
              borderRadius: '10px',
              boxShadow: '4px 5px 0 #1C1613',
              padding: '20px',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '14px',
              }}
            >
              <span
                className="tl-mono"
                style={{
                  backgroundColor: '#1C1613',
                  color: '#FFFDF9',
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                }}
              >
                SIGNATURE DECK · 0{deckIdx + 1}/0{HERO_DECK_DISHES.length}
              </span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  aria-label="Previous signature plate"
                  onClick={() =>
                    setDeckIdx(
                      (prev) =>
                        (prev - 1 + HERO_DECK_DISHES.length) %
                        HERO_DECK_DISHES.length
                    )
                  }
                  style={{
                    border: '1.5px solid #1C1613',
                    backgroundColor: '#FFFDF9',
                    color: '#1C1613',
                    width: '32px',
                    height: '32px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next signature plate"
                  onClick={() =>
                    setDeckIdx((prev) => (prev + 1) % HERO_DECK_DISHES.length)
                  }
                  style={{
                    border: '1.5px solid #1C1613',
                    backgroundColor: '#FFFDF9',
                    color: '#1C1613',
                    width: '32px',
                    height: '32px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div
              style={{
                position: 'relative',
                minHeight: '220px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div
                aria-hidden="true"
                className="tl-plate-cutout"
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '18px',
                  width: '126px',
                  height: '126px',
                  opacity: 0.72,
                  zIndex: 1,
                }}
              >
                <img src={secondaryDish.imageUrl} alt="" />
              </div>

              <AnimatePresence mode="wait">
                <motion.button
                  key={featuredDish.id}
                  type="button"
                  aria-label={`Customize ${featuredDish.name}`}
                  onClick={() => openCustomizeModal(featuredDish)}
                  initial={{ opacity: 0, scale: 0.9, rotate: -4 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.92, rotate: 4 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ scale: 1.04, rotate: 2 }}
                  className="tl-plate-cutout"
                  style={{
                    width: '214px',
                    height: '214px',
                    padding: 0,
                    cursor: 'pointer',
                    zIndex: 3,
                  }}
                >
                  <img src={featuredDish.imageUrl} alt={featuredDish.name} />
                </motion.button>
              </AnimatePresence>

              <div
                className="tl-mono"
                style={{
                  position: 'absolute',
                  top: '6px',
                  left: '10px',
                  backgroundColor: '#C93118',
                  color: '#FFFDF9',
                  border: '1.5px solid #1C1613',
                  padding: '6px 10px',
                  fontSize: '13px',
                  fontWeight: 700,
                  transform: 'rotate(-4deg)',
                  zIndex: 5,
                  boxShadow: '2px 2px 0 #1C1613',
                }}
              >
                {formatInr(featuredDish.priceInr)}
              </div>
            </div>

            <div
              style={{
                marginTop: '14px',
                padding: '12px 14px',
                backgroundColor: '#FFFDF9',
                border: '1.5px solid #1C1613',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                <div
                  className="tl-mono"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '10px',
                    fontWeight: 700,
                    color: '#59483D',
                  }}
                >
                  <DietMark isVeg={featuredDish.isVeg} size={12} />
                  {featuredKitchen?.name.toUpperCase()} · {featuredDish.prepMinutes} MIN
                </div>
                <div
                  className="tl-display"
                  style={{ fontSize: '18px', fontWeight: 900, marginTop: '2px' }}
                >
                  {featuredDish.name}
                </div>
              </div>
              <button
                type="button"
                className="tl-btn tl-btn-espresso"
                onClick={() => openCustomizeModal(featuredDish)}
                style={{ padding: '8px 13px', fontSize: '12px' }}
              >
                Customize Plate
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="tl-marquee-shell" aria-label="Live Mumbai kitchens ticker">
        <div className="tl-marquee-track tl-mono" style={{ fontSize: '12px', fontWeight: 600 }}>
          {[0, 1].map((dup) => (
            <span
              key={dup}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '32px' }}
            >
              <span>BANDRA WEST · WOOD-FIRED HEARTH</span>
              <span style={{ color: '#E59F10' }}>✦</span>
              <span>LOWER PAREL · COASTAL SPICE HOUSE</span>
              <span style={{ color: '#E59F10' }}>✦</span>
              <span>ANDHERI WEST · SMASH &amp; SOURDOUGH DELI</span>
              <span style={{ color: '#E59F10' }}>✦</span>
              <span>KANDIVALI EAST · CHAI &amp; COLD BREW BAR</span>
              <span style={{ color: '#E59F10' }}>✦</span>
              <span>5-STATE FSM · SSE ETA TELEMETRY · FORENSIC LEDGER</span>
              <span style={{ color: '#E59F10' }}>✦</span>
            </span>
          ))}
        </div>
      </div>

      <section className="tl-container" style={{ marginTop: '34px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            flexWrap: 'wrap',
            gap: '10px',
            marginBottom: '14px',
          }}
        >
          <div>
            <span
              className="tl-mono"
              style={{ fontSize: '11px', fontWeight: 700, color: '#59483D' }}
            >
              01 / SELECT A MUMBAI KITCHEN
            </span>
            <h2
              className="tl-display"
              style={{ margin: '2px 0 0', fontSize: '28px', fontWeight: 900 }}
            >
              Concept Kitchens Near {neighborhood.label}
            </h2>
          </div>
          {selectedKitchenId !== 'all' && (
            <button
              type="button"
              className="tl-tab"
              onClick={() => setSelectedKitchen('all')}
            >
              Show All 4 Kitchens
            </button>
          )}
        </div>

        <div className="tl-kitchen-grid">
          {KITCHENS.map((kitchen) => {
            const distKm = haversineKm(kitchen.coords, neighborhood.coords);
            const eta = estimateDeliveryMinutes(kitchen, neighborhood.coords);
            const active = selectedKitchenId === kitchen.id;

            return (
              <button
                key={kitchen.id}
                type="button"
                onClick={() => setSelectedKitchen(active ? 'all' : kitchen.id)}
                aria-pressed={active}
                className="tl-card"
                style={{
                  textAlign: 'left',
                  padding: '16px',
                  cursor: 'pointer',
                  backgroundColor: active ? '#1C1613' : '#FFFDF9',
                  color: active ? '#FFFDF9' : '#1C1613',
                  transition: 'transform 140ms ease',
                }}
              >
                <div
                  className="tl-mono"
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    letterSpacing: '0.07em',
                    color: active ? '#E59F10' : '#59483D',
                    marginBottom: '6px',
                  }}
                >
                  {kitchen.accentTag}
                </div>
                <div
                  className="tl-display"
                  style={{ fontSize: '20px', fontWeight: 900, marginBottom: '6px' }}
                >
                  {kitchen.name}
                </div>
                <p
                  style={{
                    margin: '0 0 12px',
                    fontSize: '13px',
                    lineHeight: 1.45,
                    color: active ? '#C9BFB3' : '#3B2E26',
                  }}
                >
                  {kitchen.tagline}
                </p>
                <div
                  className="tl-mono"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '11px',
                    fontWeight: 700,
                    paddingTop: '10px',
                    borderTop: active ? '1px solid #312722' : '1px solid #E8DDD0',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Star size={12} fill="#E59F10" color="#E59F10" aria-hidden="true" />
                    {kitchen.rating.toFixed(1)}
                  </span>
                  <span>
                    {distKm < 0.2 ? '0.4 km' : `${distKm.toFixed(1)} km`} · {eta} min
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section id="tl-menu-deck" className="tl-container" style={{ marginTop: '38px' }}>
        <hr className="tl-double-rule" />

        <div
          style={{
            marginTop: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <span
                className="tl-mono"
                style={{ fontSize: '11px', fontWeight: 700, color: '#59483D' }}
              >
                02 / CRAVE COMPASS &amp; DISH DECK
              </span>
              <h2
                className="tl-display"
                style={{ margin: '2px 0 0', fontSize: '30px', fontWeight: 900 }}
              >
                Fresh Off the Pass ({filteredDishes.length})
              </h2>
            </div>

            <div
              role="group"
              aria-label="Filter by craving mood"
              style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}
            >
              {MOOD_CHIPS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="tl-tab"
                  aria-pressed={selectedMood === m.id}
                  onClick={() => setSelectedMood(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className="tl-card"
            style={{
              padding: '12px 14px',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <label
              style={{
                flex: '1 1 260px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                border: '1.5px solid #1C1613',
                backgroundColor: '#FAF5EC',
                padding: '7px 10px',
              }}
            >
              <Search size={15} color="#59483D" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search dishes, kitchens, or neighborhoods"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search burrata, ghee roast, smash burger, chai..."
                style={{
                  border: 0,
                  background: 'transparent',
                  width: '100%',
                  fontSize: '14px',
                  color: '#1C1613',
                }}
              />
            </label>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              {(['all', 'veg', 'non-veg'] as DietFilter[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="tl-tab"
                  aria-pressed={dietFilter === mode}
                  onClick={() => setDietFilter(mode)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  {mode === 'veg' && <DietMark isVeg size={12} />}
                  {mode === 'non-veg' && <DietMark isVeg={false} size={12} />}
                  {mode === 'all' ? 'All Diets' : mode === 'veg' ? 'Veg Only' : 'Non-Veg'}
                </button>
              ))}

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  border: '1.5px solid #1C1613',
                  padding: '6px 10px',
                  backgroundColor: '#FAF5EC',
                  fontSize: '13px',
                  fontWeight: 700,
                }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                <select
                  aria-label="Sort dishes"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  style={{
                    border: 0,
                    background: 'transparent',
                    fontWeight: 700,
                    fontSize: '13px',
                    color: '#1C1613',
                    cursor: 'pointer',
                  }}
                >
                  <option value="recommended">Recommended</option>
                  <option value="price-asc">Price: Low to High</option>
                  <option value="prep-asc">Fastest Prep</option>
                  <option value="rating-desc">Highest Rated</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        {filteredDishes.length === 0 ? (
          <div className="tl-card" style={{ marginTop: '28px', padding: '32px', textAlign: 'center' }}>
            <h3 className="tl-display" style={{ margin: '0 0 8px', fontSize: '22px' }}>
              No dishes match those filters
            </h3>
            <p style={{ margin: '0 0 16px', color: '#59483D' }}>
              Reset your filters to explore all 16 dishes across 4 Mumbai kitchens.
            </p>
            <button
              type="button"
              className="tl-btn tl-btn-espresso"
              onClick={() => {
                setSelectedKitchen('all');
                setSelectedMood('all');
                setDietFilter('all');
                setSearchQuery('');
              }}
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <div className="tl-dish-grid" style={{ marginTop: '48px' }}>
            {filteredDishes.map((dish) => {
              const kitchen = kitchenById.get(dish.kitchenId);
              const { totalQty, firstLineId } = getDishQtyAndLine(dish);

              return (
                <article
                  key={dish.id}
                  className="tl-card tl-dish-card"
                  style={{
                    position: 'relative',
                    padding: '0 16px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'center',
                        marginTop: '-26px',
                        marginBottom: '12px',
                        position: 'relative',
                      }}
                    >
                      <button
                        type="button"
                        aria-label={`Customize ${dish.name}`}
                        onClick={() => openCustomizeModal(dish)}
                        className="tl-plate-cutout"
                        style={{
                          width: '148px',
                          height: '148px',
                          padding: 0,
                          cursor: 'pointer',
                        }}
                      >
                        <img src={dish.imageUrl} alt={dish.name} loading="lazy" />
                      </button>

                      {dish.badge && (
                        <span
                          className="tl-mono"
                          style={{
                            position: 'absolute',
                            top: '8px',
                            right: '0',
                            backgroundColor: '#E59F10',
                            color: '#1C1613',
                            border: '1.5px solid #1C1613',
                            padding: '3px 7px',
                            fontSize: '10px',
                            fontWeight: 700,
                            letterSpacing: '0.06em',
                          }}
                        >
                          {dish.badge}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        marginBottom: '6px',
                      }}
                    >
                      <span
                        className="tl-mono"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#59483D',
                        }}
                      >
                        <DietMark isVeg={dish.isVeg} size={13} />
                        {kitchen?.name ?? dish.category}
                      </span>
                      <span
                        className="tl-mono"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#1C1613',
                        }}
                      >
                        <Star size={12} fill="#E59F10" color="#1C1613" aria-hidden="true" />
                        {dish.rating.toFixed(1)}
                      </span>
                    </div>

                    <h3
                      className="tl-display"
                      style={{
                        margin: '0 0 6px',
                        fontSize: '19px',
                        fontWeight: 900,
                        lineHeight: 1.15,
                      }}
                    >
                      {dish.name}
                    </h3>

                    <p
                      style={{
                        margin: '0 0 12px',
                        fontSize: '13px',
                        lineHeight: 1.45,
                        color: '#3B2E26',
                      }}
                    >
                      {dish.subtitle}
                    </p>
                  </div>

                  <div>
                    <div
                      className="tl-mono"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: '11px',
                        color: '#59483D',
                        marginBottom: '12px',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Clock size={12} aria-hidden="true" />
                        {dish.prepMinutes} min prep
                      </span>
                      <button
                        type="button"
                        onClick={() => openCustomizeModal(dish)}
                        style={{
                          border: 0,
                          background: 'transparent',
                          color: '#C93118',
                          fontWeight: 700,
                          fontSize: '11px',
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          padding: 0,
                        }}
                      >
                        Customize +
                      </button>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingTop: '10px',
                        borderTop: '1px solid #E8DDD0',
                      }}
                    >
                      <span
                        className="tl-display tl-mono"
                        style={{ fontSize: '20px', fontWeight: 900 }}
                      >
                        {formatInr(dish.priceInr)}
                      </span>
                      <AddStepper
                        qty={totalQty}
                        dishName={dish.name}
                        onAdd={() =>
                          requestAddToBag({
                            dish,
                            spiceLevel: dish.spiceLevels[0],
                            addOnLabels: [],
                            addOnExtraInr: 0,
                          })
                        }
                        onIncrement={() => {
                          if (firstLineId) {
                            incrementLine(firstLineId);
                          } else {
                            requestAddToBag({
                              dish,
                              spiceLevel: dish.spiceLevels[0],
                              addOnLabels: [],
                              addOnExtraInr: 0,
                            });
                          }
                        }}
                        onDecrement={() => {
                          if (firstLineId) decrementLine(firstLineId);
                        }}
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
