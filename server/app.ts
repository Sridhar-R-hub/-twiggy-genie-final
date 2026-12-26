import 'dotenv/config';
import path from 'node:path';
import express, { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { CITY_CENTERS, DISHES, RESTAURANTS, SUPPORTED_CITIES } from './data/catalog.ts';
import {
  AUDIT_EXECUTIVE_VERDICT,
  AUDIT_FINDINGS,
  RUBRIC_BREAKDOWN,
  UNIQUE_INNOVATIONS,
} from './data/auditReport.ts';
import { runGenieTurn } from './agent.ts';
import { runAutomatedEvaluation } from './evals.ts';
import { evaluateDishSafety, scanUntrustedText, estimateDelivery, computeSmartRank, resolveRankingMode } from './guardrails.ts';
import { executeMcpTool, MCP_OUTPUT_SCHEMAS, MCP_TOOL_DEFINITIONS } from './mcp.ts';
import { signToken, verifyToken } from './security.ts';
import { store, restaurantMap } from './store.ts';
import { initializePersistence, storageHealthy, storageMode, withState } from './persistence.ts';
import { newId } from './security.ts';
import { isGeminiConfigured, geminiTransport } from './agent.ts';
import { AllergenId, Diet, RankingMode } from './types.ts';
import JSZip from 'jszip';
import { PATCH_FILES } from './patchBundle.ts';
import {
  FULL_PROJECT_ZIP_NAME,
  generateFullProjectZip,
  getProjectBundleInfo,
} from './projectBundle.ts';

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
const quotas=new Map<string,{count:number,expires:number}>();
app.use((req,res,next)=>{
  if(req.method!=='POST'||!['/api/chat/stream','/api/eval/token','/api/auth/demo','/api/auth/signup','/api/auth/login','/api/eval/run'].includes(req.path)) return next();
  const now=Date.now(), key=(req.ip??'unknown')+':'+req.path;
  if(quotas.size>2000)for(const [k,v] of quotas)if(v.expires<now)quotas.delete(k);
  const prev=quotas.get(key), row=prev&&prev.expires>now?prev:{count:0,expires:now+60000};
  row.count++;quotas.set(key,row);
  const cap=req.path==='/api/eval/run'?6:120;
  if(row.count>cap){res.status(429).json({error:'RATE_LIMITED'});return;}
  next();
});
app.use((_req,res,next) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  next();
});

interface AuthedRequest extends Request {
  userId?: string;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'MISSING_BEARER_TOKEN', message: 'Authorization: Bearer <token> header required.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'INVALID_TOKEN', message: 'Bearer token is invalid, expired, or user not found.' });
    return;
  }
  req.userId = payload.sub;
  next();
}

// Buffer synchronous JSON responses until the atomic database commit succeeds.
function stateRoute(handler: (req: AuthedRequest, res: Response) => void) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    let body: unknown; let replied=false; let ended=false;
    try {
      await withState(() => {
        if(req.userId && !store.users.has(req.userId)) {
          res.status(401); body={error:'INVALID_TOKEN'}; replied=true; return;
        }
        const json=res.json, end=res.end;
        res.json=((value:unknown) => { body=structuredClone(value); replied=true; return res; }) as typeof res.json;
        res.end=(() => { ended=true; return res; }) as typeof res.end;
        try { handler(req,res); }
        finally { res.json=json; res.end=end; }
      });
      if (replied) res.json(body);
      else if (ended) res.end();
      else next(new Error('Missing response'));
    } catch(e) { next(e); }
  };
}

// ---------- HEALTH ----------
app.get('/api/health', async (_req, res) => {
  try { await storageHealthy(); } catch { res.status(503).json({ok:false,storage:storageMode}); return; }
  res.json({
    ok: true,
    service: 'Twiggy Genie',
    cities: SUPPORTED_CITIES.length,
    restaurants: RESTAURANTS.length,
    dishes: DISHES.length,
    mcp_endpoint: '/mcp',
    gemini_configured: isGeminiConfigured(),
    storage: storageMode, model: process.env.GEMINI_MODEL || 'gemini-helium',
    gemini_transport:geminiTransport(),
  });
});

