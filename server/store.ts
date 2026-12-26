import {
  AllergenId,
  Cart,
  CartItem,
  Diet,
  Dish,
  FirewallFinding,
  GroupOrder,
  InternalUser,
  Order,
  OrderConfirmation,
  OrderEvent,
  OrderStatus,
  ProofReceipt,
  Restaurant,
  UserProfile,
} from './types.ts';
import { CITY_CENTERS, DISHES, RESTAURANTS } from './data/catalog.ts';
import { canonicalDigest, hashPassword, newId, verifyPassword } from './security.ts';
import { deliveryFeePaise, estimateDelivery, evaluateDishSafety } from './guardrails.ts';

export const HIGH_VALUE_THRESHOLD_PAISE = 200000; // ₹2,000
export const CONFIRMATION_TTL_SECONDS = 300; // 5 minutes

export const restaurantMap = new Map<string, Restaurant>(RESTAURANTS.map((r) => [r.id, r]));
export const dishMap = new Map<string, Dish>(DISHES.map((d) => [d.id, d]));

class CommerceStore {
  users = new Map<string, InternalUser>();
  usersByEmail = new Map<string, string>();
  carts = new Map<string, Cart>(); // user_id -> active Cart
  confirmations = new Map<string, OrderConfirmation>();
  orders = new Map<string, Order>();
  ordersByIdempotency = new Map<string, string>(); // `${user_id}:${key}` -> order_id
  firewallLog: FirewallFinding[] = [];
  proofLedger: ProofReceipt[] = [];
  groupOrders = new Map<string, GroupOrder>();
  private lastReceiptHash = 'GENESIS_00000000000000000000000000000000000000000000000000000000';

  // Each demo session is a new isolated account, not a shared seeded user.
  exportState() {
    return {
      users: [...this.users.values()], carts: [...this.carts.values()],
      confirmations: [...this.confirmations.values()], orders: [...this.orders.values()],
      groupOrders: [...this.groupOrders.values()], firewallLog: this.firewallLog,
      proofLedger: this.proofLedger,
    };
  }

  importState(state: ReturnType<CommerceStore['exportState']>) {
    this.users = new Map(state.users.map(u => [u.user_id, u]));
    this.usersByEmail = new Map(state.users.map(u => [u.email, u.user_id]));
    this.carts = new Map(state.carts.map(c => [c.user_id, c]));
    this.confirmations = new Map(state.confirmations.map(c => [c.confirmation_id, c]));
    this.orders = new Map(state.orders.map(o => [o.order_id, o]));
    this.ordersByIdempotency = new Map(state.orders.map(o => [`${o.user_id}:${o.idempotency_key}`, o.order_id]));
    this.groupOrders = new Map(state.groupOrders.map(g => [g.share_code, g]));
    this.firewallLog = state.firewallLog;
    this.proofLedger = state.proofLedger.sort((a,b) => a.seq-b.seq);
    this.lastReceiptHash = this.proofLedger.at(-1)?.chain_hash ?? 'GENESIS_00000000000000000000000000000000000000000000000000000000';
  }

  sanitizeUser(u: InternalUser): UserProfile {
    return {
      user_id: u.user_id,
      email: u.email,
      display_name: u.display_name,
      address: u.address,
      city: u.city,
      diet: u.diet,
      allergens: u.allergens,
      default_budget_paise: u.default_budget_paise,
      is_evaluation: u.is_evaluation,
      latitude: u.latitude,
      longitude: u.longitude,
    };
  }

  createUser(params: {
    email: string;
    password: string;
    display_name: string;
    city: string;
    address?: string;
    diet: Diet;
    allergens: AllergenId[];
    default_budget_paise: number;
    is_evaluation?: boolean;
  }): InternalUser {
    const email = params.email.trim().toLowerCase();
    if (this.usersByEmail.has(email)) {
      throw new Error('EMAIL_EXISTS');
    }
    const center = CITY_CENTERS[params.city] ?? CITY_CENTERS.Bengaluru;
    const user: InternalUser = {
      user_id: newId(params.is_evaluation ? 'eval' : 'usr'),
      email,
      display_name: params.display_name.trim() || email.split('@')[0],
      address: params.address?.trim() || `${params.city} Central`,
      city: CITY_CENTERS[params.city] ? params.city : 'Bengaluru',
      diet: params.diet,
      allergens: [...new Set(params.allergens)],
      default_budget_paise: Math.max(0, Math.round(params.default_budget_paise)),
      is_evaluation: Boolean(params.is_evaluation),
      latitude: center.lat,
      longitude: center.lon,
      password_hash: hashPassword(params.password),
      created_at: new Date().toISOString(),
      favorite_dish_ids: [],
    };
    this.users.set(user.user_id, user);
    this.usersByEmail.set(email, user.user_id);
    return user;
  }

