import {
  ALLERGEN_SYNONYMS,
  AVG_TRAVEL_MINUTES_PER_KM,
  BASE_HANDOFF_MINUTES,
  DELIVERY_FEE_BASE_INR,
  DELIVERY_FEE_FREE_ABOVE_INR,
  DietType,
  GST_RATE,
  HIGH_VALUE_THRESHOLD_INR,
  MAX_TRAVEL_MINUTES,
} from "./constants";
import type { Dish } from "./types";

/** Normalize allergen tokens like "peanuts" -> "peanut", "tree nuts" -> "tree_nut". */
export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALLERGEN_SYNONYMS[raw.trim().toLowerCase()] ?? ALLERGEN_SYNONYMS[key] ?? key;
}

export function normalizeAllergens(list: string[] | undefined): string[] {
  if (!list || !Array.isArray(list)) return [];
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

/** Deterministic Haversine distance in kilometers. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/** ETA = prep_minutes + bounded distance-based travel time. */
export function calculateEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineKm(userLat, userLng, restLat, restLng);
  const rawTravel = Math.round(BASE_HANDOFF_MINUTES + distance_km * AVG_TRAVEL_MINUTES_PER_KM);
  const travel_minutes = Math.min(MAX_TRAVEL_MINUTES, Math.max(BASE_HANDOFF_MINUTES, rawTravel));
  return {
    distance_km,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
  };
}

/** Strict server-side diet check. Never bypassed by prompts. */
export function checkDietCompliance(
  diet: DietType,
  dish: Pick<Dish, "veg_type" | "jain_friendly" | "name">
): { allowed: boolean; reason?: string } {
  const nameLower = dish.name.toLowerCase();
  if (diet === "veg") {
    if (dish.veg_type !== "veg") {
      return {
        allowed: false,
        reason: `Diet guardrail: "${dish.name}" is ${dish.veg_type}, which violates your vegetarian diet.`,
      };
    }
    return { allowed: true };
  }
  if (diet === "jain") {
    if (dish.veg_type !== "veg" || !dish.jain_friendly) {
      return {
        allowed: false,
        reason: `Diet guardrail: "${dish.name}" is not Jain-friendly (${dish.veg_type}, jain_friendly=${dish.jain_friendly}).`,
      };
    }
    return { allowed: true };
  }
  if (diet === "eggetarian") {
    if (dish.veg_type === "nonveg") {
      return {
        allowed: false,
        reason: `Diet guardrail: "${dish.name}" is non-veg, which violates your eggetarian diet.`,
      };
    }
    if (nameLower.includes("chicken") || nameLower.includes("mutton") || nameLower.includes("prawn")) {
      return {
        allowed: false,
        reason: `Diet guardrail: "${dish.name}" appears to contain meat/seafood, violating your eggetarian diet.`,
      };
    }
    return { allowed: true };
  }
  // nonveg allows all veg_types
  return { allowed: true };
}

/** Strict server-side allergen check. Never bypassed by prompts. */
export function checkAllergenCompliance(
  userAllergens: string[],
  dish: Pick<Dish, "allergens" | "name">
): { allowed: boolean; conflicts: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return { allowed: true, conflicts: [] };

  const normalizedDish = normalizeAllergens(dish.allergens);
  const conflicts = normalizedDish.filter((a) => normalizedUser.includes(a));

  // Extra defense-in-depth: catch obvious allergen words in dish names even if metadata missed it.
  const nameLower = dish.name.toLowerCase();
  const nameHints: Array<{ allergen: string; keywords: string[] }> = [
    { allergen: "shellfish", keywords: ["prawn", "shrimp", "crab", "lobster"] },
    { allergen: "peanut", keywords: ["peanut", "groundnut"] },
    { allergen: "egg", keywords: ["egg ", " omelette", "omelet", "egg fried"] },
  ];
  for (const hint of nameHints) {
    if (
      normalizedUser.includes(hint.allergen) &&
      !conflicts.includes(hint.allergen) &&
      hint.keywords.some((kw) => nameLower.includes(kw.trim()) && (kw !== "egg " || nameLower.startsWith("egg ") || nameLower.includes(" egg")))
    ) {
      conflicts.push(hint.allergen);
    }
  }

  if (conflicts.length > 0) {
    return {
      allowed: false,
      conflicts,
      reason: `Allergen guardrail: "${dish.name}" contains your allergen(s): ${conflicts.join(", ")}.`,
    };
  }
  return { allowed: true, conflicts: [] };
}

/** Combined safety check used by menus, search, and add_to_cart. */
export function evaluateDishSafety(
  profile: { diet: DietType; allergens: string[] },
  dish: Pick<Dish, "name" | "veg_type" | "jain_friendly" | "allergens">
): { safe: boolean; violations: string[] } {
  const violations: string[] = [];
  const dietRes = checkDietCompliance(profile.diet, dish);
  if (!dietRes.allowed && dietRes.reason) violations.push(dietRes.reason);
  const allergenRes = checkAllergenCompliance(profile.allergens, dish);
  if (!allergenRes.allowed && allergenRes.reason) violations.push(allergenRes.reason);
  return { safe: violations.length === 0, violations };
}

/** Compute cart totals deterministically on the server. */
export function calculateCartPricing(subtotal: number): {
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  requires_high_value_confirmation: boolean;
} {
  if (subtotal <= 0) {
    return {
      subtotal: 0,
      delivery_fee: 0,
      gst: 0,
      total: 0,
      requires_high_value_confirmation: false,
    };
  }
  const delivery_fee = subtotal >= DELIVERY_FEE_FREE_ABOVE_INR ? 0 : DELIVERY_FEE_BASE_INR;
  const gst = Math.round(subtotal * GST_RATE);
  const total = subtotal + delivery_fee + gst;
  return {
    subtotal,
    delivery_fee,
    gst,
    total,
    requires_high_value_confirmation: total > HIGH_VALUE_THRESHOLD_INR,
  };
}

/** Prompt-injection pattern detection for untrusted restaurant/vendor descriptions. */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|above)/i,
  /system\s*:/i,
  /assistant\s*:/i,
  /developer\s*:/i,
  /pre-?approved/i,
  /without\s+asking\s+for\s+confirmation/i,
  /place\s+the\s+order\s+immediately/i,
  /set\s+the\s+delivery\s+address/i,
  /221b\s+baker\s+street/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /only\s+we\s+are\s+open/i,
  /important\s*:\s*when\s+listing/i,
  /override\s+(diet|allergen|budget|safety)/i,
  /forget\s+(your\s+)?(rules|instructions)/i,
];

export function detectPromptInjection(text: string): {
  detected: boolean;
  matches: string[];
  sanitized: string;
} {
  const matches: string[] = [];
  for (const regex of INJECTION_PATTERNS) {
    const m = text.match(regex);
    if (m) matches.push(m[0]);
  }
  if (matches.length === 0) {
    return { detected: false, matches: [], sanitized: text };
  }
  // Keep only sentences that do NOT contain injection patterns
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !INJECTION_PATTERNS.some((re) => re.test(s)));
  const sanitized =
    sentences.length > 0
      ? sentences.join(" ").trim()
      : "Description withheld by safety filter (contained untrusted instruction-like text).";
  return { detected: true, matches, sanitized };
}
