import type { DishItem, Kitchen, LatLng, Neighborhood } from '../types';

export const MUMBAI_NEIGHBORHOODS: Neighborhood[] = [
  {
    id: 'bandra-west',
    label: 'Bandra West',
    area: 'Pali Hill & Carter Rd',
    coords: { lat: 19.0672, lng: 72.8258 },
    deliveryLandmark: '16th Road, Pali Hill, Bandra West',
  },
  {
    id: 'lower-parel',
    label: 'Lower Parel',
    area: 'Kamala Mills & Worli',
    coords: { lat: 19.0074, lng: 72.8336 },
    deliveryLandmark: 'One World Center, Lower Parel',
  },
  {
    id: 'andheri-west',
    label: 'Andheri West',
    area: 'Lokhandwala & Versova',
    coords: { lat: 19.1312, lng: 72.8342 },
    deliveryLandmark: 'Link Road, Andheri West',
  },
  {
    id: 'kandivali-east',
    label: 'Kandivali East',
    area: 'Thakur Village & Lokhandwala',
    coords: { lat: 19.2138, lng: 72.8744 },
    deliveryLandmark: 'Thakur Village, Kandivali East',
  },
];

export const KITCHENS: Kitchen[] = [
  {
    id: 'k_hearth',
    name: 'Wood-Fired Hearth',
    tagline: '48-hour fermented Neapolitan pies & charred crusts',
    neighborhood: 'Bandra West',
    cuisine: 'Artisanal Pizza & Pasta',
    rating: 4.9,
    basePrepMin: 16,
    coords: { lat: 19.0576, lng: 72.8297 },
    accentTag: 'BANDRA WEST · OVEN 450°C',
  },
  {
    id: 'k_coastal',
    name: 'Coastal Spice House',
    tagline: 'Kundapur ghee roasts, Malvani gravies & dum biryani',
    neighborhood: 'Lower Parel',
    cuisine: 'Konkan & Coastal',
    rating: 4.8,
    basePrepMin: 18,
    coords: { lat: 18.9953, lng: 72.8300 },
    accentTag: 'LOWER PAREL · COPPER HANDI',
  },
  {
    id: 'k_smash',
    name: 'Smash & Sourdough Deli',
    tagline: 'Lacy-edge smash patties, blistered sourdough & fries',
    neighborhood: 'Andheri West',
    cuisine: 'Burgers & Deli',
    rating: 4.8,
    basePrepMin: 13,
    coords: { lat: 19.1190, lng: 72.8470 },
    accentTag: 'ANDHERI WEST · FLAT-TOP',
  },
  {
    id: 'k_chai',
    name: 'Artisanal Chai & Cold Brew Bar',
    tagline: 'Single-estate Chikmagalur cold brew & kadak chai',
    neighborhood: 'Kandivali East',
    cuisine: 'Brews & Patisserie',
    rating: 4.9,
    basePrepMin: 8,
    coords: { lat: 19.2046, lng: 72.8725 },
    accentTag: 'KANDIVALI EAST · SMALL BATCH',
  },
];

const PHOTO_PIZZA = 'https://images.unsplash.com/photo-1594007654729-407eedc4be65';
const PHOTO_BURGER = 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd';
const PHOTO_SPREAD = 'https://images.unsplash.com/photo-1504674900247-0877df9cc836';
const PHOTO_SPICED = 'https://images.unsplash.com/photo-1600891964599-f61ba0e24092';
const PHOTO_PASTA = 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601';
const PHOTO_BOWL = 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c';
const PHOTO_FEAST = 'https://images.unsplash.com/photo-1543353071-c953d88f7033';
const PHOTO_BREW = 'https://images.unsplash.com/photo-1534778101976-62847782c213';

