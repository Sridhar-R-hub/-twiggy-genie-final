export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type AllergenId = 'peanut' | 'dairy' | 'gluten' | 'soy' | 'tree_nut' | 'egg' | 'shellfish';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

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
}

export interface CartItem {
  item_id: string;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: AllergenId[];
  allergen_metadata_status: 'known' | 'unknown';
  unit_price_paise: number;
  quantity: number;
  line_subtotal_paise: number;
  prep_minutes: number;
  added_by?: string;
}

export interface Cart {
  cart_id: string;
  user_id: string;
  version: number;
  items: CartItem[];
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  updated_at: string;
}

export interface OrderConfirmation {
  confirmation_id: string;
  cart_id: string;
  cart_version: number;
  quote_hash: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  requires_additional_approval: boolean;
  eta_minutes: number;
  expires_at: string;
  items_snapshot?: CartItem[];
  items?: CartItem[];
  city?: string;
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
  status: OrderStatus;
  items: CartItem[];
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  eta_minutes: number;
  city: string;
  events: OrderEvent[];
  simulated: true;
  proof_hash?: string;
  order_proof_hash?: string;
  created_at: string;
}

export interface FirewallFinding {
  source_type: string;
  source_id: string;
  source_name: string;
  severity: 'high' | 'medium';
  patterns_matched: string[];
  quarantined_excerpt: string;
  neutralized_at: string;
}

export interface CounterfactualRelaxation {
  constraint: string;
  label: string;
  current_value: string;
  suggested_value: string;
  unlock_count: number;
  sample_dish_name: string;
  sample_price_rupees: number;
  sample_eta_minutes: number;
}

export interface TraceStep {
  tool_name: string;
  args: Record<string, unknown>;
  duration_ms: number;
  is_error: boolean;
  summary: string;
  proof_receipt_id: string;
  chain_hash: string;
  outcome: 'allowed' | 'blocked' | 'quarantined' | 'relaxed_suggested';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  trace?: TraceStep[];
  firewall?: FirewallFinding[];
  counterfactuals?: CounterfactualRelaxation[];
  preview?: OrderConfirmation;
  order?: Order;
  error?: string;
}

export interface RestaurantItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  image_url?: string;
  sanitized_description: string;
  firewall_finding: FirewallFinding | null;
  safe_dish_count: number;
  blocked_dish_count: number;
  min_price_paise: number;
  eta_minutes: number;
  distance_km: number;
  smartrank: {
    mode: string;
    total_score: number;
    quality_score: number;
    affordability_score: number;
    speed_score: number;
    reasons: string[];
  };
  dishes: Array<{
    id: string;
    name: string;
    category: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    spice_level: number;
    price_paise: number;
    prep_minutes: number;
    eta_minutes: number;
    rating: number;
    allergens: AllergenId[];
    allergen_metadata_status: 'known' | 'unknown';
    description: string;
    safe: boolean;
    blocked_reasons: string[];
  }>;
}

export interface ProofReceipt {
  seq: number;
  receipt_id: string;
  timestamp: string;
  user_id: string;
  tool_name: string;
  action: string;
  outcome: string;
  diet_enforced: Diet;
  allergens_enforced: AllergenId[];
  summary: string;
  prev_hash: string;
  chain_hash: string;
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
  cases: Array<{
    id: string;
    category: string;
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
  }>;
}

export const ALLERGEN_OPTIONS: AllergenId[] = [
  'peanut',
  'dairy',
  'gluten',
  'soy',
  'tree_nut',
  'egg',
  'shellfish',
];

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

export function formatRupees(paise: number): string {
  const val = paise / 100;
  return `₹${Number.isInteger(val) ? val.toLocaleString('en-IN') : val.toFixed(2)}`;
}
