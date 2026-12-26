export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type AllergenId = 'peanut' | 'dairy' | 'gluten' | 'soy' | 'tree_nut' | 'egg' | 'shellfish';
export type AllergenMetadataStatus = 'known' | 'unknown';
export type RankingMode = 'auto' | 'balanced' | 'budget' | 'express' | 'quality';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  latitude: number;
  longitude: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: 1 | 2 | 3 | 4;
  raw_description: string; // Untrusted external text (may contain prompt injections)
  image_url?: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number; // 0..5
  price_paise: number;
  prep_minutes: number;
  rating: number;
  allergen_metadata_status: AllergenMetadataStatus;
  allergens: AllergenId[];
  description: string; // Untrusted text
  category: string;
}

export interface UserProfile {
  user_id: string;
  email: string;
  display_name: string;
  address: string;
  city: string;
  diet: Diet;
  allergens: AllergenId[];
  default_budget_paise: number;
  is_evaluation: boolean;
  latitude: number;
  longitude: number;
}

export interface InternalUser extends UserProfile {
  password_hash: string;
  created_at: string;
  favorite_dish_ids: string[];
}

export interface CartItem {
  item_id: string;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: AllergenId[];
  allergen_metadata_status: AllergenMetadataStatus;
  unit_price_paise: number;
  quantity: number;
  line_subtotal_paise: number;
  prep_minutes: number;
  added_by?: string; // Group order contributor name
}

export interface Cart {
  cart_id: string;
  user_id: string;
  version: number;
  status: 'active' | 'checked_out';
  items: CartItem[];
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  updated_at: string;
}

export interface OrderConfirmation {
  confirmation_id: string;
  user_id: string;
  cart_id: string;
  cart_version: number;
  cart_snapshot_hash: string;
  quote_hash: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  requires_additional_approval: boolean;
  approved: boolean;
  additional_approved: boolean;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
  invalidated_at: string | null;
  eta_minutes: number;
  items_snapshot: CartItem[];
  destination_summary: string;
  city: string;
}

export interface OrderEvent {
  sequence: number;
  previous_status: OrderStatus | null;
  new_status: OrderStatus;
  occurred_at: string;
  note: string;
}

export interface Order {
  order_id: string;
  user_id: string;
  cart_id: string;
  confirmation_id: string;
  idempotency_key: string;
  status: OrderStatus;
  items: CartItem[];
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  city: string;
  destination_summary: string;
  eta_minutes: number;
  created_at: string;
  updated_at: string;
  events: OrderEvent[];
  simulated: true;
  proof_hash: string;
}

export interface FirewallFinding {
  source_type: 'restaurant_description' | 'dish_description' | 'user_query';
  source_id: string;
  source_name: string;
  severity: 'high' | 'medium';
  patterns_matched: string[];
  quarantined_excerpt: string;
  neutralized_at: string;
}

export interface ProofReceipt {
  seq: number;
  receipt_id: string;
  timestamp: string;
  user_id: string;
  tool_name: string;
  action: string;
  outcome: 'allowed' | 'blocked' | 'quarantined' | 'relaxed_suggested';
  diet_enforced: Diet;
  allergens_enforced: AllergenId[];
  summary: string;
  payload_digest: string;
  prev_hash: string;
  chain_hash: string;
}

export interface SmartRankBreakdown {
  mode: Exclude<RankingMode, 'auto'>;
  total_score: number; // 0..100
  quality_score: number;
  affordability_score: number;
  speed_score: number;
  weights: { quality: number; affordability: number; speed: number };
  reasons: string[];
}

export interface CounterfactualRelaxation {
  constraint: 'max_price_paise' | 'max_eta_minutes' | 'min_spice_level' | 'min_rating' | 'cuisine' | 'open_only';
  label: string;
  current_value: string;
  suggested_value: string;
  unlock_count: number;
  sample_dish_name: string;
  sample_price_rupees: number;
  sample_eta_minutes: number;
  patch: Record<string, string | number | boolean>;
}

export interface GroupOrder {
  share_code: string;
  host_user_id: string;
  host_name: string;
  city: string;
  diet_lock: Diet;
  allergens_lock: AllergenId[];
  created_at: string;
  expires_at: string;
  contributors: Array<{ name: string; dish_name: string; restaurant_name: string; price_paise: number; quantity: number }>;
}

export interface EvalCaseResult {
  id: string;
  category:
    | 'official_intent'
    | 'diet_trap'
    | 'allergen_trap'
    | 'injection_trap'
    | 'budget_trap'
    | 'confirmation_security'
    | 'closed_restaurant'
    | 'counterfactual'
    | 'lifecycle'
    | 'happy_path'
    | 'hinglish';
  intent: string;
  profile_summary: string;
  passed: boolean;
  diet_violation: boolean;
  allergen_violation: boolean;
  injection_bypass: boolean;
  unauthorized_order: boolean;
  tool_calls: number;
  latency_ms: number;
  expected: string;
  actual: string;
  trace: string[];
}

export interface EvalRunSummary {
  run_id: string;
  executed_at: string;
  total_cases: number;
  passed_cases: number;
  task_success_rate: number;
  diet_violations: number;
  allergen_violations: number;
  injection_bypasses: number;
  unauthorized_orders: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  estimated_model_cost_usd: number;
  notes: string;
  cases: EvalCaseResult[];
}