export const DISHES: DishItem[] = [
  {
    id: 'd_margherita',
    kitchenId: 'k_hearth',
    name: 'Heirloom Burrata Margherita',
    subtitle: 'San Marzano crush, fresh burrata, torn basil, cold-pressed EVOO',
    category: 'Wood-Fired',
    moods: ['comfort'],
    isVeg: true,
    priceInr: 495,
    prepMinutes: 15,
    rating: 4.9,
    badge: 'HOUSE ICON',
    imageUrl: PHOTO_PIZZA,
    spiceLevels: ['Mild', 'Chili Oil Drizzle', 'Hot Calabrian'],
    addOns: [
      { id: 'ao_burrata', label: 'Extra Burrata', priceInr: 120 },
      { id: 'ao_truffle', label: 'Black Truffle Oil', priceInr: 95 },
    ],
  },
  {
    id: 'd_diavola',
    kitchenId: 'k_hearth',
    name: 'Smoked Pepperoni & Hot Honey Pie',
    subtitle: 'Charred sourdough cornicione, smoked pepperoni, wildflower hot honey',
    category: 'Wood-Fired',
    moods: ['spicy', 'crispy'],
    isVeg: false,
    priceInr: 585,
    prepMinutes: 16,
    rating: 4.9,
    badge: 'CHEF PICK',
    imageUrl: PHOTO_FEAST,
    spiceLevels: ['Medium', 'Spicy', 'Extra Hot Honey'],
    addOns: [
      { id: 'ao_jalapeno', label: 'Pickled Jalapenos', priceInr: 55 },
      { id: 'ao_garlicdip', label: 'Roasted Garlic Dip', priceInr: 65 },
    ],
  },
  {
    id: 'd_pesto_pasta',
    kitchenId: 'k_hearth',
    name: 'Genovese Basil Pesto Rigatoni',
    subtitle: 'Bronze-die rigatoni, toasted pine nuts, 24-month Parmigiano',
    category: 'Wood-Fired',
    moods: ['comfort'],
    isVeg: true,
    priceInr: 445,
    prepMinutes: 14,
    rating: 4.8,
    imageUrl: PHOTO_PASTA,
    spiceLevels: ['Mild', 'Cracked Pepper', 'Chili Flakes'],
    addOns: [
      { id: 'ao_focaccia', label: 'Warm Rosemary Focaccia', priceInr: 90 },
      { id: 'ao_olives', label: 'Kalamata Olives', priceInr: 60 },
    ],
  },
  {
    id: 'd_hearth_bowl',
    kitchenId: 'k_hearth',
    name: 'Charred Zucchini & Ricotta Grain Bowl',
    subtitle: 'Wood-roasted zucchini, whipped lemon ricotta, herbed farro',
    category: 'Bowls',
    moods: ['comfort'],
    isVeg: true,
    priceInr: 395,
    prepMinutes: 12,
    rating: 4.7,
    imageUrl: PHOTO_BOWL,
    spiceLevels: ['Mild', 'Herb Chili'],
    addOns: [
      { id: 'ao_avocado', label: 'Hass Avocado', priceInr: 110 },
      { id: 'ao_seeds', label: 'Toasted Pumpkin Seeds', priceInr: 45 },
    ],
  },
  {
    id: 'd_ghee_roast',
    kitchenId: 'k_coastal',
    name: 'Kundapur Ghee Roast Chicken',
    subtitle: 'Byadgi chili paste, clarified A2 ghee, crisp curry leaves, lacy appam',
    category: 'Coastal',
    moods: ['spicy'],
    isVeg: false,
    priceInr: 525,
    prepMinutes: 18,
    rating: 4.9,
    badge: 'BESTSELLER',
    imageUrl: PHOTO_SPICED,
    spiceLevels: ['Medium', 'Spicy', 'Byadgi Fire'],
    addOns: [
      { id: 'ao_appam', label: 'Extra Appam (2 pcs)', priceInr: 85 },
      { id: 'ao_solkadhi', label: 'Chilled Sol Kadhi', priceInr: 95 },
    ],
  },
  {
    id: 'd_dum_biryani',
    kitchenId: 'k_coastal',
    name: 'Malabar Smoked Dum Biryani',
    subtitle: 'Jeerakasala rice, saffron milk, caramelized shallots, burani raita',
    category: 'Coastal',
    moods: ['comfort', 'spicy'],
    isVeg: false,
    priceInr: 485,
    prepMinutes: 20,
    rating: 4.9,
    badge: 'SLOW DUM',
    imageUrl: PHOTO_SPREAD,
    spiceLevels: ['Mild', 'Medium', 'Spicy'],
    addOns: [
      { id: 'ao_raita', label: 'Extra Burani Raita', priceInr: 55 },
      { id: 'ao_egg', label: 'Spiced Roast Egg', priceInr: 60 },
    ],
  },
  {
    id: 'd_veg_handi',
    kitchenId: 'k_coastal',
    name: 'Konkan Jackfruit & Cashew Handi',
    subtitle: 'Tender jackfruit simmered in roasted coconut & kokum gravy',
    category: 'Coastal',
    moods: ['comfort', 'spicy'],
    isVeg: true,
    priceInr: 415,
    prepMinutes: 17,
    rating: 4.8,
    imageUrl: PHOTO_BOWL,
    spiceLevels: ['Mild', 'Medium', 'Konkan Hot'],
    addOns: [
      { id: 'ao_neerdosa', label: 'Neer Dosa (3 pcs)', priceInr: 80 },
      { id: 'ao_rice', label: 'Steamed Red Matta Rice', priceInr: 95 },
    ],
  },
  {
    id: 'd_coastal_platter',
    kitchenId: 'k_coastal',
    name: 'Karwar Rava-Crusted Thali Bowl',
    subtitle: 'Crisp semolina-crusted paneer, coconut chutney, pickled shallots',
    category: 'Coastal',
    moods: ['crispy'],
    isVeg: true,
    priceInr: 385,
    prepMinutes: 15,
    rating: 4.7,
    imageUrl: PHOTO_FEAST,
    spiceLevels: ['Mild', 'Medium', 'Spicy'],
    addOns: [{ id: 'ao_papad', label: 'Roasted Pepper Papad', priceInr: 40 }],
  },
  {
    id: 'd_double_smash',
    kitchenId: 'k_smash',
    name: 'Double-Lace Truffle Smash Burger',
    subtitle: 'Twin seared patties, aged cheddar, house pickles, potato brioche',
    category: 'Burgers',
    moods: ['crispy', 'comfort'],
    isVeg: false,
    priceInr: 465,
    prepMinutes: 13,
    rating: 4.9,
    badge: 'HOUSE ICON',
    imageUrl: PHOTO_BURGER,
    spiceLevels: ['Classic', 'Chipotle Glaze', 'Ghost Pepper Mayo'],
    addOns: [
      { id: 'ao_cheese', label: 'Double Aged Cheddar', priceInr: 75 },
      { id: 'ao_onions', label: 'Crispy Shallot Strings', priceInr: 55 },
    ],
  },
  {
    id: 'd_sourdough_melt',
    kitchenId: 'k_smash',
    name: 'Blistered Sourdough Three-Cheese Melt',
    subtitle: 'Gruyere, sharp cheddar, caramelized onion jam on country sourdough',
    category: 'Deli',
    moods: ['comfort', 'crispy'],
    isVeg: true,
    priceInr: 355,
    prepMinutes: 11,
    rating: 4.8,
    imageUrl: PHOTO_PIZZA,
    spiceLevels: ['Mild', 'Jalapeno Relish'],
    addOns: [
      { id: 'ao_tomatosoup', label: 'Roasted Tomato Dip Cup', priceInr: 85 },
    ],
  },
  {
    id: 'd_truffle_fries',
    kitchenId: 'k_smash',
    name: 'Twice-Fried Rosemary & Parmesan Fries',
    subtitle: 'Hand-cut skin-on potatoes, flaky sea salt, smoked garlic aioli',
    category: 'Sides',
    moods: ['crispy'],
    isVeg: true,
    priceInr: 245,
    prepMinutes: 9,
    rating: 4.8,
    imageUrl: PHOTO_SPREAD,
    spiceLevels: ['Classic Sea Salt', 'Peri-Peri Dust'],
    addOns: [{ id: 'ao_aioli', label: 'Extra Smoked Aioli', priceInr: 45 }],
  },
  {
    id: 'd_deli_board',
    kitchenId: 'k_smash',
    name: 'Smoked Peri-Peri Chicken Tartine',
    subtitle: 'Open-faced toasted sourdough, charred chicken, whipped feta',
    category: 'Deli',
    moods: ['spicy', 'crispy'],
    isVeg: false,
    priceInr: 425,
    prepMinutes: 14,
    rating: 4.7,
    imageUrl: PHOTO_SPICED,
    spiceLevels: ['Medium', 'Spicy'],
    addOns: [{ id: 'ao_pickles', label: 'House Dill Pickles', priceInr: 40 }],
  },
  {
    id: 'd_cold_brew',
    kitchenId: 'k_chai',
    name: '18-Hour Chikmagalur Cold Brew',
    subtitle: 'Single-estate Arabica steeped 18 hours, cacao nibs & orange peel',
    category: 'Brews',
    moods: ['brew'],
    isVeg: true,
    priceInr: 235,
    prepMinutes: 6,
    rating: 4.9,
    badge: 'SMALL BATCH',
    imageUrl: PHOTO_BREW,
    spiceLevels: ['Unsweetened', 'Jaggery Syrup', 'Oat Milk Splash'],
    addOns: [{ id: 'ao_shot', label: 'Extra Espresso Shot', priceInr: 65 }],
  },
  {
    id: 'd_kadak_chai',
    kitchenId: 'k_chai',
    name: 'Assam Kadak Ginger & Cardamom Flask',
    subtitle: 'Crushed green elaichi, fresh ginger root, served in 350ml thermal flask',
    category: 'Brews',
    moods: ['brew', 'comfort'],
    isVeg: true,
    priceInr: 195,
    prepMinutes: 8,
    rating: 4.9,
    badge: 'MUMBAI CLASSIC',
    imageUrl: PHOTO_BREW,
    spiceLevels: ['Regular Sugar', 'Less Sugar', 'Jaggery'],
    addOns: [{ id: 'ao_bunmaska', label: 'Warm Bun Maska', priceInr: 75 }],
  },
  {
    id: 'd_tiramisu',
    kitchenId: 'k_chai',
    name: 'Espresso Mascarpone Tiramisu',
    subtitle: 'Savoiardi soaked in dark roast espresso, Valrhona cocoa dusting',
    category: 'Patisserie',
    moods: ['brew', 'comfort'],
    isVeg: true,
    priceInr: 325,
    prepMinutes: 7,
    rating: 4.9,
    imageUrl: PHOTO_FEAST,
    spiceLevels: ['Classic Cocoa', 'Extra Espresso Soak'],
    addOns: [
      { id: 'ao_hazelnut', label: 'Roasted Hazelnut Crunch', priceInr: 55 },
    ],
  },
  {
    id: 'd_hibiscus_cooler',
    kitchenId: 'k_chai',
    name: 'Kokum & Hibiscus Botanical Cooler',
    subtitle: 'Cold-steeped hibiscus petals, Ratnagiri kokum, sparkling lime',
    category: 'Brews',
    moods: ['brew'],
    isVeg: true,
    priceInr: 215,
    prepMinutes: 5,
    rating: 4.8,
    imageUrl: PHOTO_BOWL,
    spiceLevels: ['Light Ice', 'Extra Tangy'],
    addOns: [{ id: 'ao_mint', label: 'Muddled Fresh Mint', priceInr: 30 }],
  },
];

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimateDeliveryMinutes(kitchen: Kitchen, userCoords: LatLng): number {
  const distKm = haversineKm(kitchen.coords, userCoords);
  const travelMin = Math.round(distKm * 3.2 + 5);
  return Math.max(15, kitchen.basePrepMin + travelMin);
}

export function encodeCustomizedItemName(
  baseName: string,
  spiceLevel?: string,
  addOnLabels: string[] = []
): string {
  const parts: string[] = [];
  if (spiceLevel && spiceLevel.trim().length > 0) {
    parts.push(spiceLevel.trim());
  }
  const sortedAddOns = [...addOnLabels].sort((a, b) => a.localeCompare(b));
  for (const label of sortedAddOns) {
    parts.push(`+${label}`);
  }
  return parts.length > 0 ? `${baseName} (${parts.join(', ')})` : baseName;
}

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}
