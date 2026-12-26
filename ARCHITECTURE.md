# Architecture and tradeoffs

## Request flow

```mermaid
flowchart LR
  Web["React Genie web UI"] --> API["Express REST and SSE"]
  Client["MCP client / SDK"] --> MCP["/mcp · Streamable HTTP"]
  API --> Auth["Bearer authentication"]
  MCP --> Auth
  Auth --> Engine["Same MCP tool engine"]
  API --> Agent["Gemini function calling"]
  Agent --> Engine
  Engine --> Guard["Guardian + Firewall + consent checks"]
  Guard --> Tx["withState: atomic PostgreSQL transaction"]
  Tx --> PG[("PostgreSQL")]
  Engine --> Catalog["Immutable supplied JSON catalog"]
  API --> SSE["Tool trace and order tracking"]
```

## PostgreSQL schema

`migrations/001_commerce.sql` creates separate tables for users, active carts, confirmations, orders, group links, proof receipts and firewall findings. Primary keys and generated searchable columns include unique email, order confirmation and user/idempotency keys, and FKs to the user. JSONB holds versioned carts, order items and events. Catalog JSON remains immutable application data; it is not copied to database tables.

At startup, migration runs in a transaction. Each synchronous business operation rehydrates entity state within a transaction-scoped advisory lock, applies existing store domain rules, diffs JSON entities and writes only their changes. A DB commit precedes JSON or tool-result output. Separate app processes acquire the same DB lock; failed transactions roll back. Model network calls are outside locks, with each tool operation independently atomic. This is deliberate small-catalog architecture, not a high-volume database design: it serializes users and loads all state per operation. Larger deployments should use per-user locks/targeted queries, pruning and ledger pagination. The database must be dedicated to this project; migrations are additive. The local memory adapter is for development and unit testing only.

## Confirmation invariants

1. Only preview on nonempty, safe cart issues an ID, bound to authenticated user, cart ID/version, item hash, quote digest and expiry.
2. Mutations, including profile changes, invalidate pending previews.
3. Checkout independently verifies ownership, expiry, consumption, quote digest, exact snapshot and live catalog availability, diet and allergen constraints. Total above 200,000 paise requires secondary approval.
4. Consume confirmation and write order and cart in one atomic transaction. Same key and same ID means idempotent retry of an existing order only; a different ID with the same key errors. Cross-user and replay attempts fail.
5. The model is excluded from placement tools, and calls outside the allowlist are blocked in code. The human yes path calls the same tool as MCP; UI verifies checked high-value approval separately. External MCP clients are expected to get human approval before calling place_order.
6. Proof receipts hash the previous digest, user, tool, action, summary, constraints and payload digest; the chain is tamper-evident, not an externally notarized immutable ledger. Only the authenticated user's receipts are returned.

## Agent and independent evaluation

Gemini Interactions API uses stateless function-call replay, configured model, bounded loops and usage metadata. The supplied profile is authoritative; explicit chat restrictions further narrow safety, all-in budget and ETA. Before persisting a tentative model mutation, validate the complete resulting cart; rollback a blocked change. Successful mutations are followed by preview, which the server emits; explicit confirmation cannot come from the model. Status and tool events stream over SSE in real time; final text is buffered until a model response has no tool calls, then chunked. This avoids showing speculative intermediate text, but is not raw provider token streaming.

Untrusted descriptions are quarantined for known signatures and omitted from the model tool context. The REST/MCP catalog serves sanitized descriptions to clients. Hidden inputs can be novel; no regex proves universal injection immunity. Code enforces ordering even if a model is fooled.

The deterministic suite operates on isolated temporary synthetic state and restores the prior state, so it cannot alter real carts. A separate public-HTTP live evaluator creates fresh synthetic profiles and measures actual model responses, cart/quote/order state, latency and token metadata. Failure traces are retained. The live score is not a guarantee of judges' 15 hidden tasks.

## Engineering

- Node/Express, React/Vite, TypeScript, Zod, pg, Google GenAI, official MCP SDK client test.
- Exact source dataset retained. Distance is calculated from city-center coordinates; sample weather is synthetic, and delivery lifecycle is accelerated.
- UI auth demo creates a fresh user each time; profile safety updates remove incompatible cart lines. Group links use random codes and expire. SSE tracking uses an Authorization header rather than a token in URLs.
- Per-process request rate guard is a basic protection, not distributed or billing-grade quota enforcement. Protect public keys with provider budget and rate limits. Log no secrets. Use TLS in hosting.
- Version-controlled lockfile, migration, reproducible tests, CI, Render config and Docker build. Production requires DB URL and strong JWT secret.


## Vercel runtime

Vite serves the compiled static UI from `dist/`. Vercel routes `/api/*` and `/mcp` to `api/handler.ts`, which imports the same Express router (`server/app.ts`) as local `server.ts`. A per-instance cached initialization migrates Neon under the shared advisory lock before serving traffic. JWT secrets and database credentials are identical across invocations via private environment variables. The Vite dev server is not imported by the serverless function. The agent supports Interactions or the same-model generateContent REST transport selected explicitly by GEMINI_TRANSPORT. A valid quote already contains the authoritative item/price/ETA data, so a successful preview ends the model loop and the agent waits for explicit consent. Provider deadlines and cancellation remain active. Neither transport guarantees availability during upstream service outages. Rate limits are per-instance, and long tracking streams are bounded by the hosting platform; this is a hackathon-scale architecture.