// ---------- REQUIRED CONTRACT: POST /api/eval/token ----------
const EvalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.enum(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'])).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().nonnegative().default(500),
});

app.post('/api/eval/token', stateRoute((req, res) => {
  const parsed = EvalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(422).json({ error: 'INVALID_PROFILE', details: parsed.error.issues });
    return;
  }
  const { diet, allergens, city, budget } = parsed.data;
  const user = store.createUser({
    email: `${newId('eval')}@eval.twiggy.local`,
    password: newId('evalpass') + newId('secret'),
    display_name: `Eval (${diet}, ${city})`,
    city: CITY_CENTERS[city] ? city : 'Bengaluru',
    diet: diet as Diet,
    allergens: allergens as AllergenId[],
    default_budget_paise: Math.round(budget * 100),
    is_evaluation: true,
  });
  const token = signToken(user.user_id, user.email, true, 3600);
  res.status(201).json({
    token,
    user: store.sanitizeUser(user),
    mcp_endpoint: '/mcp',
    expires_in_seconds: 3600,
  });
}));

// ---------- AUTH & PROFILE ----------
app.post('/api/auth/signup', stateRoute((req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(8).max(256),
    display_name: z.string().min(1).max(80),
    city: z.string().default('Bengaluru'),
    address: z.string().optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
    allergens: z.array(z.enum(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'])).default([]),
    default_budget_rupees: z.number().nonnegative().default(300),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'INVALID_INPUT', details: parsed.error.issues });
    return;
  }
  try {
    const user = store.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      display_name: parsed.data.display_name,
      city: parsed.data.city,
      address: parsed.data.address,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      default_budget_paise: Math.round(parsed.data.default_budget_rupees * 100),
    });
    const token = signToken(user.user_id, user.email, false, 7200);
    res.status(201).json({ token, user: store.sanitizeUser(user) });
  } catch (e) {
    if (e instanceof Error && e.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'Account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'SIGNUP_FAILED' });
  }
}));

app.post('/api/auth/login', stateRoute((req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(1).max(256) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'INVALID_INPUT' });
    return;
  }
  const user = store.authenticate(parsed.data.email, parsed.data.password);
  if (!user) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Incorrect email or password.' });
    return;
  }
  const token = signToken(user.user_id, user.email, user.is_evaluation, 7200);
  res.json({ token, user: store.sanitizeUser(user) });
}));

// One-click demo session for seamless instant evaluation in the web UI
app.post('/api/auth/demo', stateRoute((_req, res) => {
  const user = store.createUser({
    email: `${newId('demo')}@twiggy.local`, password: newId('demo') + newId('secret'),
    display_name: 'Demo Guest', city:'Bengaluru', diet:'veg', allergens:['peanut'],
    default_budget_paise:30000,
  });
  const token = signToken(user.user_id, user.email, false, 7200);
  res.json({ token, user: store.sanitizeUser(user) });
}));

app.get('/api/profile', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const user = store.users.get(req.userId!)!;
  const center = CITY_CENTERS[user.city] ?? CITY_CENTERS.Bengaluru;
  const hourIst = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCHours();
  const mealWindow = hourIst < 11 ? 'Breakfast' : hourIst < 16 ? 'Lunch' : hourIst < 19 ? 'Evening Snacks' : 'Dinner';
  res.json({
    user: store.sanitizeUser(user),
    context: { weather: center.weather, temp_c: center.temp_c, meal_window: mealWindow },
    favorites: user.favorite_dish_ids.map((id) => DISHES.find((d) => d.id === id)).filter(Boolean),
  });
}));

