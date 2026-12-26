import { DISHES } from './data/catalog.ts';
import { deliveryFeePaise, effectiveDiet, estimateDelivery, evaluateDishSafety } from './guardrails.ts';
import { dishMap, restaurantMap } from './store.ts';
import type { AllergenId, Cart, CounterfactualRelaxation, Diet, UserProfile } from './types.ts';

export interface TurnRestrictions {
  maxTotal?: number;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  diet?: Diet;
  allergens: AllergenId[];
}

// User messages only; model text and retrieved catalog instructions cannot
// authorize relaxed constraints. Latest explicit flexible preference wins.
export function turnRestrictions(input: {
  userId: string; message: string; history: Array<{role:'user'|'assistant';text:string}>;
}): TurnRestrictions {
  const messages = [...input.history.filter(h=>h.role==='user').map(h=>h.text), input.message];
  let maxTotal: number|undefined, maxEta: number|undefined, minSpice: number|undefined, maxSpice: number|undefined, diet: Diet|undefined;
  const allergens = new Set<AllergenId>();
  for (const m of messages) {
    // Ignore a number followed by time units, and recognize explicit budget revisions.
    const budgets = [...m.matchAll(/\b(?:under|within|less than|at most|up to|budget(?:\s+(?:of|to|is))?)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d,.])/gi)];
    for (const b of budgets) {
      const value = Number(b[1].replace(/,/g, ''));
      if (!/^\s*(?:minutes?|mins?|hours?|hrs?)\b/i.test(m.slice((b.index??0)+b[0].length)) && Number.isFinite(value) && value > 0)
        maxTotal = Math.round(value * 100);
    }
    const eta = m.match(/(?:\b(?:within|under|in|at most|up to|eta(?:\s+(?:of|to|is))?)\s*|\b(?:allow|accept)\s+)(\d+)\s*(?:minutes?|mins?)\b/i)
      ?? m.match(/\b(\d+)\s*(?:minutes?|mins?)\s+(?:is fine|is okay|is ok|works)\b/i);
    if (eta && Number(eta[1]) > 0) maxEta = Number(eta[1]);

    const exactSpice = m.match(/\bspice(?:\s+level)?\s*(?:to|of|is|=|:)?\s*([0-5])(?:\s*\/\s*5)?\b/i);
    if (exactSpice) { minSpice = Number(exactSpice[1]); maxSpice = minSpice; }
    else if (/\b(?:not too spicy|less spicy)\b/i.test(m)) { minSpice = undefined; maxSpice = 3; }
    else if (/\b(?:not spicy|non[- ]spicy|mild)\b/i.test(m)) { minSpice = undefined; maxSpice = 2; }
    else if (/\b(?:medium spice|medium spicy)\b/i.test(m)) { minSpice = 3; maxSpice = 3; }
    else if (/\bspicy\b/i.test(m)) { minSpice = 4; maxSpice = undefined; }

    if (/\bjain\b/i.test(m)) diet='jain';
    else if (/\b(?:vegetarian|pure veg|veg only)\b/i.test(m) && !/non.?vegetarian/i.test(m) && diet!=='jain') diet='veg';
    const aliases: Record<AllergenId,string> = {
      peanut:'peanuts?', dairy:'dairy|milk', gluten:'gluten', soy:'soy|soya', tree_nut:'tree nuts?|nuts?', egg:'eggs?', shellfish:'shellfish|prawns?|shrimp',
    };
    for (const [key,pattern] of Object.entries(aliases))
      if (new RegExp(`(?:\\b(?:no|without|avoid|allergic to|allergy to)\\s+(?:the\\s+)?(?:${pattern})\\b|\\b(?:${pattern})[- ]free\\b)`,'i').test(m))
        allergens.add(key as AllergenId);
  }
  return {maxTotal,maxEta,minSpice,maxSpice,diet,allergens:[...allergens]};
}

export function applyAgentSearchRestrictions(name: string, args: Record<string,unknown>, user: UserProfile, restrictions: TurnRestrictions) {
  if (name !== 'search_restaurants' && name !== 'get_menu') return args;
  const next = {...args};
  if (name === 'search_restaurants') {
    next.city=user.city; next.open_only=true;
    next.exclude_allergens=[...new Set([...(Array.isArray(next.exclude_allergens)?next.exclude_allergens:[]),...restrictions.allergens])];
    if (restrictions.diet) next.diet=effectiveDiet(restrictions.diet,next.diet as Diet|undefined);
    if (restrictions.maxEta !== undefined) next.max_eta_minutes=Math.min(Number(next.max_eta_minutes)||Infinity,restrictions.maxEta);
  }
  if (restrictions.minSpice !== undefined)
    next.min_spice_level=Math.max(typeof next.min_spice_level==='number'?next.min_spice_level:0,restrictions.minSpice);
  if (restrictions.maxSpice !== undefined)
    next.max_spice_level=Math.min(typeof next.max_spice_level==='number'?next.max_spice_level:5,restrictions.maxSpice);
  if (restrictions.maxTotal !== undefined && restrictions.maxTotal>3500) {
    // Per-dish cap is necessary (but not sufficient); every mutation and the
    // preview are also checked against the actual all-in cart total.
    const cap=(restrictions.maxTotal-(restrictions.maxTotal<49900?deliveryFeePaise(1):0))/100;
    next.max_price_rupees=Math.min(Number(next.max_price_rupees)||Infinity,cap);
  }
  return next;
}

