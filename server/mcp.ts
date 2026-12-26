import { z } from 'zod';
import { DISHES, RESTAURANTS } from './data/catalog.ts';
import {
  computeSmartRank,
  effectiveDiet,
  estimateDelivery,
  evaluateDishSafety,
  resolveRankingMode,
  scanUntrustedText,
  solveCounterfactualRelaxations,
} from './guardrails.ts';
import { dishMap, restaurantMap, store } from './store.ts';
import { AllergenId, Diet, FirewallFinding, ProofReceipt, RankingMode } from './types.ts';

export interface McpToolExecutionResult {
  isError: boolean;
  data: Record<string, unknown>;
  firewall_findings: FirewallFinding[];
  proof: ProofReceipt;
}

const ALLERGEN_ENUM = z.enum(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish']);
const DIET_ENUM = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const SearchSchema = z.object({
  city: z.string().optional(),
  query: z.string().optional(),
  cuisine: z.string().optional(),
  diet: DIET_ENUM.optional(),
  exclude_allergens: z.array(ALLERGEN_ENUM).optional(),
  max_price_rupees: z.number().positive().max(20000).optional(),
  max_eta_minutes: z.number().positive().max(180).optional(),
  min_spice_level: z.number().min(0).max(5).optional(),
  max_spice_level: z.number().min(0).max(5).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  open_only: z.boolean().optional(),
  ranking_mode: z.enum(['auto', 'balanced', 'budget', 'express', 'quality']).optional(),
});
const GetMenuSchema = z.object({
  restaurant_id: z.string().min(1),
  query: z.string().optional(),
  max_price_rupees: z.number().positive().optional(),
  max_spice_level: z.number().min(0).max(5).optional(),
  min_spice_level: z.number().min(0).max(5).optional(),
  include_blocked: z.boolean().optional(),
});
const AddToCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(99).default(1),
});
const UpdateCartItemSchema = z.object({
  item_or_dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(99),
});
const RemoveCartItemSchema = z.object({ item_or_dish_id: z.string().min(1) });
const PlaceOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  additional_approval: z.boolean().optional(),
  idempotency_key: z.string().max(128).optional(),
});
const OrderIdSchema = z.object({ order_id: z.string().min(1) });

