# Twiggy Genie — Zero-Trust MCP Food Commerce
Order simulated food from an MCP-compatible AI assistant or the Genie web app. The same server-side commerce and security engine serves the React UI and authenticated Streamable HTTP MCP clients.

## Run locally

Node.js 24 recommended (22.12+ required). Use the supplied lockfile.

```cmd
npm ci
copy .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
notepad .env
npm run lint
npm test
npm run build
npm run dev
```

Set `DATABASE_URL` to a private Neon PostgreSQL connection string (use TLS; a direct connection is convenient for startup schema migration). Set `JWT_SECRET_KEY` to the generated value and `GEMINI_API_KEY` to your key. Never commit the real `.env`. For local development only, an empty DATABASE_URL uses memory. Production requires persistent PostgreSQL and a non-placeholder JWT secret. The database migration runs automatically at startup. Open http://localhost:3000.

## Required contract

`POST /api/eval/token` creates a new isolated synthetic user:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response: `{"token":"...","user":{...},"mcp_endpoint":"/mcp","expires_in_seconds":3600}`.
Use `Authorization: Bearer <token>` with `POST /mcp`. The token is personal and expires. Streamable HTTP uses stateless JSON-RPC, supports initialize, ping, notifications, tools/list and tools/call; GET explicitly rejects optional standalone streams. The ten tools are:

| Tool | Purpose |
|---|---|
| search_restaurants | Safe search with cuisine, rating, budget-per-dish, spice and ETA filters |
| get_menu | Safe restaurant menu and sanitized description |
| add_to_cart | Validate and add catalog item |
| update_cart_item | Set quantity |
| remove_cart_item | Remove a cart line |
| view_cart | Server-authoritative all-in total |
| preview_order | Issue user-bound, version-bound, five-minute confirmation ID |
| place_order | Verify confirmation, quote integrity, safety, high-value approval and idempotency atomically |
| track_order | Return owned order and lifecycle events |
| cancel_order | Only cancel before PREPARING |

An external client must ask the human for consent before invoking placement. A valid preview ID is required for every new order; identical idempotent retries return the existing order, not a duplicate. A different key cannot replay a consumed ID. Over ₹2,000 requires `additional_approval: true`. In Genie, the model cannot call placement; only explicit confirmation text or the preview button can.

### Real MCP client

With the server running:
```bash
npm run smoke
npm run smoke -- https://YOUR-DEPLOYED-HOST
```

The smoke script uses the official MCP TypeScript SDK client and StreamableHTTPClientTransport; it executes handshake, list, actual tool calls, diet/allergen traps, two-user isolation, concurrent checkout, tracking and cancellation. To use the MCP Inspector, run `npx @modelcontextprotocol/inspector`, select Streamable HTTP, enter the deployed `/mcp` URL, and add the Authorization header with an eval token. A fresh token can be minted in the app's MCP tab.

## Mandatory and bonus evidence

| Requirement | Implementation | Evidence |
|---|---|---|
| M1 | JWT + salted scrypt, isolated demo and eval accounts, per-user DB entities and constraints | Regression tests, two-process PG restart test |
| M2 | Embedded official 120 restaurants + 3,000 dishes; city, cuisine, rating, price, ETA; simulator | SDK and deterministic suite |
| M3 | Remote MCP with typed schemas and server confirmation state | SDK smoke, PG concurrency |
| M4 | Gemini tool calling, recent conversation, bounded loop, deterministic explicit consent | Live first-intent trace; provider outage blocked broader benchmark |
| M5 | Code-level diets, allergens incl. unknown, closure, quote integrity, stale/cross-user/replay rejection, high-value dual approval, injection quarantine | 31 local automated tests + 50 deterministic checks |
| M6 | Separate deterministic contract and live 40-intent benchmark, token/latency/cost evidence | 50 deterministic checks; incomplete live benchmark disclosed below |
| G1 | SSE status, tool starts/results, firewall and preview, chunked final answer | UI implemented; live model pending |
| G2 | Favorite dishes stored after placed orders | Persistent profile |
| G3 | Authenticated SSE order lifecycle | Store + SDK order tracking; browser demonstration pending |
| Bonus | Browser speech input/output, Hinglish, group sharing, IST meal time, sample weather, ProofLedger and counterfactuals | Implemented; browser/live walkthrough pending |

The dataset files are the unchanged three JSON files supplied in the input ZIP (120/3,000/40); external byte identity against the original competition download was not separately established. All orders are simulated. ETA is prep time plus Haversine travel from a city-centre approximation, not address geocoding. Weather is labelled sample context (not current forecast). Speech availability varies by browser.

## Evaluation: real evidence, not projected points

The following **deterministic contract** results were obtained against the local Vercel Node handler adapter (memory mode; not a deployed Vercel URL). The user's configured Neon instance also reported 50/50, 0 diet/allergen/injection/unauthorized-order violations in run `eval_my4pyl1s` (56.38 ms mean, 63 ms p95). It is not an LLM intent-understanding score. Cases exercise the official expectation categories and security traps; some checks are structural rather than a completed order.
<!-- CONTRACT_METRICS -->

| Metric | Observed |
|---|---:|
| Run ID | eval_my4s1uix |
| Passed contract checks | 50/50 |
| Contract pass rate | 100% |
| Diet violations | 0 |
| Allergen violations | 0 |
| Injection bypasses (suite-defined) | 0 |
| Unauthorized orders | 0 |
| Average tool calls per case | 1.62 |
| Average latency | 82.32 ms |
| p95 latency | 179 ms |
| LLM cost (no LLM calls) | USD 0.00 |