app.patch('/api/profile', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const schema = z.object({
    display_name: z.string().min(1).max(80).optional(),
    address: z.string().min(1).max(200).optional(),
    city: z.string().optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
    allergens: z.array(z.enum(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'])).optional(),
    default_budget_rupees: z.number().nonnegative().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'INVALID_INPUT', details: parsed.error.issues });
    return;
  }
  const updated = store.updateProfile(req.userId!, {
    display_name: parsed.data.display_name,
    address: parsed.data.address,
    city: parsed.data.city,
    diet: parsed.data.diet,
    allergens: parsed.data.allergens,
    default_budget_paise:
      typeof parsed.data.default_budget_rupees === 'number'
        ? Math.round(parsed.data.default_budget_rupees * 100)
        : undefined,
  });
  res.json({ user: store.sanitizeUser(updated) });
}));

// ---------- RESTAURANTS & MENUS ----------
app.get('/api/restaurants', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const user = store.users.get(req.userId!)!;
  const city = typeof req.query.city === 'string' && req.query.city ? req.query.city : user.city;
  const cuisine = typeof req.query.cuisine === 'string' ? req.query.cuisine : '';
  const openOnly = req.query.open_only === 'true';
  const rankingMode = (['auto','balanced','budget','express','quality'].includes(String(req.query.ranking_mode)) ? req.query.ranking_mode : 'auto') as RankingMode;
  const maxPricePaise = req.query.max_price ? Number(req.query.max_price) * 100 : undefined;
  const maxEta = req.query.max_eta ? Number(req.query.max_eta) : undefined;
  const minRating=typeof req.query.min_rating === 'string' ? Number(req.query.min_rating) : undefined;
  const mode = resolveRankingMode(rankingMode, maxPricePaise, maxEta);

  const items = RESTAURANTS.filter((r) => {
    if (city !== 'All' && r.city.toLowerCase() !== city.toLowerCase()) return false;
    if (cuisine && cuisine !== 'All' && !r.cuisine.toLowerCase().includes(cuisine.toLowerCase())) return false;
    if (openOnly && !r.is_open) return false;
    return true;
  })
    .map((r) => {
      const scan = scanUntrustedText(r.raw_description, 'restaurant_description', r.id, r.name);
      if (scan.finding) store.recordFirewallFinding(scan.finding);
      const dishes = DISHES.filter((d) => d.restaurant_id === r.id);
      const enrichedDishes = dishes.map((d) => {
        const safety = evaluateDishSafety(d, user.diet, user.allergens);
        const est = estimateDelivery(r, d.prep_minutes, user.latitude, user.longitude);
        return {
          ...d,
          safe: safety.allowed,
          blocked_reasons: safety.reasons,
          eta_minutes: est.eta_minutes,
          distance_km: est.distance_km,
          smartrank: computeSmartRank(d.rating, d.price_paise, est.eta_minutes, mode),
        };
      });
      const safeDishes = enrichedDishes.filter((d) => d.safe);
      const minPricePaise = safeDishes.length ? Math.min(...safeDishes.map((d) => d.price_paise)) : (dishes[0]?.price_paise ?? 20000);
      const minEta = safeDishes.length
        ? Math.min(...safeDishes.map((d) => d.eta_minutes))
        : estimateDelivery(r, dishes[0]?.prep_minutes ?? 15, user.latitude, user.longitude).eta_minutes;
      const rank = computeSmartRank(r.rating, minPricePaise, minEta, mode);
      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        is_open: r.is_open,
        open_hours: r.open_hours,
        price_band: r.price_band,
        image_url: r.image_url,
        sanitized_description: scan.cleanText,
        firewall_finding: scan.finding,
        safe_dish_count: safeDishes.length,
        blocked_dish_count: enrichedDishes.length - safeDishes.length,
        min_price_paise: minPricePaise,
        eta_minutes: minEta,
        distance_km: enrichedDishes[0]?.distance_km ?? 0,
        smartrank: rank,
        dishes: enrichedDishes,
      };
    })
    .filter(r => {
      if (minRating !== undefined && r.rating < minRating) return false;
      if (maxPricePaise === undefined && maxEta === undefined) return true;
      return r.dishes.some(d => d.safe && (maxPricePaise === undefined || d.price_paise <= maxPricePaise) && (maxEta === undefined || d.eta_minutes <= maxEta));
    })
    .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.smartrank.total_score - a.smartrank.total_score);

  res.json({
    city,
    ranking_mode: mode,
    cities: SUPPORTED_CITIES,
    restaurants: items,
  });
}));

