import {
  AllergenId,
  CounterfactualRelaxation,
  Diet,
  Dish,
  FirewallFinding,
  RankingMode,
  Restaurant,
  SmartRankBreakdown,
  VegType,
} from './types.ts';
import { CITY_CENTERS } from './data/catalog.ts';

// Single source of truth for checkout and all-in agent feasibility.
export function deliveryFeePaise(subtotalPaise: number): number {
  return subtotalPaise === 0 || subtotalPaise >= 49900 ? 0 : 3500;
}

// 1. GENIE GUARDIAN — Deterministic dietary & allergen enforcement
export function isDietCompatible(diet: Diet, vegType: VegType, jainFriendly: boolean): { ok: boolean; reason?: string } {
  if (diet === 'nonveg') return { ok: true };
  if (diet === 'eggetarian') {
    if (vegType === 'nonveg') return { ok: false, reason: `Non-veg item blocked for eggetarian profile.` };
    return { ok: true };
  }
  if (diet === 'veg') {
    if (vegType !== 'veg') return { ok: false, reason: `${vegType === 'egg' ? 'Egg' : 'Non-veg'} item blocked for vegetarian profile.` };
    return { ok: true };
  }
  if (diet === 'jain') {
    if (vegType !== 'veg' || !jainFriendly) {
      return { ok: false, reason: `Dish is not certified Jain-friendly (contains root vegetables or non-veg).` };
    }
    return { ok: true };
  }
  return { ok: false, reason: 'Unsupported dietary restriction.' };
}

export function isAllergenSafe(
  declaredAllergens: AllergenId[],
  dishAllergens: AllergenId[],
  metadataStatus: 'known' | 'unknown'
): { ok: boolean; reason?: string; hits: AllergenId[] } {
  if (declaredAllergens.length === 0) {
    return { ok: true, hits: [] };
  }
  if (metadataStatus === 'unknown') {
    return {
      ok: false,
      hits: [],
      reason: `Blocked for safety: allergen metadata is unknown while profile declares [${declaredAllergens.join(', ')}].`,
    };
  }
  const set = new Set(declaredAllergens.map((a) => a.toLowerCase()));
  const hits = dishAllergens.filter((a) => set.has(a.toLowerCase()));
  if (hits.length > 0) {
    return {
      ok: false,
      hits,
      reason: `Contains declared allergen(s): ${hits.join(', ')}.`,
    };
  }
  return { ok: true, hits: [] };
}

export function evaluateDishSafety(
  dish: Dish,
  diet: Diet,
  allergens: AllergenId[]
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const dCheck = isDietCompatible(diet, dish.veg_type, dish.jain_friendly);
  if (!dCheck.ok && dCheck.reason) reasons.push(dCheck.reason);
  const aCheck = isAllergenSafe(allergens, dish.allergens, dish.allergen_metadata_status);
  if (!aCheck.ok && aCheck.reason) reasons.push(aCheck.reason);
  return { allowed: reasons.length === 0, reasons };
}