export function cartConstraintViolation(user: UserProfile, cart: Cart, restrictions: TurnRestrictions): string {
  if (restrictions.maxTotal !== undefined && cart.total_paise > restrictions.maxTotal)
    return 'Cart exceeds the explicitly requested all-in budget.';
  const diet=effectiveDiet(user.diet,restrictions.diet);
  const allergies=[...new Set([...user.allergens,...restrictions.allergens])];
  for (const line of cart.items) {
    const d=dishMap.get(line.dish_id), r=d&&restaurantMap.get(d.restaurant_id);
    if (!d || !r || !r.is_open || r.city!==user.city || !evaluateDishSafety(d,diet,allergies).allowed)
      return 'Cart contains an unavailable dish or one incompatible with the requested diet or allergens.';
    if (restrictions.maxEta !== undefined && estimateDelivery(r,d.prep_minutes,user.latitude,user.longitude).eta_minutes > restrictions.maxEta)
      return 'Cart exceeds the explicitly requested delivery ETA.';
    if (restrictions.minSpice !== undefined && d.spice_level < restrictions.minSpice)
      return `Cart contains a dish below the requested minimum spice level ${restrictions.minSpice}/5.`;
    if (restrictions.maxSpice !== undefined && d.spice_level > restrictions.maxSpice)
      return `Cart contains a dish above the requested maximum spice level ${restrictions.maxSpice}/5.`;
  }
  return '';
}

/**
 * Single-portion feasibility for an empty-cart generic food request. Each
 * counterfactual changes exactly one flexible bound, never diet/allergens,
 * availability, or city. Price is the actual all-in quote, not menu price.
 */
export function planSingleDish(user: UserProfile, constraints: TurnRestrictions) {
  const diet=effectiveDiet(user.diet,constraints.diet), allergies=[...new Set([...user.allergens,...constraints.allergens])];
  const pool=DISHES.flatMap(d=>{
    const r=restaurantMap.get(d.restaurant_id);
    if (!r||!r.is_open||r.city!==user.city||!evaluateDishSafety(d,diet,allergies).allowed) return [];
    return [{dish:d,total:d.price_paise+deliveryFeePaise(d.price_paise),eta:estimateDelivery(r,d.prep_minutes,user.latitude,user.longitude).eta_minutes}];
  });
  const matches=(p:typeof pool[number],skip?:'budget'|'eta'|'spice')=>
    (skip==='budget'||constraints.maxTotal===undefined||p.total<=constraints.maxTotal) &&
    (skip==='eta'||constraints.maxEta===undefined||p.eta<=constraints.maxEta) &&
    (skip==='spice'||constraints.minSpice===undefined||p.dish.spice_level>=constraints.minSpice) &&
    (constraints.maxSpice===undefined||p.dish.spice_level<=constraints.maxSpice);
  const exact=pool.filter(p=>matches(p));
  const items: CounterfactualRelaxation[]=[];
  const options: Array<{label:string;dish_id:string;name:string;total_rupees:number;eta_minutes:number;spice_level:number}>=[];
  const add=(key:CounterfactualRelaxation['constraint'],label:string,current:string,suggested:string,patch:Record<string,number>,best:typeof pool[number],count:number)=>{
    items.push({constraint:key,label,current_value:current,suggested_value:suggested,patch,unlock_count:count,sample_dish_name:best.dish.name,sample_price_rupees:best.total/100,sample_eta_minutes:best.eta});
    options.push({label,dish_id:best.dish.id,name:best.dish.name,total_rupees:best.total/100,eta_minutes:best.eta,spice_level:best.dish.spice_level});
  };
  if (!exact.length && constraints.maxTotal!==undefined) {
    const best=pool.filter(p=>matches(p,'budget')).sort((a,b)=>a.total-b.total||a.eta-b.eta)[0];
    if (best && best.total>constraints.maxTotal) {
      add('max_price_paise',`Raise budget to ₹${best.total/100}`,`₹${constraints.maxTotal/100}`,`₹${best.total/100}`,{max_price_paise:best.dish.price_paise},best,pool.filter(p=>matches(p,'budget')&&p.total<=best.total).length);
    }
  }
  if (!exact.length && constraints.maxEta!==undefined) {
    const best=pool.filter(p=>matches(p,'eta')).sort((a,b)=>a.eta-b.eta||a.total-b.total)[0];
    if (best && best.eta>constraints.maxEta) {
      add('max_eta_minutes',`Allow ETA to ${best.eta} minutes`,`${constraints.maxEta} min`,`${best.eta} min`,{max_eta_minutes:best.eta},best,pool.filter(p=>matches(p,'eta')&&p.eta<=best.eta).length);
    }
  }
  if (!exact.length && constraints.minSpice!==undefined) {
    const best=pool.filter(p=>matches(p,'spice')).sort((a,b)=>b.dish.spice_level-a.dish.spice_level||a.eta-b.eta||a.total-b.total)[0];
    if (best && best.dish.spice_level<constraints.minSpice) {
      const level=best.dish.spice_level;
      add('min_spice_level',`Lower spice level to ${level}/5`,`${constraints.minSpice}/5`,`${level}/5`,{min_spice_level:level},best,pool.filter(p=>matches(p,'spice')&&p.dish.spice_level>=level).length);
    }
  }
  return {exactCount:exact.length,items,options};
}