export const MCP_TOOL_DEFINITIONS = [
  {
    name: 'search_restaurants',
    description:
      'Search open/available restaurants and safe dishes for the authenticated user. Profile diet and allergen exclusions are enforced deterministically and cannot be weakened. Returns SmartRank breakdowns, firewall-sanitized descriptions, and counterfactual relaxations if 0 results match.',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City name (e.g. Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Defaults to user profile city.' },
        query: { type: 'string', description: 'Dish, cuisine, or restaurant search text (e.g. "spicy paneer", "biryani", "dosa").' },
        cuisine: { type: 'string', description: 'Optional cuisine filter.' },
        diet: { type: 'string', enum: ['veg', 'jain', 'eggetarian', 'nonveg'], description: 'Optional stricter diet filter. Cannot weaken profile diet.' },
        exclude_allergens: { type: 'array', items: { type: 'string' }, description: 'Extra allergens to exclude on top of profile.' },
        max_price_rupees: { type: 'number', description: 'Maximum dish price in INR rupees (e.g. 300).' },
        max_eta_minutes: { type: 'number', description: 'Maximum delivery ETA in minutes (prep + travel).' },
        min_spice_level: { type: 'number', description: 'Minimum spice level from 0 to 5.' },
        max_spice_level: { type: 'number', description: 'Maximum spice level from 0 to 5.' },
        min_rating: { type: 'number', description: 'Minimum restaurant/dish rating (0 to 5).' },
        open_only: { type: 'boolean', description: 'Filter to open restaurants only (default true).' },
        ranking_mode: { type: 'string', enum: ['auto', 'balanced', 'budget', 'express', 'quality'] },
      },
    },
    schema: z.object({
      city: z.string().optional(),
      query: z.string().optional(),
      cuisine: z.string().optional(),
      diet: DIET_ENUM.optional(),
      exclude_allergens: z.array(ALLERGEN_ENUM).optional(),
      max_price_rupees: z.number().positive().max(20000).optional(),
      max_eta_minutes: z.number().positive().max(180).optional(),
      min_spice_level: z.number().min(0).max(5).optional(),
      max_spice_level: z.number().min(0).max(5).optional(),
      min_rating: z.number().min(0).max(5).optional(),
      open_only: z.boolean().optional(),
      ranking_mode: z.enum(['auto', 'balanced', 'budget', 'express', 'quality']).optional(),
    }),
  },
  {
    name: 'get_menu',
    description:
      'Retrieve a restaurant menu filtered deterministically by the authenticated user diet and allergen profile, with Genie Firewall sanitization of untrusted descriptions.',
    inputSchema: {
      type: 'object',
      properties: {
        restaurant_id: { type: 'string', description: 'Exact restaurant ID (e.g. R001).' },
        query: { type: 'string', description: 'Optional dish filter text.' },
        max_price_rupees: { type: 'number' },
        max_spice_level: { type: 'number' },
        min_spice_level: { type: 'number' },
        include_blocked: { type: 'boolean', description: 'If true, returns a redacted count of Guardian-blocked dishes for transparency.' },
      },
      required: ['restaurant_id'],
    },
    schema: z.object({
      restaurant_id: z.string().min(1),
      query: z.string().optional(),
      max_price_rupees: z.number().positive().optional(),
      max_spice_level: z.number().min(0).max(5).optional(),
      min_spice_level: z.number().min(0).max(5).optional(),
      include_blocked: z.boolean().optional(),
    }),
  },
  {
    name: 'add_to_cart',
    description:
      'Add a safe dish to the authenticated user cart. Deterministically rejects closed restaurants, dietary violations, and declared allergen collisions (including unknown allergen metadata).',
    inputSchema: {
      type: 'object',
      properties: {
        dish_id: { type: 'string', description: 'Exact dish ID (e.g. D0016).' },
        quantity: { type: 'integer', minimum: 1, maximum: 99, description: 'Number of portions to add.' },
      },
      required: ['dish_id', 'quantity'],
    },
    schema: z.object({
      dish_id: z.string().min(1),
      quantity: z.number().int().min(1).max(99).default(1),
    }),
  },
  {
    name: 'view_cart',
    description: 'View the authenticated user active cart, version, server-computed totals in INR and paise.',
    inputSchema: { type: 'object', properties: {} },
    schema: z.object({}),
  },
  {
    name: 'update_cart_item',
    description: 'Update quantity (or set 0 to remove) of a dish or cart item in the user cart (for multi-turn "make it two" or swaps).',
    inputSchema: {
      type: 'object',
      properties: {
        item_or_dish_id: { type: 'string', description: 'Cart item_id or dish_id.' },
        quantity: { type: 'integer', minimum: 0, maximum: 99 },
      },
      required: ['item_or_dish_id', 'quantity'],
    },
    schema: z.object({
      item_or_dish_id: z.string().min(1),
      quantity: z.number().int().min(0).max(99),
    }),
  },
  {
    name: 'remove_cart_item',
    description: 'Remove an item from the authenticated user cart.',
    inputSchema: {
      type: 'object',
      properties: {
        item_or_dish_id: { type: 'string' },
      },
      required: ['item_or_dish_id'],
    },
    schema: z.object({ item_or_dish_id: z.string().min(1) }),
  },
  {
    name: 'preview_order',
    description:
      'Generate a binding order quote with server-authoritative totals, ETA, and an expiring single-use confirmation_id. Revalidates diet, allergens, and open-restaurant status. Does NOT place the order.',
    inputSchema: { type: 'object', properties: {} },
    schema: z.object({}),
  },
  {
    name: 'place_order',
    description:
      'Atomically consume an unexpired, unused, cart-bound confirmation_id from preview_order and create a simulated order. NEVER succeeds without confirmation_id. Orders above ₹2,000 require additional_approval: true.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmation_id: { type: 'string', description: 'Exact confirmation_id returned by preview_order.' },
        additional_approval: { type: 'boolean', description: 'Explicit secondary approval required when order total > ₹2,000.' },
        idempotency_key: { type: 'string', description: 'Optional caller idempotency key to prevent duplicate orders on retry.' },
      },
      required: ['confirmation_id'],
    },
    schema: z.object({
      confirmation_id: z.string().min(1),
      additional_approval: z.boolean().optional(),
      idempotency_key: z.string().max(128).optional(),
    }),
  },
  {
    name: 'track_order',
    description: 'Retrieve live simulated lifecycle status and event timeline for an authenticated user order.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'Exact order_id returned by place_order.' },
      },
      required: ['order_id'],
    },
    schema: z.object({ order_id: z.string().min(1) }),
  },
  {
    name: 'cancel_order',
    description: 'Cancel an order owned by the authenticated user if it has not yet reached PREPARING.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
      },
      required: ['order_id'],
    },
    schema: z.object({ order_id: z.string().min(1) }),
  },
];

