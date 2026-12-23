export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const DELIVERY_FEE_BASE_INR = 29;
export const DELIVERY_FEE_FREE_ABOVE_INR = 499;
export const GST_RATE = 0.05;
export const AVG_TRAVEL_MINUTES_PER_KM = 3.2;
export const BASE_HANDOFF_MINUTES = 4;
export const MAX_TRAVEL_MINUTES = 40;

export const ORDER_STATUS_FLOW = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export type OrderStatus = (typeof ORDER_STATUS_FLOW)[number] | "CANCELLED";

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: "MG Road, Indiranagar, Bengaluru" },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: "Bandra West, Mumbai" },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: "Jubilee Hills, Hyderabad" },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: "Koregaon Park, Pune" },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: "T. Nagar, Chennai" },
};

export const SUPPORTED_CITIES = Object.keys(CITY_COORDS);

export const SUPPORTED_DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type DietType = (typeof SUPPORTED_DIETS)[number];

export const KNOWN_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;
export type AllergenType = (typeof KNOWN_ALLERGENS)[number];

export const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  paneer: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};
