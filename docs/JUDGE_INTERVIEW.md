# Judge walkthrough and AI interview preparation

## 30-second introduction
Twiggy Genie exposes the same simulated food-commerce engine to its React web agent and authenticated remote MCP clients. The catalogue contains 120 restaurants and 3,000 dishes across six cities. Neon PostgreSQL persists user-owned carts, confirmations, orders and proof receipts. Gemini proposes safe tool actions; backend code decides whether a cart or a checkout is valid. A verified preview must precede an explicit confirmation.

## Architecture to explain
```mermaid
flowchart LR
  U[User / External MCP client] --> A[Authenticated HTTP]
  U --> W[React Genie UI]
  W --> A
  A --> G[Gemini bounded tool loop]
  A --> M[MCP / Commerce tools]
  G --> M
  M --> S[Guardian and quote checks]
  S --> DB[(Neon PostgreSQL)]
  M --> C[Immutable official catalog]
  S --> P[Proof receipts]
  DB --> T[Simulated tracking SSE]
  T --> W
```
Actual source entry points: `server/app.ts` (routes), `server/agent.ts` (decisions and consent), `server/mcp.ts` (typed tools), `server/store.ts` (domain rules and persistence entities), `server/persistence.ts` (database transactions), `server/gemini-generate.ts` (provider transport), `migrations/001_commerce.sql` (schema), `api/handler.ts` (Vercel adapter), `scripts/run-live-eval.mjs` (live evaluator).

## Required walkthrough questions

**Why is confirmation ID in code and not in the prompt?**  
A model prompt is not a security boundary. The server issues an expiring single-use quote tied to an authenticated user, cart version, items and digest. Checkout revalidates ownership, current safety and restaurant closure, stale quote, replay and second approval. In one database transaction it consumes a valid confirmation and creates the simulated order. Idempotency avoids duplicate placement. External MCP clients still must obtain human consent; the web agent excludes placement from the model's tool declarations.

**How does the agent decide to ask versus act?**  
When the request is ambiguous, the prompt directs one focused question rather than guessing. A concrete request narrows search via profile plus explicitly extracted preferences. Code protects diet and allergens, checks explicit hard ordering bounds and validates edits. If no exact match exists, the preflight can explain verified alternatives without mutating the cart. A verified preview closes the model loop and waits for explicit yes.

**Tell me an actual evaluation failure and what changed.**  
Intent 1 initially used a 3/5 spice dish, while the strict spicy definition is 4/5. We made spicy bounds explicit and added a deterministic check covering city, open status, diet, allergens, all-in cost and ETA. The original intent had no exact match; the solver offered a one-bound relaxation without adding or ordering. This is safer behavior, still a strict failure. Separately, the Helium provider timed out; a bounded request deadline and explicit Flash-Lite model selection restored a successful production case 2. Do not claim a root cause beyond observed errors.

**Why PostgreSQL instead of memory?**  
Serverless instances can restart or scale independently. Persistent storage keeps user, cart, order and confirmation state available across invocations. Version checks, unique constraints and transaction-scoped advisory locks serialize domain updates. Trade-off: whole-state loading and a shared lock make it a deliberate hackathon-scale design; larger systems should use targeted queries, per-user locking and paginated logs.

**What is ProofLedger and how is it different from blockchain?**  
Each tool receipt records a canonical payload digest, previous hash, relevant constraints and outcome. Recomputing the hash chain can detect modification. It is a tamper-evident application ledger, not decentralized consensus, immutable external storage or a guarantee against a privileged attacker rewriting the entire chain.

**What tests prove capability?**  
Distinguish local regression, production MCP smoke, deterministic contract (50/50 reported) and the actual LLM benchmark. The first production Flash-Lite case completed in 25.063 seconds, five tools, four provider requests, zero observed violations. Explain planned versus attempted intent counts, cost unknown on incomplete usage, and unsuccessful scenarios. Use the actual most recent report rather than memorizing a predicted score.

**What optimization would you implement next?**  
Reduce catalog tool payloads without weakening server validation; use bounded result counts, tighter schema output, per-user database operations and distributed rate/budget limiting. Live weather is not currently implemented; sample weather is labeled. Speech depends on browser APIs. Provider failures remain possible; the agent fails closed rather than fabricating a successful order.

## 5-minute sequence
1. Opening and architecture (45 s).
2. Jain order search → preview → yes, show real trace (60 s).
3. While order tracks, explain confirmation, database transactions and isolation (60 s).
4. Show no-match counterfactual and/or blocked allergen, then ProofLedger (60 s).
5. Show actual evidence and one failure/fix, then bonus features already verified (75 s).

If a demo fails, state what failed, show the trace and switch to saved real results. Never say prerecorded evidence is live. Avoid claiming hidden test results, fabricated AI costs or a guaranteed judge score.