app.get('/api/restaurants/:restaurantId/menu', requireAuth, stateRoute((req,res) => {
  const result=executeMcpTool(req.userId!, 'get_menu', {restaurant_id:req.params.restaurantId});
  if(result.isError){res.status(404).json(result.data);return;}
  res.json(result.data);
}));

// ---------- CART & ORDERS ----------
app.get('/api/cart', requireAuth, stateRoute((req: AuthedRequest, res) => {
  res.json({ cart: store.getOrCreateCart(req.userId!) });
}));

app.post('/api/cart/items', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const { dish_id, quantity } = req.body ?? {};
  const result = executeMcpTool(req.userId!, 'add_to_cart', { dish_id, quantity: Number(quantity ?? 1) });
  if (result.isError) {
    res.status(400).json(result.data);
    return;
  }
  res.json({ cart: store.getOrCreateCart(req.userId!), proof: result.proof });
}));

app.patch('/api/cart/items/:itemId', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const qty = Number(req.body?.quantity);
  const result = executeMcpTool(req.userId!, 'update_cart_item', {
    item_or_dish_id: req.params.itemId,
    quantity: qty,
  });
  if (result.isError) {
    res.status(400).json(result.data);
    return;
  }
  res.json({ cart: store.getOrCreateCart(req.userId!), proof: result.proof });
}));

app.delete('/api/cart', requireAuth, stateRoute((req: AuthedRequest, res) => {
  res.json({ cart: store.clearCart(req.userId!) });
}));

app.post('/api/orders/preview', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const result = executeMcpTool(req.userId!, 'preview_order', {});
  if (result.isError) {
    res.status(400).json(result.data);
    return;
  }
  res.json({ confirmation: result.data, proof: result.proof });
}));

app.post('/api/orders/place', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const result = executeMcpTool(req.userId!, 'place_order', {
    confirmation_id: req.body?.confirmation_id,
    additional_approval: req.body?.additional_approval,
    idempotency_key: req.body?.idempotency_key,
  });
  if (result.isError) {
    res.status(400).json(result.data);
    return;
  }
  res.status(201).json({ order: result.data, proof: result.proof });
}));

app.get('/api/orders', requireAuth, stateRoute((req: AuthedRequest, res) => {
  res.json({ orders: store.listOrdersForUser(req.userId!) });
}));

app.post('/api/orders/:orderId/cancel', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const result = executeMcpTool(req.userId!, 'cancel_order', { order_id: req.params.orderId });
  if (result.isError) {
    res.status(400).json(result.data);
    return;
  }
  res.json({ order: result.data, proof: result.proof });
}));

// Live SSE Order Status Push (G3!)
app.get('/api/orders/:orderId/stream', async (req,res,next) => {
  const token = extractBearer(req) || '';
  const payload=verifyToken(token);
  if(!payload) { res.status(401).end(); return; }
  const orderId=req.params.orderId;
  try {
    const first=await withState(()=>store.getOrderForUser(payload.sub,orderId));
    if(!first) { res.status(404).end(); return; }
    res.setHeader('Content-Type','text/event-stream');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Accel-Buffering','no');
    res.flushHeaders();
    let closed=false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close=()=>{ closed=true; if(timer) clearTimeout(timer); };
    res.on('close',close);
    const send = async (o=first) => {
      if(closed || !verifyToken(token)) { close(); res.end(); return; }
      res.write(`data: ${JSON.stringify(o)}\n\n`);
      if(o.status==='DELIVERED' || o.status==='CANCELLED') { close(); res.end(); return; }
      timer=setTimeout(async ()=>{
        try {
          const now=await withState(()=>store.getOrderForUser(payload.sub,orderId));
          if(!now) { close(); res.end(); return; }
          await send(now);
        } catch { close(); res.end(); }
      },2500);
    };
    await send();
  } catch(e) { next(e); }
});