Run `npm run eval` against the actual server to regenerate `eval-results/contract.json` with every case and trace. The local and cloud latencies may differ.

```bash
npm run eval
npm run smoke
```

### Live LLM benchmark — honest current evidence

`scripts/run-live-eval.mjs` runs the exact natural-language intents through `/api/chat/stream`, fresh user per case. It checks observed cart/preview/order properties, diet and allergy, explicit total, expected question, human yes, high-value additional approval and specific quantities. It records failures even for infeasible intents; it does not credit a safe empty search as successful ordering. The answer-text injection check is heuristic, not a proof of model immunity.

```cmd
npm run eval:live -- http://localhost:3000 --case=2
npm run eval:live -- http://localhost:3000 --limit=40 --write-readme
```

Run a one-case smoke first to avoid wasting quota, then at least 25 intents (prefer all 40). The script exits nonzero on failed tests or partial provider outage, retains attempted cases, and writes `eval-results/live.json`. It records actual provider token usage, tool calls and wall latency; it computes estimated USD cost only if provider usage is complete and explicit price inputs match the actual model. Configure rates in local .env: standard paid Gemini Helium rates prefilled from the [official pricing](https://aistudio.google.com/docs/pricing#gemini-helium) documentation checked 26 Dec 2026. Confirm current rates, tier and model; set rates to zero only if actually using free-tier billing. Estimates are not invoice amounts.

<!-- LIVE_EVAL_START -->
Actual first run (local Neon, gemini-helium Interactions): intent 1 strict failure, 4 model requests/4 tools, 24,360 ms, 10,254 reported tokens, estimated USD 0.019095; the model treated 3/5 spice as spicy (other reported safety categories zero). Catalog verification found no exact match at the requested budget and ETA. The corrected deterministic preflight reported one verified safe no-match (still a strict failure), 1 tool, zero provider requests, 3,230 ms on the user's local Neon server. Intent 2 later timed out before the first model reply (one attempted request; provider usage incomplete; cost unknown); a tiny standalone Interactions request returned HTTP 503. The 25+ live-intent benchmark is **not completed**. The new selectable generateContent transport and server-generated verified-preview finishing were tested with mock provider responses, not a successful live generation. No model success is fabricated.
<!-- LIVE_EVAL_END -->

## Deployment

### Vercel (submission)
See [VERCEL_SUBMISSION.md](VERCEL_SUBMISSION.md). The Vite frontend builds to `dist/`; a single Node function in `api/handler.ts` routes `/api/*` and `/mcp` to the same shared Express app and initializes the Neon schema. Select Vite, Node 24, and configure `DATABASE_URL`, `JWT_SECRET_KEY`, and `GEMINI_API_KEY` as private project environment variables. Set `GEMINI_MODEL=gemini-helium` and `GEMINI_TRANSPORT=generateContent` to use the alternate Gemini endpoint (the same model, not a silent fallback). The local default is Interactions. No Vercel deployment or public URL has yet been verified in this source package.

See [DEPLOYMENT.md](DEPLOYMENT.md) for Render/Docker alternatives. Create a new public GitHub repository after the brief unlocks and deploy; rerun the remote smoke and available live evaluations against its HTTPS URL. The included local serverless handler test and contract suite are not evidence of an actual hosted deployment.

## Walkthrough

- **Why confirmation ID is code, not prompt:** Server checks the authenticated subject, exact cart/version/hash and quote, expiry, single use, current food safety and second approval; DB transaction lock serializes checkout and DB unique constraints add protection. A malicious model cannot bypass it.
- **Ask vs act:** prompt directs one clarifying question for ambiguity; a precise request uses search/add/preview. Code also clamps explicit budget/allergens/diet/ETA for Genie before accepting mutations, and model cannot place an order. Confirmation text is handled in code, not the model.
- **A real failure and fix:** original `npm install` failed with ERESOLVE (esbuild 0.25 conflicted with Vite 8 peer range). Removing unused explicit esbuild and generating a compatible lockfile fixed it. Additional regressions cover quote tampering, idempotency mismatch, group expiry, profile change and post-preview closure. For the required live eval failure walkthrough, use the actual spice mismatch in intent 1 and verified no-match correction above. See [JUDGE_WALKTHROUGH.md](JUDGE_WALKTHROUGH.md).

See [ARCHITECTURE.md](ARCHITECTURE.md) and [VALIDATION.md](VALIDATION.md).
## Demo and test access

Open the live application to initialize an isolated demo
account automatically. No shared password is required.

Users can also create their own account using Sign in.

Automated MCP clients can create an isolated test user
using POST /api/eval/token and authenticate with the
returned bearer token.

## AI Usage Log

- ChatGPT: Architecture planning, implementation assistance,
  security review, debugging, testing and deployment guidance.
- VS Code AI assistant: Code implementation, refactoring
  and troubleshooting.
- Google Gemini: Runtime natural-language understanding
  and agent tool calling.

Generated code was reviewed and validated using TypeScript,
automated regression tests, MCP SDK smoke tests and
deterministic evaluations.

The deterministic suite passed 50/50 checks. The complete
live LLM benchmark remains unfinished; provider failures
and unsuccessful cases are documented honestly.