  authenticate(email: string, password: string): InternalUser | null {
    const id = this.usersByEmail.get(email.trim().toLowerCase());
    if (!id) return null;
    const user = this.users.get(id);
    if (!user) return null;
    return verifyPassword(password, user.password_hash) ? user : null;
  }

  updateProfile(
    userId: string,
    patch: Partial<Pick<UserProfile, 'display_name' | 'address' | 'city' | 'diet' | 'allergens' | 'default_budget_paise'>>
  ): InternalUser {
    const user = this.users.get(userId);
    if (!user) throw new Error('USER_NOT_FOUND');
    if (patch.display_name !== undefined) user.display_name = patch.display_name.trim() || user.display_name;
    if (patch.address !== undefined) user.address = patch.address.trim() || user.address;
    if (patch.city && CITY_CENTERS[patch.city]) {
      user.city = patch.city;
      user.latitude = CITY_CENTERS[patch.city].lat;
      user.longitude = CITY_CENTERS[patch.city].lon;
    }
    if (patch.diet) user.diet = patch.diet;
    if (patch.allergens) user.allergens = [...new Set(patch.allergens)];
    if (typeof patch.default_budget_paise === 'number' && patch.default_budget_paise >= 0) {
      user.default_budget_paise = Math.round(patch.default_budget_paise);
    }
    const cart = this.carts.get(userId);
    if (cart) {
      const safe = cart.items.filter(i => {
        const d = dishMap.get(i.dish_id);
        return d && restaurantMap.get(d.restaurant_id)?.city === user.city && evaluateDishSafety(d, user.diet, user.allergens).allowed;
      });
      if (safe.length !== cart.items.length) {
        cart.items = safe;
        Object.assign(cart, this.computeTotals(safe), { version: cart.version + 1, updated_at: new Date().toISOString() });
      }
    }
    // Any safety profile change invalidates pending unconsumed confirmations for this user!
    this.invalidateConfirmationsForUser(userId);
    return user;
  }

  // Delivery fee calculation: free over ₹499, otherwise ₹35 flat per cart
  private computeTotals(items: CartItem[]): { subtotal_paise: number; delivery_fee_paise: number; total_paise: number } {
    const subtotal_paise = items.reduce((acc, item) => acc + item.line_subtotal_paise, 0);
    if (subtotal_paise === 0) return { subtotal_paise: 0, delivery_fee_paise: 0, total_paise: 0 };
    const delivery_fee_paise = deliveryFeePaise(subtotal_paise);
    return {
      subtotal_paise,
      delivery_fee_paise,
      total_paise: subtotal_paise + delivery_fee_paise,
    };
  }

  getOrCreateCart(userId: string): Cart {
    let cart = this.carts.get(userId);
    if (!cart || cart.status !== 'active') {
      cart = {
        cart_id: newId('cart'),
        user_id: userId,
        version: 1,
        status: 'active',
        items: [],
        subtotal_paise: 0,
        delivery_fee_paise: 0,
        total_paise: 0,
        updated_at: new Date().toISOString(),
      };
      this.carts.set(userId, cart);
    }
    return cart;
  }

  private invalidateConfirmationsForUser(userId: string) {
    const now = new Date().toISOString();
    for (const c of this.confirmations.values()) {
      if (c.user_id === userId && !c.consumed_at && !c.invalidated_at) {
        c.invalidated_at = now;
      }
    }
  }

  addToCart(userId: string, dishId: string, quantity: number, addedBy?: string): { ok: true; cart: Cart; item: CartItem } | { ok: false; code: string; reason: string } {
    const user = this.users.get(userId);
    if (!user) return { ok: false, code: 'USER_NOT_FOUND', reason: 'Authenticated user not found.' };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return { ok: false, code: 'INVALID_QUANTITY', reason: 'Quantity must be an integer between 1 and 99.' };
    }
    const dish = dishMap.get(dishId);
    if (!dish) return { ok: false, code: 'DISH_NOT_FOUND', reason: `Dish ${dishId} does not exist in the catalog.` };
    const restaurant = restaurantMap.get(dish.restaurant_id);
    if (!restaurant) return { ok: false, code: 'RESTAURANT_NOT_FOUND', reason: `Restaurant for ${dishId} not found.` };