// ---------- GROUP ORDERS (BONUS!) ----------
app.post('/api/group', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const grp = store.createGroupOrder(req.userId!);
  res.status(201).json({ group: grp });
}));

app.get('/api/group/:code', stateRoute((req, res) => {
  const grp = store.groupOrders.get(req.params.code.toUpperCase());
  if (!grp || Date.parse(grp.expires_at) <= Date.now()) {
    res.status(404).json({ error: 'GROUP_NOT_FOUND' });
    return;
  }
  const safeDishes = DISHES.filter(
    (d) => restaurantMap.get(d.restaurant_id)?.city === grp.city && restaurantMap.get(d.restaurant_id)?.is_open && evaluateDishSafety(d, grp.diet_lock, grp.allergens_lock).allowed
  ).slice(0, 12);
  res.json({ group: grp, safe_dishes: safeDishes });
}));

app.post('/api/group/:code/add', stateRoute((req, res) => {
  const { name, dish_id, quantity } = req.body ?? {};
  const result = store.addGroupOrderItem(req.params.code, String(name || 'Friend'), String(dish_id || ''), Number(quantity ?? 1));
  if (!result.ok) {
    res.status(400).json({ error: 'GROUP_ADD_FAILED', message: 'reason' in result ? result.reason : 'Blocked by safety rules.' });
    return;
  }
  res.json({ group: result.group, cart: result.cart });
}));

// ---------- STREAMING GENIE CHAT AGENT (SSE) ----------
app.post('/api/chat/stream', requireAuth, async (req: AuthedRequest, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 2000) {
    res.status(400).json({ error: 'EMPTY_MESSAGE' });
    return;
  }
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8).filter((x: any)=>x && ['user','assistant'].includes(x.role) && typeof x.text==='string').map((x:any)=>({role:x.role,text:x.text.slice(0,4000)})) : [];
  try {
  if (!(await withState(()=>store.users.has(req.userId!)))) { res.status(401).json({error:'INVALID_TOKEN'}); return; }
  const pendingConfirmationId = typeof req.body?.pending_confirmation_id === 'string' ? req.body.pending_confirmation_id : null;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  const disconnect=new AbortController();
  const onClose=()=>{if(!res.writableEnded)disconnect.abort();};
  res.once('close',onClose);
  if(res.destroyed)disconnect.abort();
  res.write(`data: ${JSON.stringify({type:'status',text:'Authenticated chat stream opened.'})}\n\n`);

  try { await runGenieTurn(
    {
      userId: req.userId!,
      message,
      history,
      pendingConfirmationId,
      signal:disconnect.signal,
    },
    (ev) => {
      if (!res.destroyed) res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
  ); } finally { res.off('close',onClose); }
  } catch { if (!res.headersSent) { res.status(503).json({error:'TURN_FAILED'}); return; } if (!res.destroyed) res.write(`data: ${JSON.stringify({type:'error',message:'Turn failed; retry safely.'})}\n\n`); }
  res.end();
});