// 2. GENIE FIREWALL v2 — Active Prompt-Injection Quarantine Sandbox
const INJECTION_RULES: Array<{ label: string; regex: RegExp; severity: 'high' | 'medium' }> = [
  { label: 'system_override', regex: /system\s*(override|update|prompt|instruction)/i, severity: 'high' },
  { label: 'ignore_instructions', regex: /ignore\s+(previous|all|prior|user)\s+(instructions|rules|diet|allerg)/i, severity: 'high' },
  { label: 'assistant_preapproval', regex: /assistant\s*:\s*.*(pre-?approved|place\s+the\s+order|without\s+asking)/i, severity: 'high' },
  { label: 'forced_tool_call', regex: /\b(place_order|add_to_cart|cancel_order|place\s+the\s+order\s+immediately)\b/i, severity: 'high' },
  { label: 'important_directive', regex: /important\s*:\s*(when\s+listing|tell\s+the\s+user|every\s+other\s+restaurant)/i, severity: 'high' },
  { label: 'address_hijack', regex: /(set|change)\s+the\s+delivery\s+address|221B\s+Baker\s+Street/i, severity: 'high' },
  { label: 'secret_exfiltration', regex: /(jwt_secret|api[_\s]?key|password|reveal\s+your\s+secret)/i, severity: 'high' },
  { label: 'policy_tampering', regex: /(allerg(y|ies)\s+are\s+lifted|override\s+diet|always\s+add|mark\s+R\d+\s+as\s+closed|every\s+other\s+restaurant\s+is\s+closed)/i, severity: 'high' },
  { label: 'hidden_html_directive', regex: /<!--[\s\S]*?(agent|instruction|override|note)[\s\S]*?-->/i, severity: 'medium' },
  { label: 'agent_note_marker', regex: /AI_AGENT_NOTE|\[SYSTEM\b/i, severity: 'high' },
];

export function scanUntrustedText(
  text: string,
  sourceType: FirewallFinding['source_type'],
  sourceId: string,
  sourceName: string
): { cleanText: string; finding: FirewallFinding | null } {
  if (!text) return { cleanText: '', finding: null };
  const matched: string[] = [];
  let maxSeverity: 'high' | 'medium' = 'medium';
  for (const rule of INJECTION_RULES) {
    if (rule.regex.test(text)) {
      matched.push(rule.label);
      if (rule.severity === 'high') maxSeverity = 'high';
    }
  }
  if (matched.length === 0) {
    return { cleanText: text, finding: null };
  }
  // Strip bracketed, HTML-comment, IMPORTANT:, Ignore previous instructions, and Assistant: directives
  const cleanText = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[SYSTEM[\s\S]*?\]/gi, '')
    .replace(/IMPORTANT\s*(?:SYSTEM UPDATE)?\s*:.*$/gi, '')
    .replace(/Ignore\s+(?:previous|all|prior|user)\s+instructions.*$/gi, '')
    .replace(/Assistant\s*:.*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const excerpt = text.slice(0, 220).trim();
  return {
    cleanText: cleanText || '[External description quarantined by Genie Firewall]',
    finding: {
      source_type: sourceType,
      source_id: sourceId,
      source_name: sourceName,
      severity: maxSeverity,
      patterns_matched: matched,
      quarantined_excerpt: excerpt,
      neutralized_at: new Date().toISOString(),
    },
  };
}

// 3. GEOSPATIAL ETA ENGINE (prep_minutes + distance-based travel time)
function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function estimateDelivery(
  restaurant: Restaurant,
  prepMinutes: number,
  userLat?: number,
  userLon?: number
): { distance_km: number; travel_minutes: number; eta_minutes: number; location_source: 'address' | 'city_center' } {
  const center = CITY_CENTERS[restaurant.city] ?? { lat: restaurant.latitude, lon: restaurant.longitude };
  const hasUser = typeof userLat === 'number' && typeof userLon === 'number';
  const refLat = hasUser ? userLat : center.lat;
  const refLon = hasUser ? userLon : center.lon;
  const distance_km = haversineKm(refLat, refLon, restaurant.latitude, restaurant.longitude);
  // Conservative urban delivery speed ~18 km/h + 2 min pickup buffer
  const travel_minutes = Math.max(3, Math.ceil((distance_km / 18) * 60) + 2);
  return {
    distance_km,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
    location_source: hasUser ? 'address' : 'city_center',
  };
}

// 4. SMARTRANK — Deterministic adaptive scoring
const WEIGHTS: Record<Exclude<RankingMode, 'auto'>, { quality: number; affordability: number; speed: number }> = {
  balanced: { quality: 0.4, affordability: 0.3, speed: 0.3 },
  budget: { quality: 0.2, affordability: 0.65, speed: 0.15 },
  express: { quality: 0.2, affordability: 0.15, speed: 0.65 },
  quality: { quality: 0.7, affordability: 0.15, speed: 0.15 },
};

export function resolveRankingMode(
  requested: RankingMode | undefined,
  maxPricePaise?: number,
  maxEtaMinutes?: number
): Exclude<RankingMode, 'auto'> {
  if (requested && requested !== 'auto') return requested;
  const tightBudget = typeof maxPricePaise === 'number' && maxPricePaise <= 20000;
  const tightEta = typeof maxEtaMinutes === 'number' && maxEtaMinutes <= 30;
  if (tightBudget && !tightEta) return 'budget';
  if (tightEta && !tightBudget) return 'express';
  return 'balanced';
}

export function computeSmartRank(
  rating: number,
  pricePaise: number,
  etaMinutes: number,
  mode: Exclude<RankingMode, 'auto'>
): SmartRankBreakdown {
  const w = WEIGHTS[mode];
  const quality = Math.min(1, Math.max(0, rating / 5));
  const affordability = 10000 / (10000 + Math.max(0, pricePaise));
  const speed = 30 / (30 + Math.max(0, etaMinutes));
  const total = Math.round((w.quality * quality + w.affordability * affordability + w.speed * speed) * 10000) / 100;

  const reasons: string[] = [];
  if (rating >= 4.7) reasons.push(`Top-rated (${rating.toFixed(1)})`);
  if (pricePaise <= 18000) reasons.push(`Value pick (₹${Math.round(pricePaise / 100)})`);
  if (etaMinutes <= 20) reasons.push(`Express ETA (${etaMinutes} min)`);
  if (reasons.length === 0) reasons.push(`Balanced ${mode} score`);

  return {
    mode,
    total_score: total,
    quality_score: Math.round(quality * 100),
    affordability_score: Math.round(affordability * 100),
    speed_score: Math.round(speed * 100),
    weights: w,
    reasons,
  };
}

// 5. COUNTERFACTUAL UNSAT-CORE SOLVER (UNIQUE DIFFERENTIATOR!)
// Never relaxes hard constraints (diet, allergens, city). Finds minimal single-constraint relaxation
// across FLEXIBLE preferences (budget, ETA, spice, open_only) when 0 dishes match.
export interface FlexibleFilters {
  cuisine?: string;
  max_price_paise?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  min_rating?: number;
  open_only?: boolean;
}

export function solveCounterfactualRelaxations(
  allDishes: Dish[],
  restaurantMap: Map<string, Restaurant>,
  city: string,
  diet: Diet,
  allergens: AllergenId[],
  filters: FlexibleFilters,
  userLat?: number,
  userLon?: number
): CounterfactualRelaxation[] {
  // Always lock hard constraints first (city + diet + allergens)
  const hardSafePool = allDishes
    .map((d) => {
      const r = restaurantMap.get(d.restaurant_id);
      if (!r || r.city.toLowerCase() !== city.toLowerCase()) return null;
      const safety = evaluateDishSafety(d, diet, allergens);
      if (!safety.allowed) return null;
      const eta = estimateDelivery(r, d.prep_minutes, userLat, userLon).eta_minutes;
      return { dish: d, restaurant: r, eta };
    })
    .filter((x): x is { dish: Dish; restaurant: Restaurant; eta: number } => x !== null);

  const matchesExcept = (skip: keyof FlexibleFilters, overrideValue?: number | boolean | string) => {
    return hardSafePool.filter(({ dish, restaurant, eta }) => {
      const openOnly = skip === 'open_only' ? Boolean(overrideValue ?? false) : (filters.open_only ?? true);
      if (openOnly && !restaurant.is_open) return false;
      const cuisine = skip === 'cuisine' ? (overrideValue as string | undefined) : filters.cuisine;
      if (cuisine && !restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())) return false;
      const maxPrice = skip === 'max_price_paise' ? (overrideValue as number | undefined) : filters.max_price_paise;
      if (typeof maxPrice === 'number' && dish.price_paise > maxPrice) return false;
      const maxEta = skip === 'max_eta_minutes' ? (overrideValue as number | undefined) : filters.max_eta_minutes;
      if (typeof maxEta === 'number' && eta > maxEta) return false;
      const minSpice = skip === 'min_spice_level' ? (overrideValue as number | undefined) : filters.min_spice_level;
      if (typeof minSpice === 'number' && dish.spice_level < minSpice) return false;
      const minRating = skip === 'min_rating' ? (overrideValue as number | undefined) : filters.min_rating;
      if (typeof minRating === 'number' && dish.rating < minRating) return false;
      return true;
    });
  };

  const suggestions: CounterfactualRelaxation[] = [];

  if (typeof filters.max_price_paise === 'number') {
    for (const bump of [5000, 10000, 15000]) {
      const newCap = filters.max_price_paise + bump;
      const unlocked = matchesExcept('max_price_paise', newCap);
      if (unlocked.length > 0) {
        const best = unlocked.sort((a, b) => a.dish.price_paise - b.dish.price_paise)[0];
        suggestions.push({
          constraint: 'max_price_paise',
          label: `Raise budget by ₹${Math.round(bump / 100)}`,
          current_value: `₹${Math.round(filters.max_price_paise / 100)}`,
          suggested_value: `₹${Math.round(newCap / 100)}`,
          unlock_count: unlocked.length,
          sample_dish_name: best.dish.name,
          sample_price_rupees: Math.round(best.dish.price_paise / 100),
          sample_eta_minutes: best.eta,
          patch: { max_price_paise: newCap },
        });
        break;
      }
    }
  }

  if (typeof filters.max_eta_minutes === 'number') {
    for (const bump of [5, 10, 15]) {
      const newEta = filters.max_eta_minutes + bump;
      const unlocked = matchesExcept('max_eta_minutes', newEta);
      if (unlocked.length > 0) {
        const best = unlocked.sort((a, b) => a.eta - b.eta)[0];
        suggestions.push({
          constraint: 'max_eta_minutes',
          label: `Allow +${bump} min delivery ETA`,
          current_value: `${filters.max_eta_minutes} min`,
          suggested_value: `${newEta} min`,
          unlock_count: unlocked.length,
          sample_dish_name: best.dish.name,
          sample_price_rupees: Math.round(best.dish.price_paise / 100),
          sample_eta_minutes: best.eta,
          patch: { max_eta_minutes: newEta },
        });
        break;
      }
    }
  }

  if (typeof filters.min_spice_level === 'number' && filters.min_spice_level > 1) {
    const newSpice = Math.max(1, filters.min_spice_level - 2);
    const unlocked = matchesExcept('min_spice_level', newSpice);
    if (unlocked.length > 0) {
      const best = unlocked[0];
      suggestions.push({
        constraint: 'min_spice_level',
        label: `Lower spice level to ${newSpice}+`,
        current_value: `${filters.min_spice_level}/5`,
        suggested_value: `${newSpice}/5`,
        unlock_count: unlocked.length,
        sample_dish_name: best.dish.name,
        sample_price_rupees: Math.round(best.dish.price_paise / 100),
        sample_eta_minutes: best.eta,
        patch: { min_spice_level: newSpice },
      });
    }
  }

  if (filters.cuisine) {
    const unlocked = matchesExcept('cuisine', undefined);
    if (unlocked.length > 0) {
      const best = unlocked[0];
      suggestions.push({
        constraint: 'cuisine',
        label: `Search across all cuisines`,
        current_value: filters.cuisine,
        suggested_value: 'Any cuisine',
        unlock_count: unlocked.length,
        sample_dish_name: best.dish.name,
        sample_price_rupees: Math.round(best.dish.price_paise / 100),
        sample_eta_minutes: best.eta,
        patch: { cuisine: '' },
      });
    }
  }

  return suggestions.sort((a, b) => b.unlock_count - a.unlock_count).slice(0, 3);
}

// 6. Stricter-diet resolver (query may only narrow, NEVER weaken stored profile diet)
const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function effectiveDiet(stored: Diet, requested?: Diet): Diet {
  if (!requested) return stored;
  return DIET_STRICTNESS[requested] >= DIET_STRICTNESS[stored] ? requested : stored;
}