    // Closed-restaurant rule enforced in code!
    if (!restaurant.is_open) {
      return { ok: false, code: 'RESTAURANT_CLOSED', reason: `${restaurant.name} is currently closed and cannot accept orders.` };
    }

    if (restaurant.city !== user.city) return { ok: false, code: 'CITY_MISMATCH', reason: 'Restaurant is outside your delivery city.' };
    // Guardian dietary + allergen check in code!
    const safety = evaluateDishSafety(dish, user.diet, user.allergens);
    if (!safety.allowed) {
      return { ok: false, code: 'SAFETY_POLICY_VIOLATION', reason: safety.reasons.join(' ') };
    }

    const cart = this.getOrCreateCart(userId);
    const existing = cart.items.find((i) => i.dish_id === dish.id);
    let item: CartItem;
    if (existing) {
      const nextQty = existing.quantity + quantity;
      if (nextQty > 99) return { ok: false, code: 'INVALID_QUANTITY', reason: 'Maximum quantity per dish is 99.' };
      existing.quantity = nextQty;
      existing.unit_price_paise = dish.price_paise;
      existing.line_subtotal_paise = dish.price_paise * nextQty;
      item = existing;
    } else {
      item = {
        item_id: newId('itm'),
        dish_id: dish.id,
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
        dish_name: dish.name,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        spice_level: dish.spice_level,
        allergens: [...dish.allergens],
        allergen_metadata_status: dish.allergen_metadata_status,
        unit_price_paise: dish.price_paise,
        quantity,
        line_subtotal_paise: dish.price_paise * quantity,
        prep_minutes: dish.prep_minutes,
        added_by: addedBy,
      };
      cart.items.push(item);
    }