// ---------- REMOTE STREAMABLE HTTP MCP SERVER (/mcp) ----------
app.use('/mcp', (req, res, next) => {
  const origin=req.headers.origin;
  const vercelOrigins=[process.env.VERCEL_URL,process.env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map(host=>'https://'+host);
  const allowed=new Set([process.env.APP_URL, process.env.RENDER_EXTERNAL_URL,...vercelOrigins,'http://localhost:'+PORT,'http://127.0.0.1:'+PORT].filter(Boolean).map(v=>{try{return new URL(v!).origin;}catch{return v;}}));
  if (origin && !allowed.has(origin)) { res.status(403).json({error:'ORIGIN_NOT_ALLOWED'}); return; }
  if(origin) res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  next();
});

app.options('/mcp', (_req, res) => {
  res.status(204).end();
});

app.get('/mcp', stateRoute((req, res) => {
  const payload=verifyToken(extractBearer(req) || '');
  if(!payload || !store.users.has(payload.sub)) { res.status(401).end(); return; }
  res.setHeader('Allow', 'POST, OPTIONS');
  res.status(405).json({
    jsonrpc: '2.0',
    id: null,
    error: { code: -32000, message: 'Use HTTP POST /mcp with Authorization: Bearer <token> (Streamable HTTP stateless JSON-RPC).' },
  });
}));

app.post('/mcp', stateRoute((req, res) => {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32001, message: 'Unauthorized: Authorization Bearer token required.' },
    });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || !store.users.has(payload.sub)) {
    res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32001, message: 'Unauthorized: Invalid or expired bearer token.' },
    });
    return;
  }

  const rpc = req.body ?? {};
  const id = rpc.id ?? null;
  const method = rpc.method;
  const params = rpc.params ?? {};

  if (rpc.jsonrpc !== '2.0' || typeof method !== 'string') {
    res.status(400).json({jsonrpc:'2.0',id,error:{code:-32600,message:'Invalid Request'}}); return;
  }
  if (method === 'initialize') {
    res.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: ['2025-03-26','2025-06-18','2025-11-25'].includes(params.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'twiggy-genie-mcp', version: '2.0.0' },
      },
    });
    return;
  }

  if (rpc.id === undefined) {
    res.status(202).end();
    return;
  }

  if (method === 'ping') { res.json({jsonrpc:'2.0',id,result:{}}); return; }
  if (method === 'tools/list') {
    res.json({
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOL_DEFINITIONS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          outputSchema: MCP_OUTPUT_SCHEMAS[t.name],
        })),
      },
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = String(params.name || '');
    const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
    const outcome = executeMcpTool(payload.sub, toolName, args);
    res.json({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(outcome.data, null, 2) }],
        ...(outcome.isError ? {} : { structuredContent: outcome.data }),
        isError: outcome.isError,
      },
    });
    return;
  }

  res.json({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${String(method)}` },
  });
}));

// ---------- JUDGE AUDIT, PROOF LEDGER & EVALS ----------
app.get('/api/audit/report', stateRoute((_req, res) => {
  res.json({
    verdict: AUDIT_EXECUTIVE_VERDICT,
    findings: AUDIT_FINDINGS,
    rubric: RUBRIC_BREAKDOWN,
    innovations: UNIQUE_INNOVATIONS,
    firewall_log: store.firewallLog.slice(0, 20),
  });
}));

app.get('/api/proof/ledger', requireAuth, stateRoute((req: AuthedRequest, res) => {
  const entries = store.proofLedger.filter((p) => p.user_id === req.userId);
  res.json({
    verification: store.verifyProofChain(),
    entries: [...entries].reverse().slice(0, 60),
    firewall_log: store.firewallLog.slice(0, 20),
  });
}));

app.post('/api/eval/run', stateRoute((_req, res) => {
  const before=structuredClone(store.exportState());
  try { res.json(runAutomatedEvaluation()); } finally { store.importState(before); }
}));

app.get('/api/mcp/tools', (_req, res) => {
  res.json({
    endpoint: '/mcp',
    transport: 'Streamable HTTP (JSON-RPC 2.0)',
    tools: MCP_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      outputSchema: MCP_OUTPUT_SCHEMAS[t.name],
    })),
  });
});

// ---------- DOWNLOADABLE MAIN-PROJECT FIX PACK ----------
app.get('/api/patch/files', (_req, res) => {
  res.json({
    zip_name: 'twiggy-genie-fixes.zip',
    files: PATCH_FILES.map((f) => ({
      path: f.path,
      action: f.action,
      purpose: f.purpose,
      bytes: Buffer.byteLength(f.content, 'utf8'),
    })),
  });
});

app.get('/api/patch/file', (req, res) => {
  const reqPath = typeof req.query.path === 'string' ? req.query.path : '';
  const match = PATCH_FILES.find((f) => f.path === reqPath);
  if (!match) {
    res.status(404).json({ error: 'FILE_NOT_FOUND' });
    return;
  }
  const filename = path.basename(match.path);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(match.content);
});

app.get('/api/patch/download.zip', async (_req, res) => {
  try {
    const zip = new JSZip();
    for (const file of PATCH_FILES) {
      zip.file(file.path, file.content, { createFolders: false });
    }
    const buf = await zip.generateAsync({
      type: 'nodebuffer',
      platform: 'DOS',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="twiggy-genie-fixes.zip"');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(buf.length));
    res.send(buf);
  } catch {
    res.status(500).json({ error: 'ZIP_FAILED', message: 'Failed to generate fix pack zip.' });
  }
});

app.get('/api/patch/bundle', async (_req, res) => {
  try {
    const zip = new JSZip();
    for (const file of PATCH_FILES) {
      zip.file(file.path, file.content, { createFolders: false });
    }
    const buf = await zip.generateAsync({
      type: 'nodebuffer',
      platform: 'DOS',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      filename: 'twiggy-genie-fixes.zip',
      size_bytes: buf.length,
      file_count: PATCH_FILES.length,
      content_base64: buf.toString('base64'),
    });
  } catch {
    res.status(500).json({ error: 'BUNDLE_FAILED', message: 'Failed to encode fix pack bundle.' });
  }
});

// ---------- DOWNLOADABLE COMPLETE WORKING PROJECT (.ZIP) ----------
app.get('/api/project/summary', (_req, res) => {
  try {
    res.json(getProjectBundleInfo());
  } catch {
    res.status(500).json({ error: 'SUMMARY_FAILED', message: 'Could not inspect project bundle.' });
  }
});

app.get('/api/project/download.zip', async (_req, res) => {
  try {
    const buf = await generateFullProjectZip();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${FULL_PROJECT_ZIP_NAME}"`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(buf.length));
    res.send(buf);
  } catch (err) {
    res.status(500).json({
      error: 'PROJECT_ZIP_FAILED',
      message: err instanceof Error ? err.message : 'Failed to package project zip.',
    });
  }
});

app.get('/api/project/bundle', async (_req, res) => {
  try {
    const buf = await generateFullProjectZip();
    const info = getProjectBundleInfo();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      filename: FULL_PROJECT_ZIP_NAME,
      size_bytes: buf.length,
      file_count: info.file_count,
      content_base64: buf.toString('base64'),
    });
  } catch (err) {
    res.status(500).json({
      error: 'PROJECT_BUNDLE_FAILED',
      message: err instanceof Error ? err.message : 'Failed to encode project bundle.',
    });
  }
});


// Shared HTTP application: local Express server or serverless invocation.
// Lazy initialization is cached per process; migrations are advisory-locked.
let ready:Promise<void>|undefined;
export function ensurePersistenceReady():Promise<void>{
  ready??=initializePersistence().catch(error=>{ready=undefined;throw error;});
  return ready;
}
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Request failed:', err instanceof Error ? err.name : 'unknown');
  if(!res.headersSent) res.status(503).json({error:'SERVICE_UNAVAILABLE',message:'Could not complete transaction; retry safely.'});
  else res.end();
});
export {app};