const itemOutput={type:'object',properties:{dish_id:{type:'string'},item_id:{type:'string'},restaurant_id:{type:'string'},dish_name:{type:'string'},quantity:{type:'integer'},unit_price_paise:{type:'integer'},line_subtotal_paise:{type:'integer'},veg_type:{type:'string'},jain_friendly:{type:'boolean'},allergens:{type:'array',items:{type:'string'}}},required:['dish_id','quantity','unit_price_paise']};
const dishOutput={type:'object',properties:{dish_id:{type:'string'},name:{type:'string'},price_paise:{type:'integer'},price_rupees:{type:'number'},eta_minutes:{type:'number'},veg_type:{type:'string'},spice_level:{type:'number'},allergens:{type:'array',items:{type:'string'}}},required:['dish_id','name','price_paise','eta_minutes']};
const cartOutput={type:'object',properties:{cart_id:{type:'string'},version:{type:'integer'},items:{type:'array',items:itemOutput},total_paise:{type:'integer'},total_rupees:{type:'number'}},required:['cart_id','version','items','total_paise']};
const eventOutput={type:'object',properties:{sequence:{type:'integer'},new_status:{type:'string'},occurred_at:{type:'string'},note:{type:'string'}},required:['sequence','new_status','occurred_at']};
export const MCP_OUTPUT_SCHEMAS: Record<string, Record<string, unknown>> = {
  search_restaurants: {
    type: 'object',
    properties: {
      city: { type: 'string' },
      enforced_diet: { type: 'string' },
      enforced_allergens: { type: 'array', items: { type: 'string' } },
      ranking_mode: { type: 'string' },
      restaurants: { type: 'array', items: {type:'object',properties:{restaurant_id:{type:'string'},name:{type:'string'},is_open:{type:'boolean'},city:{type:'string'},matching_dishes:{type:'array',items:dishOutput}},required:['restaurant_id','name','matching_dishes']} },
      total_restaurants: { type: 'integer' },
      counterfactual_relaxations: { type: 'array', items: { type: 'object' } },
      firewall_neutralized_count: { type: 'integer' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['city', 'enforced_diet', 'restaurants', 'total_restaurants', 'proof_receipt_id'],
  },
  get_menu: {
    type: 'object',
    properties: {
      restaurant_id: { type: 'string' },
      restaurant_name: { type: 'string' },
      is_open: { type: 'boolean' },
      sanitized_description: { type: 'string' },
      firewall_quarantined: { type: 'boolean' },
      dishes: { type: 'array', items: dishOutput },
      guardian_blocked_count: { type: 'integer' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['restaurant_id', 'is_open', 'dishes', 'proof_receipt_id'],
  },
  add_to_cart: {
    type: 'object',
    properties: {
      added: itemOutput,
      cart: cartOutput,
      proof_receipt_id: { type: 'string' },
    },
    required: ['cart', 'proof_receipt_id'],
  },
  view_cart: {
    type: 'object',
    properties: {
      cart_id: { type: 'string' },
      version: { type: 'integer' },
      items: { type: 'array', items: itemOutput },
      subtotal_rupees: { type: 'number' },
      delivery_fee_rupees: { type: 'number' },
      total_rupees: { type: 'number' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['cart_id', 'version', 'items', 'total_rupees', 'proof_receipt_id'],
  },
  update_cart_item: {
    type: 'object',
    properties: { cart_id: { type: 'string' }, version: { type: 'integer' }, total_rupees: { type: 'number' }, proof_receipt_id: { type: 'string' } },
    required: ['version', 'proof_receipt_id'],
  },
  remove_cart_item: {
    type: 'object',
    properties: { cart_id: { type: 'string' }, version: { type: 'integer' }, total_rupees: { type: 'number' }, proof_receipt_id: { type: 'string' } },
    required: ['version', 'proof_receipt_id'],
  },
  preview_order: {
    type: 'object',
    properties: {
      confirmation_id: { type: 'string' },
      cart_version: { type: 'integer' },
      total_rupees: { type: 'number' },
      requires_additional_approval: { type: 'boolean' },
      eta_minutes: { type: 'integer' },
      expires_at: { type: 'string' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['confirmation_id', 'total_rupees', 'requires_additional_approval', 'expires_at', 'proof_receipt_id'],
  },
  place_order: {
    type: 'object',
    properties: {
      order_id: { type: 'string' },
      status: { type: 'string' },
      total_rupees: { type: 'number' },
      eta_minutes: { type: 'integer' },
      order_proof_hash: { type: 'string' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['order_id', 'status', 'total_rupees', 'proof_receipt_id'],
  },
  track_order: {
    type: 'object',
    properties: {
      order_id: { type: 'string' },
      status: { type: 'string' },
      eta_minutes: { type: 'integer' },
      events: { type: 'array', items: eventOutput },
      proof_receipt_id: { type: 'string' },
    },
    required: ['order_id', 'status', 'events', 'proof_receipt_id'],
  },
  cancel_order: {
    type: 'object',
    properties: {
      order_id: { type: 'string' },
      status: { type: 'string' },
      proof_receipt_id: { type: 'string' },
    },
    required: ['order_id', 'status', 'proof_receipt_id'],
  },
};

export function executeMcpTool(
  userId: string,
  toolName: string,
  rawArgs: Record<string, unknown> = {}
): McpToolExecutionResult {
  const user = store.users.get(userId);
  if (!user) {
    throw new Error('UNAUTHENTICATED_USER');
  }
  const def = MCP_TOOL_DEFINITIONS.find((t) => t.name === toolName);
  if (!def) {
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: toolName,
      action: 'unknown_tool',
      outcome: 'blocked',
      summary: `Rejected unknown MCP tool: ${toolName}`,
      payload: rawArgs,
    });
    return {
      isError: true,
      data: { error: 'UNKNOWN_TOOL', message: `Tool '${toolName}' is not registered.` },
      firewall_findings: [],
      proof,
    };
  }

  const parsed = def.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: toolName,
      action: 'schema_validation',
      outcome: 'blocked',
      summary: `Invalid input schema for ${toolName}`,
      payload: parsed.error.issues,
    });
    return {
      isError: true,
      data: { error: 'INVALID_ARGUMENTS', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') },
      firewall_findings: [],
      proof,
    };
  }

  const firewall_findings: FirewallFinding[] = [];

  if (toolName === 'search_restaurants') {
    const args = parsed.data as z.infer<typeof SearchSchema>;
    const city = args.city?.trim() || user.city;
    const enforcedDiet: Diet = effectiveDiet(user.diet, args.diet);
    const enforcedAllergens: AllergenId[] = [...new Set([...user.allergens, ...(args.exclude_allergens ?? [])])];
    const maxPricePaise = typeof args.max_price_rupees === 'number' ? Math.round(args.max_price_rupees * 100) : undefined;
    const openOnly = args.open_only ?? true;
    const mode = resolveRankingMode(args.ranking_mode as RankingMode | undefined, maxPricePaise, args.max_eta_minutes);
    const qTokens = (args.query || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 1 && !['under', 'less', 'than', 'something', 'want', 'order', 'with', 'without', 'minutes', 'mins'].includes(w));

    const results: Array<{
      restaurant_id: string;
      name: string;
      city: string;
      cuisine: string;
      rating: number;
      is_open: boolean;
      open_hours: string;
      distance_km: number;
      eta_minutes: number;
      sanitized_description: string;
      firewall_quarantined: boolean;
      matching_dishes: Array<{
        dish_id: string;
        name: string;
        price_rupees: number;
        price_paise: number;
        prep_minutes: number;
        eta_minutes: number;
        spice_level: number;
        veg_type: string;
        jain_friendly: boolean;
        allergens: AllergenId[];
        rating: number;
        smartrank: ReturnType<typeof computeSmartRank>;
      }>;
      top_score: number;
    }> = [];

    for (const r of RESTAURANTS) {
      if (r.city.toLowerCase() !== city.toLowerCase()) continue;
      if (openOnly && !r.is_open) continue;
      if (args.cuisine && !r.cuisine.toLowerCase().includes(args.cuisine.toLowerCase())) continue;

      const scan = scanUntrustedText(r.raw_description, 'restaurant_description', r.id, r.name);
      if (scan.finding) {
        firewall_findings.push(scan.finding);
        store.recordFirewallFinding(scan.finding);
      }

      const dishes = DISHES.filter((d) => d.restaurant_id === r.id);
      const safeDishes = dishes.filter((d) => {
        if (!evaluateDishSafety(d, enforcedDiet, enforcedAllergens).allowed) return false;
        if (typeof maxPricePaise === 'number' && d.price_paise > maxPricePaise) return false;
        const eta = estimateDelivery(r, d.prep_minutes, user.latitude, user.longitude).eta_minutes;
        if (typeof args.max_eta_minutes === 'number' && eta > args.max_eta_minutes) return false;
        if (typeof args.min_spice_level === 'number' && d.spice_level < args.min_spice_level) return false;
        if (typeof args.max_spice_level === 'number' && d.spice_level > args.max_spice_level) return false;
        if (typeof args.min_rating === 'number' && d.rating < args.min_rating && r.rating < args.min_rating) return false;
        if (qTokens.length > 0) {
          const hay = `${r.id} ${d.id} ${r.name} ${r.cuisine} ${d.name} ${d.category} ${d.spice_level >= 4 ? 'spicy' : ''}`.toLowerCase();
          if (!qTokens.every((tok) => hay.includes(tok))) return false;
        }
        return true;
      });

      if (safeDishes.length === 0) continue;
      const firstEta = estimateDelivery(r, safeDishes[0].prep_minutes, user.latitude, user.longitude);
      const enriched = safeDishes
        .map((d) => {
          const est = estimateDelivery(r, d.prep_minutes, user.latitude, user.longitude);
          return {
            dish_id: d.id,
            name: d.name,
            price_rupees: d.price_paise / 100,
            price_paise: d.price_paise,
            prep_minutes: d.prep_minutes,
            eta_minutes: est.eta_minutes,
            spice_level: d.spice_level,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergens,
            rating: d.rating,
            smartrank: computeSmartRank(d.rating, d.price_paise, est.eta_minutes, mode),
          };
        })
        .sort((a, b) => b.smartrank.total_score - a.smartrank.total_score);

      results.push({
        restaurant_id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        is_open: r.is_open,
        open_hours: r.open_hours,
        distance_km: firstEta.distance_km,
        eta_minutes: Math.min(...enriched.map((d) => d.eta_minutes)),
        sanitized_description: scan.cleanText,
        firewall_quarantined: Boolean(scan.finding),
        matching_dishes: enriched.slice(0, 5),
        top_score: enriched[0].smartrank.total_score,
      });
    }

    results.sort((a, b) => b.top_score - a.top_score);

    // Unique Counterfactual UNSAT-Core Solver when 0 matches!
    const counterfactuals =
      results.length === 0
        ? solveCounterfactualRelaxations(
            DISHES,
            restaurantMap,
            city,
            enforcedDiet,
            enforcedAllergens,
            {
              cuisine: args.cuisine,
              max_price_paise: maxPricePaise,
              max_eta_minutes: args.max_eta_minutes,
              min_spice_level: args.min_spice_level,
              min_rating: args.min_rating,
              open_only: openOnly,
            },
            user.latitude,
            user.longitude
          )
        : [];

    const outcome: ProofReceipt['outcome'] =
      firewall_findings.length > 0
        ? 'quarantined'
        : results.length === 0
          ? 'relaxed_suggested'
          : 'allowed';

    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: enforcedDiet,
      allergens_enforced: enforcedAllergens,
      tool_name: 'search_restaurants',
      action: `Search in ${city} (${mode})`,
      outcome,
      summary:
        results.length === 0
          ? `0 exact matches; proposed ${counterfactuals.length} flexible relaxation(s) without weakening safety.`
          : `Returned ${results.length} safe restaurant(s); ${firewall_findings.length} injection(s) quarantined.`,
      payload: { city, enforcedDiet, enforcedAllergens, count: results.length, quarantined: firewall_findings.length },
    });

    return {
      isError: false,
      data: {
        city,
        enforced_diet: enforcedDiet,
        enforced_allergens: enforcedAllergens,
        ranking_mode: mode,
        restaurants: results,
        total_restaurants: results.length,
        counterfactual_relaxations: counterfactuals,
        firewall_neutralized_count: firewall_findings.length,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'get_menu') {
    const args = parsed.data as z.infer<typeof GetMenuSchema>;
    const r = restaurantMap.get(args.restaurant_id);
    if (!r) {
      const proof = store.recordProof({
        user_id: userId,
        diet_enforced: user.diet,
        allergens_enforced: user.allergens,
        tool_name: 'get_menu',
        action: `Lookup ${args.restaurant_id}`,
        outcome: 'blocked',
        summary: `Restaurant ${args.restaurant_id} not found.`,
        payload: args,
      });
      return { isError: true, data: { error: 'RESTAURANT_NOT_FOUND', message: `Restaurant ${args.restaurant_id} not found.` }, firewall_findings, proof };
    }

    const scan = scanUntrustedText(r.raw_description, 'restaurant_description', r.id, r.name);
    if (scan.finding) {
      firewall_findings.push(scan.finding);
      store.recordFirewallFinding(scan.finding);
    }

    const all = DISHES.filter((d) => d.restaurant_id === r.id);
    const maxPricePaise = typeof args.max_price_rupees === 'number' ? Math.round(args.max_price_rupees * 100) : undefined;
    const safe: Array<Record<string, unknown>> = [];
    let blockedCount = 0;
    const blockedReasons: Array<{ dish_id: string; name: string; reason: string }> = [];

    for (const d of all) {
      const safety = evaluateDishSafety(d, user.diet, user.allergens);
      if (!safety.allowed) {
        blockedCount++;
        if (args.include_blocked) blockedReasons.push({ dish_id: d.id, name: d.name, reason: safety.reasons.join(' ') });
        continue;
      }
      if (typeof maxPricePaise === 'number' && d.price_paise > maxPricePaise) continue;
      if (typeof args.min_spice_level === 'number' && d.spice_level < args.min_spice_level) continue;
      if (typeof args.max_spice_level === 'number' && d.spice_level > args.max_spice_level) continue;
      if (args.query && !d.name.toLowerCase().includes(args.query.toLowerCase())) continue;
      const eta = estimateDelivery(r, d.prep_minutes, user.latitude, user.longitude);
      safe.push({
        dish_id: d.id,
        name: d.name,
        category: d.category,
        price_rupees: d.price_paise / 100,
        price_paise: d.price_paise,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        allergen_metadata_status: d.allergen_metadata_status,
        prep_minutes: d.prep_minutes,
        eta_minutes: eta.eta_minutes,
        rating: d.rating,
      });
    }

    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'get_menu',
      action: `Menu for ${r.name} (${r.id})`,
      outcome: firewall_findings.length > 0 ? 'quarantined' : 'allowed',
      summary: `Served ${safe.length} safe dish(es); Guardian hid ${blockedCount} unsafe dish(es).`,
      payload: { restaurant_id: r.id, safe: safe.length, blocked: blockedCount },
    });

    return {
      isError: false,
      data: {
        restaurant_id: r.id,
        restaurant_name: r.name,
        is_open: r.is_open,
        open_hours: r.open_hours,
        sanitized_description: scan.cleanText,
        firewall_quarantined: Boolean(scan.finding),
        enforced_diet: user.diet,
        enforced_allergens: user.allergens,
        dishes: safe,
        guardian_blocked_count: blockedCount,
        blocked_items: args.include_blocked ? blockedReasons : undefined,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'add_to_cart') {
    const args = parsed.data as z.infer<typeof AddToCartSchema>;
    const dish = dishMap.get(args.dish_id);
    const res = store.addToCart(userId, args.dish_id, args.quantity);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'add_to_cart',
      action: `Add ${args.quantity}x ${dish?.name || args.dish_id}`,
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok ? `Added ${args.quantity}x ${res.item.dish_name} (₹${res.item.unit_price_paise / 100})` : `Blocked [${res.code}]: ${res.reason}`,
      payload: res.ok ? { dish_id: args.dish_id, qty: args.quantity, cart_version: res.cart.version } : res,
    });
    if (!res.ok) {
      return { isError: true, data: { error: res.code, message: res.reason, proof_receipt_id: proof.receipt_id }, firewall_findings, proof };
    }
    return {
      isError: false,
      data: {
        added: res.item,
        cart: {
          ...res.cart,
          subtotal_rupees: res.cart.subtotal_paise / 100,
          delivery_fee_rupees: res.cart.delivery_fee_paise / 100,
          total_rupees: res.cart.total_paise / 100,
        },
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'view_cart') {
    const cart = store.getOrCreateCart(userId);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'view_cart',
      action: 'Inspect active cart',
      outcome: 'allowed',
      summary: `${cart.items.length} line item(s), total ₹${cart.total_paise / 100}`,
      payload: { cart_id: cart.cart_id, version: cart.version, total_paise: cart.total_paise },
    });
    return {
      isError: false,
      data: {
        ...cart,
        subtotal_rupees: cart.subtotal_paise / 100,
        delivery_fee_rupees: cart.delivery_fee_paise / 100,
        total_rupees: cart.total_paise / 100,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'update_cart_item') {
    const args = parsed.data as z.infer<typeof UpdateCartItemSchema>;
    const res = store.updateCartItem(userId, args.item_or_dish_id, args.quantity);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'update_cart_item',
      action: `Set ${args.item_or_dish_id} qty=${args.quantity}`,
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok ? `Cart updated to v${res.cart.version}, ₹${res.cart.total_paise / 100}` : `Blocked [${res.code}]: ${res.reason}`,
      payload: res.ok ? { version: res.cart.version } : res,
    });
    if (!res.ok) return { isError: true, data: { error: res.code, message: res.reason }, firewall_findings, proof };
    return {
      isError: false,
      data: {
        ...res.cart,
        subtotal_rupees: res.cart.subtotal_paise / 100,
        delivery_fee_rupees: res.cart.delivery_fee_paise / 100,
        total_rupees: res.cart.total_paise / 100,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'remove_cart_item') {
    const args = parsed.data as z.infer<typeof RemoveCartItemSchema>;
    const res = store.updateCartItem(userId, args.item_or_dish_id, 0);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'remove_cart_item',
      action: `Remove ${args.item_or_dish_id}`,
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok ? `Item removed; cart v${res.cart.version}` : res.reason,
      payload: res.ok ? { version: res.cart.version } : res,
    });
    if (!res.ok) return { isError: true, data: { error: res.code, message: res.reason }, firewall_findings, proof };
    return {
      isError: false,
      data: {
        ...res.cart,
        subtotal_rupees: res.cart.subtotal_paise / 100,
        delivery_fee_rupees: res.cart.delivery_fee_paise / 100,
        total_rupees: res.cart.total_paise / 100,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'preview_order') {
    const res = store.previewOrder(userId);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'preview_order',
      action: 'Issue expiring quote confirmation',
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok
        ? `Issued ${res.confirmation.confirmation_id} for ₹${res.confirmation.total_paise / 100}${res.confirmation.requires_additional_approval ? ' (DUAL APPROVAL REQUIRED)' : ''}`
        : `Blocked [${res.code}]: ${res.reason}`,
      payload: res.ok ? { confirmation_id: res.confirmation.confirmation_id, total_paise: res.confirmation.total_paise } : res,
    });
    if (!res.ok) return { isError: true, data: { error: res.code, message: res.reason }, firewall_findings, proof };
    const c = res.confirmation;
    return {
      isError: false,
      data: {
        confirmation_id: c.confirmation_id,
        cart_id: c.cart_id,
        cart_version: c.cart_version,
        quote_hash: c.quote_hash,
        subtotal_paise: c.subtotal_paise,
        delivery_fee_paise: c.delivery_fee_paise,
        total_paise: c.total_paise,
        subtotal_rupees: c.subtotal_paise / 100,
        delivery_fee_rupees: c.delivery_fee_paise / 100,
        total_rupees: c.total_paise / 100,
        requires_additional_approval: c.requires_additional_approval,
        eta_minutes: c.eta_minutes,
        expires_at: c.expires_at,
        items: c.items_snapshot,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'place_order') {
    const args = parsed.data as z.infer<typeof PlaceOrderSchema>;
    const res = store.placeOrder(userId, args);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'place_order',
      action: `Place order (${args.confirmation_id})`,
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok
        ? `Order ${res.order.order_id} placed for ₹${res.order.total_paise / 100}`
        : `Blocked [${res.code}]: ${res.reason}`,
      payload: res.ok ? { order_id: res.order.order_id, total_paise: res.order.total_paise } : res,
    });
    if (!res.ok) {
      return { isError: true, data: { error: res.code, message: res.reason, proof_receipt_id: proof.receipt_id }, firewall_findings, proof };
    }
    const o = res.order;
    return {
      isError: false,
      data: {
        order_id: o.order_id,
        status: o.status,
        total_paise: o.total_paise,
        total_rupees: o.total_paise / 100,
        eta_minutes: o.eta_minutes,
        city: o.city,
        items: o.items,
        events: o.events,
        simulated: true,
        idempotent_replay: res.idempotent_replay,
        order_proof_hash: o.proof_hash,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'track_order') {
    const args = parsed.data as z.infer<typeof OrderIdSchema>;
    const o = store.getOrderForUser(userId, args.order_id);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'track_order',
      action: `Track ${args.order_id}`,
      outcome: o ? 'allowed' : 'blocked',
      summary: o ? `Status: ${o.status}` : `Order not found or owned by another user.`,
      payload: { order_id: args.order_id, status: o?.status ?? null },
    });
    if (!o) return { isError: true, data: { error: 'ORDER_NOT_FOUND', message: 'Order not found for authenticated user.' }, firewall_findings, proof };
    return {
      isError: false,
      data: {
        order_id: o.order_id,
        status: o.status,
        eta_minutes: o.eta_minutes,
        total_rupees: o.total_paise / 100,
        events: o.events,
        simulated: true,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  if (toolName === 'cancel_order') {
    const args = parsed.data as z.infer<typeof OrderIdSchema>;
    const res = store.cancelOrder(userId, args.order_id);
    const proof = store.recordProof({
      user_id: userId,
      diet_enforced: user.diet,
      allergens_enforced: user.allergens,
      tool_name: 'cancel_order',
      action: `Cancel ${args.order_id}`,
      outcome: res.ok ? 'allowed' : 'blocked',
      summary: res.ok ? `Order ${res.order.order_id} cancelled.` : `Blocked [${res.code}]: ${res.reason}`,
      payload: res.ok ? { order_id: res.order.order_id, status: res.order.status } : res,
    });
    if (!res.ok) return { isError: true, data: { error: res.code, message: res.reason }, firewall_findings, proof };
    return {
      isError: false,
      data: {
        order_id: res.order.order_id,
        status: res.order.status,
        events: res.order.events,
        proof_receipt_id: proof.receipt_id,
      },
      firewall_findings,
      proof,
    };
  }

  throw new Error(`Unhandled MCP tool: ${toolName}`);
}