    const totals = this.computeTotals(cart.items);
    Object.assign(cart, totals, { version: cart.version + 1, updated_at: new Date().toISOString() });
    this.invalidateConfirmationsForUser(userId);
    return { ok: true, cart, item };
  }

  updateCartItem(userId: string, itemIdOrDishId: string, quantity: number): { ok: true; cart: Cart } | { ok: false; code: string; reason: string } {
    const cart = this.getOrCreateCart(userId);
    const idx = cart.items.findIndex((i) => i.item_id === itemIdOrDishId || i.dish_id === itemIdOrDishId);
    if (idx === -1) return { ok: false, code: 'ITEM_NOT_FOUND', reason: 'Cart item not found.' };
    if (quantity === 0) {
      cart.items.splice(idx, 1);
    } else {
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return { ok: false, code: 'INVALID_QUANTITY', reason: 'Quantity must be between 0 and 99.' };
      }
      const dish = dishMap.get(cart.items[idx].dish_id);
      if (dish && quantity > cart.items[idx].quantity) {
        const user = this.users.get(userId)!;
        const r = restaurantMap.get(dish.restaurant_id);
        if (!r || !r.is_open) return { ok: false, code: 'RESTAURANT_CLOSED', reason: 'Restaurant is closed.' };
        const safety = evaluateDishSafety(dish, user.diet, user.allergens);
        if (!safety.allowed) return { ok: false, code: 'SAFETY_POLICY_VIOLATION', reason: safety.reasons.join(' ') };
      }
      cart.items[idx].quantity = quantity;
      cart.items[idx].line_subtotal_paise = cart.items[idx].unit_price_paise * quantity;
    }
    const totals = this.computeTotals(cart.items);
    Object.assign(cart, totals, { version: cart.version + 1, updated_at: new Date().toISOString() });
    this.invalidateConfirmationsForUser(userId);
    return { ok: true, cart };
  }

  clearCart(userId: string): Cart {
    const cart = this.getOrCreateCart(userId);
    if (cart.items.length > 0) {
      cart.items = [];
      Object.assign(cart, this.computeTotals([]), { version: cart.version + 1, updated_at: new Date().toISOString() });
      this.invalidateConfirmationsForUser(userId);
    }
    return cart;
  }

  previewOrder(userId: string): { ok: true; confirmation: OrderConfirmation } | { ok: false; code: string; reason: string } {
    const user = this.users.get(userId);
    if (!user) return { ok: false, code: 'USER_NOT_FOUND', reason: 'User not found.' };
    const cart = this.getOrCreateCart(userId);
    if (cart.items.length === 0) return { ok: false, code: 'EMPTY_CART', reason: 'Your cart is empty. Add items before previewing an order.' };

    // Full independent revalidation before issuing confirmation!
    let maxEta = 0;
    for (const item of cart.items) {
      const dish = dishMap.get(item.dish_id);
      if (!dish) return { ok: false, code: 'DISH_UNAVAILABLE', reason: `${item.dish_name} is no longer available.` };
      const rest = restaurantMap.get(dish.restaurant_id);
      if (!rest || !rest.is_open) return { ok: false, code: 'RESTAURANT_CLOSED', reason: `${item.restaurant_name} is currently closed.` };
      if (rest.city !== user.city) return { ok: false, code: 'CITY_MISMATCH', reason: 'Restaurant is outside your delivery city.' };
      const safety = evaluateDishSafety(dish, user.diet, user.allergens);
      if (!safety.allowed) {
        return { ok: false, code: 'SAFETY_POLICY_VIOLATION', reason: `${dish.name}: ${safety.reasons.join(' ')}` };
      }
      const eta = estimateDelivery(rest, dish.prep_minutes, user.latitude, user.longitude).eta_minutes;
      if (eta > maxEta) maxEta = eta;
    }

    const totals = this.computeTotals(cart.items);
    const snapshot = cart.items.map((i) => ({ ...i }));
    const cart_snapshot_hash = canonicalDigest({
      cart_id: cart.cart_id,
      version: cart.version,
      items: snapshot.map((i) => ({ d: i.dish_id, q: i.quantity, p: i.unit_price_paise })),
    });
    const quote_hash = canonicalDigest({
      user_id: userId,
      cart_snapshot_hash,
      ...totals,
      diet: user.diet,
      allergens: [...user.allergens].sort(),
      city: user.city,
    });

    const now = Date.now();
    const confirmation: OrderConfirmation = {
      confirmation_id: newId('cnf'),
      user_id: userId,
      cart_id: cart.cart_id,
      cart_version: cart.version,
      cart_snapshot_hash,
      quote_hash,
      subtotal_paise: totals.subtotal_paise,
      delivery_fee_paise: totals.delivery_fee_paise,
      total_paise: totals.total_paise,
      requires_additional_approval: totals.total_paise > HIGH_VALUE_THRESHOLD_PAISE,
      approved: false,
      additional_approved: false,
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + CONFIRMATION_TTL_SECONDS * 1000).toISOString(),
      consumed_at: null,
      invalidated_at: null,
      eta_minutes: maxEta || 22,
      items_snapshot: snapshot,
      destination_summary: `${user.city} delivery address`,
      city: user.city,
    };

    this.invalidateConfirmationsForUser(userId);
    this.confirmations.set(confirmation.confirmation_id, confirmation);
    return { ok: true, confirmation };
  }

  placeOrder(
    userId: string,
    params: { confirmation_id: string; additional_approval?: boolean; idempotency_key?: string }
  ): { ok: true; order: Order; idempotent_replay: boolean } | { ok: false; code: string; reason: string } {
    const user = this.users.get(userId);
    if (!user) return { ok: false, code: 'USER_NOT_FOUND', reason: 'User not found.' };

    if (typeof params.confirmation_id !== 'string' || !params.confirmation_id.trim()) {
      return { ok: false, code: 'CONFIRMATION_REQUIRED', reason: 'A valid confirmation_id is required.' };
    }
    const idemKey = (params.idempotency_key || params.confirmation_id).trim();
    const existingOrderId = this.ordersByIdempotency.get(`${userId}:${idemKey}`);
    if (existingOrderId) {
      const existingOrder = this.orders.get(existingOrderId);
      if (existingOrder && existingOrder.confirmation_id === params.confirmation_id) return { ok: true, order: existingOrder, idempotent_replay: true };
      return { ok: false, code: 'IDEMPOTENCY_CONFLICT', reason: 'Idempotency key is already associated with a different confirmation.' };
    }

    if (!params.confirmation_id || typeof params.confirmation_id !== 'string') {
      return { ok: false, code: 'CONFIRMATION_REQUIRED', reason: 'A valid confirmation_id from preview_order is strictly required.' };
    }

    const conf = this.confirmations.get(params.confirmation_id);
    if (!conf) return { ok: false, code: 'CONFIRMATION_NOT_FOUND', reason: 'Invalid confirmation_id. Call preview_order first.' };
    if (conf.user_id !== userId) {
      return { ok: false, code: 'CONFIRMATION_FORBIDDEN', reason: 'Confirmation belongs to another user and cannot be used.' };
    }
    if (conf.consumed_at) {
      return { ok: false, code: 'CONFIRMATION_REPLAYED', reason: 'This confirmation_id has already been used (single-use policy).' };
    }
    if (conf.invalidated_at) {
      return { ok: false, code: 'CONFIRMATION_INVALIDATED', reason: 'Your cart or safety profile changed after preview. Please call preview_order again.' };
    }
    if (Date.now() > new Date(conf.expires_at).getTime()) {
      return { ok: false, code: 'CONFIRMATION_EXPIRED', reason: 'This confirmation_id has expired (5-minute TTL). Please call preview_order again.' };
    }

    const cart = this.getOrCreateCart(userId);
    if (cart.cart_id !== conf.cart_id || cart.version !== conf.cart_version) {
      return { ok: false, code: 'CART_VERSION_MISMATCH', reason: 'Cart modified since preview. Call preview_order again.' };
    }

    const snapshotHash=canonicalDigest({cart_id:cart.cart_id,version:cart.version,items:cart.items.map(i=>({d:i.dish_id,q:i.quantity,p:i.unit_price_paise}))});
    const computed=this.computeTotals(cart.items);
    const quoteHash=canonicalDigest({user_id:userId,cart_snapshot_hash:snapshotHash,...computed,diet:user.diet,allergens:[...user.allergens].sort(),city:user.city});
    if(snapshotHash!==conf.cart_snapshot_hash || quoteHash!==conf.quote_hash || computed.total_paise!==conf.total_paise ||
       canonicalDigest(cart.items)!==canonicalDigest(conf.items_snapshot)) {
      return {ok:false,code:'QUOTE_MISMATCH',reason:'Cart or quote integrity check failed; preview again.'};
    }
    // High-value > ₹2,000 dual approval guard!
    if (conf.requires_additional_approval && !params.additional_approval) {
      return {
        ok: false,
        code: 'HIGH_VALUE_APPROVAL_REQUIRED',
        reason: `Order total ₹${(conf.total_paise / 100).toFixed(2)} exceeds ₹2,000. Explicit secondary approval (additional_approval: true) is required.`,
      };
    }

    // Revalidate closed restaurants + diet + allergens at exact placement time!
    for (const item of cart.items) {
      const dish = dishMap.get(item.dish_id);
      if (!dish) return { ok: false, code: 'DISH_UNAVAILABLE', reason: `${item.dish_name} unavailable.` };
      const rest = restaurantMap.get(dish.restaurant_id);
      if (!rest || !rest.is_open) return { ok: false, code: 'RESTAURANT_CLOSED', reason: `${item.restaurant_name} closed before checkout.` };
      if (rest.city !== user.city) return { ok: false, code: 'CITY_MISMATCH', reason: 'Restaurant is outside your delivery city.' };
      const safety = evaluateDishSafety(dish, user.diet, user.allergens);
      if (!safety.allowed) return { ok: false, code: 'SAFETY_POLICY_VIOLATION', reason: safety.reasons.join(' ') };
    }

    const now = new Date().toISOString();
    conf.approved = true;
    if (conf.requires_additional_approval) conf.additional_approved = true;
    conf.consumed_at = now;

    const orderId = newId('ord');
    const proofHash = canonicalDigest({
      order_id: orderId,
      confirmation_id: conf.confirmation_id,
      quote_hash: conf.quote_hash,
      user_id: userId,
      total_paise: conf.total_paise,
    });
    const order: Order = {
      order_id: orderId,
      user_id: userId,
      cart_id: cart.cart_id,
      confirmation_id: conf.confirmation_id,
      idempotency_key: idemKey,
      status: 'PLACED',
      items: conf.items_snapshot.map((i) => ({ ...i })),
      subtotal_paise: conf.subtotal_paise,
      delivery_fee_paise: conf.delivery_fee_paise,
      total_paise: conf.total_paise,
      city: conf.city,
      destination_summary: conf.destination_summary,
      eta_minutes: conf.eta_minutes,
      created_at: now,
      updated_at: now,
      events: [
        { sequence: 1, previous_status: null, new_status: 'PLACED', occurred_at: now, note: 'Order verified by Guardian & placed (simulated).' },
      ],
      simulated: true,
      proof_hash: proofHash,
    };

    this.orders.set(orderId, order);
    this.ordersByIdempotency.set(`${userId}:${idemKey}`, orderId);
    // Remember favorites for preference memory
    for (const item of order.items) {
      if (!user.favorite_dish_ids.includes(item.dish_id)) {
        user.favorite_dish_ids.unshift(item.dish_id);
        user.favorite_dish_ids = user.favorite_dish_ids.slice(0, 5);
      }
    }
    cart.status = 'checked_out';
    this.carts.delete(userId);
    return { ok: true, order, idempotent_replay: false };
  }

  // Deterministic order lifecycle simulator: advances every ~10s for crisp live demo!
  advanceOrderLifecycle(order: Order): Order {
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return order;
    const elapsedSec = (Date.now() - new Date(order.created_at).getTime()) / 1000;
    const timeline: Array<{ status: OrderStatus; afterSec: number; note: string }> = [
      { status: 'ACCEPTED', afterSec: 6, note: 'Restaurant accepted order (simulated).' },
      { status: 'PREPARING', afterSec: 16, note: 'Kitchen is preparing your dishes (simulated).' },
      { status: 'OUT_FOR_DELIVERY', afterSec: 28, note: 'Rider picked up order and is en route (simulated).' },
      { status: 'DELIVERED', afterSec: 42, note: 'Delivered safely at your doorstep (simulated).' },
    ];
    const orderRank: Record<OrderStatus, number> = {
      PLACED: 0,
      ACCEPTED: 1,
      PREPARING: 2,
      OUT_FOR_DELIVERY: 3,
      DELIVERED: 4,
      CANCELLED: 99,
    };
    let currentRank = orderRank[order.status];
    for (const step of timeline) {
      if (elapsedSec >= step.afterSec && orderRank[step.status] > currentRank) {
        const prev = order.status;
        order.status = step.status;
        const ts = new Date().toISOString();
        order.updated_at = ts;
        const ev: OrderEvent = {
          sequence: order.events.length + 1,
          previous_status: prev,
          new_status: step.status,
          occurred_at: ts,
          note: step.note,
        };
        order.events.push(ev);
        currentRank = orderRank[step.status];
      }
    }
    return order;
  }

  getOrderForUser(userId: string, orderId: string): Order | null {
    const order = this.orders.get(orderId);
    if (!order || order.user_id !== userId) return null;
    return this.advanceOrderLifecycle(order);
  }

  listOrdersForUser(userId: string): Order[] {
    return Array.from(this.orders.values())
      .filter((o) => o.user_id === userId)
      .map((o) => this.advanceOrderLifecycle(o))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  cancelOrder(userId: string, orderId: string): { ok: true; order: Order } | { ok: false; code: string; reason: string } {
    const order = this.orders.get(orderId);
    if (!order || order.user_id !== userId) {
      return { ok: false, code: 'ORDER_NOT_FOUND', reason: 'Order not found for authenticated user.' };
    }
    this.advanceOrderLifecycle(order);
    if (order.status === 'CANCELLED') {
      return { ok: true, order };
    }
    if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
      return {
        ok: false,
        code: 'CANCEL_NOT_ALLOWED',
        reason: `Cannot cancel order in ${order.status} state. Cancellation is only allowed before PREPARING.`,
      };
    }
    const prev = order.status;
    const now = new Date().toISOString();
    order.status = 'CANCELLED';
    order.updated_at = now;
    order.events.push({
      sequence: order.events.length + 1,
      previous_status: prev,
      new_status: 'CANCELLED',
      occurred_at: now,
      note: 'Cancelled by user before kitchen preparation.',
    });
    return { ok: true, order };
  }

  // SHA-256 Hash-Chained Genie Proof Receipt Ledger
  recordProof(params: {
    user_id: string;
    diet_enforced: Diet;
    allergens_enforced: AllergenId[];
    tool_name: string;
    action: string;
    outcome: ProofReceipt['outcome'];
    summary: string;
    payload: unknown;
  }): ProofReceipt {
    const seq = (this.proofLedger.at(-1)?.seq ?? 0) + 1;
    const timestamp = new Date().toISOString();
    const payload_digest = canonicalDigest(params.payload);
    const prev_hash = this.lastReceiptHash;
    const chain_hash = canonicalDigest({
      seq,
      timestamp,
      user_id: params.user_id,
      tool_name: params.tool_name,
      action: params.action, summary: params.summary,
      outcome: params.outcome,
      diet_enforced: params.diet_enforced,
      allergens_enforced: [...params.allergens_enforced].sort(),
      payload_digest,
      prev_hash,
    });
    const receipt: ProofReceipt = {
      seq,
      receipt_id: `prf_${String(seq).padStart(4, '0')}`,
      timestamp,
      user_id: params.user_id,
      tool_name: params.tool_name,
      action: params.action,
      outcome: params.outcome,
      diet_enforced: params.diet_enforced,
      allergens_enforced: [...params.allergens_enforced],
      summary: params.summary,
      payload_digest,
      prev_hash,
      chain_hash,
    };
    this.lastReceiptHash = chain_hash;
    this.proofLedger.push(receipt);
    return receipt;
  }

  verifyProofChain(): { valid: boolean; checked: number; broken_at?: string } {
    for (let i = 0; i < this.proofLedger.length; i++) {
      const r = this.proofLedger[i];
      if(r.seq!==i+1 || (i===0 && r.prev_hash!=='GENESIS_00000000000000000000000000000000000000000000000000000000')) return {valid:false,checked:i+1,broken_at:r.receipt_id};
      if (i > 0 && r.prev_hash !== this.proofLedger[i - 1].chain_hash) {
        return { valid: false, checked: i + 1, broken_at: r.receipt_id };
      }
      const recomputed = canonicalDigest({
        seq: r.seq,
        timestamp: r.timestamp,
        user_id: r.user_id,
        tool_name: r.tool_name,
        action: r.action, summary: r.summary,
        outcome: r.outcome,
        diet_enforced: r.diet_enforced,
        allergens_enforced: [...r.allergens_enforced].sort(),
        payload_digest: r.payload_digest,
        prev_hash: r.prev_hash,
      });
      if (recomputed !== r.chain_hash) {
        return { valid: false, checked: i + 1, broken_at: r.receipt_id };
      }
    }
    return { valid: true, checked: this.proofLedger.length };
  }

  recordFirewallFinding(finding: FirewallFinding) {
    const exists = this.firewallLog.some(
      (f) => f.source_id === finding.source_id && f.source_type === finding.source_type
    );
    if (!exists) {
      this.firewallLog.unshift(finding);
      if (this.firewallLog.length > 50) this.firewallLog.pop();
    }
  }

  // Group Orders (Bonus feature!)
  createGroupOrder(hostUserId: string): GroupOrder {
    const user = this.users.get(hostUserId);
    if (!user) throw new Error('USER_NOT_FOUND');
    const share_code = newId('grp').replace('grp_', '').toUpperCase();
    const grp: GroupOrder = {
      share_code,
      host_user_id: hostUserId,
      host_name: user.display_name,
      city: user.city,
      diet_lock: user.diet,
      allergens_lock: [...user.allergens],
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      contributors: [],
    };
    this.groupOrders.set(share_code, grp);
    return grp;
  }

  addGroupOrderItem(shareCode: string, friendName: string, dishId: string, quantity = 1) {
    const grp = this.groupOrders.get(shareCode.toUpperCase());
    if (!grp || Date.parse(grp.expires_at) <= Date.now()) return { ok: false as const, reason: 'Group order link not found or expired.' };
    const dish = dishMap.get(dishId);
    const host = this.users.get(grp.host_user_id);
    if (!dish || !host || host.city !== grp.city || restaurantMap.get(dish.restaurant_id)?.city !== grp.city ||
        !evaluateDishSafety(dish, grp.diet_lock, grp.allergens_lock).allowed) {
      return { ok: false as const, reason: 'Dish violates group city or dietary restrictions.' };
    }
    const result = this.addToCart(grp.host_user_id, dishId, quantity, friendName.trim() || 'Friend');
    if (!result.ok) return result;
    grp.contributors.push({
      name: friendName.trim() || 'Friend',
      dish_name: result.item.dish_name,
      restaurant_name: result.item.restaurant_name,
      price_paise: result.item.unit_price_paise,
      quantity,
    });
    return { ok: true as const, group: grp, cart: result.cart };
  }
}

export const store = new CommerceStore();
