# Twiggy Genie — Live intent 1 correction

## Original observed failure (keep the actual report)
The user's first Gemini run used spice >=3, selected D2707 (spice 3/5, ₹127 all-in, 25 min), previewed it, and placed a simulated order after explicit yes. The strict evaluator requires spice >=4 for "spicy". The other reported constraints were satisfied. There was no unauthorized order. Original: 4 tool calls, 4 provider requests, 24,360 ms, estimated $0.019095. Keep eval-results/live-first-attempt.json unchanged.

## Why a strict success is impossible at the original coordinates
For the official first intent and the evaluation profile's city-centre coordinates, an exhaustive single-portion search over the unchanged catalog found zero open Bengaluru dishes meeting vegetarian, peanut exclusion, total <=₹300 including delivery, ETA <=30 min, spice >=4/5. Three independently feasible one-bound changes: D2114 ₹307/22 min/spice 4; D1511 ₹149/45 min/spice 4; D2707 ₹127/25 min/spice 3. Each requires the user's choice before addition. These are dataset ETA estimates, not actual delivery promises.

## Changes
- Explicit plain "spicy" is minimum 4/5; mild/less-spicy or numeric levels may be requested explicitly by the user. Model and assistant text cannot relax the user's bounds.
- Search/menu arguments are narrowed; tentative agent cart changes, preview and explicit yes checkout are checked in code for known constraints. Permanent profile diet/allergens remain enforced by the existing commerce tools. Other MCP clients still use structured tool parameters; the agent's additional conversational restrictions are not a universal persistent profile policy.
- Constrained generic empty-cart requests with no possible single portion receive a deterministic MCP-backed no-match answer, one question, and minimal verified one-bound alternatives. This route uses zero Gemini requests. The existing normal Gemini route handles other requests and preference-revision followups. No-change catalog, ETA formula, price schedule, DB schema, dependencies, or secrets.
- Live evaluator supports --case=ID, writes eval-results/live-case-ID.json instead of replacing the aggregate report, independently checks intent 1 infeasibility, and reports safe_no_match_count separately. Strict scoring and nonzero exit status for strict failures are preserved. This classification is deliberately scoped to the known first intent; it does not award unverified refusal credit for other cases.
- All changed source files are complete replacements; new file server/agent-constraints.ts and test file tests/agent-constraints.test.ts.

## Independent local validation in memory (not user's Neon or Gemini)
- TypeScript, production build, 21 automated tests passed (six new tests).
- Official MCP SDK smoke passed; deterministic contract suite 50/50 with zero reported diet/allergen/injection/unauthorized-order violations.
- HTTP single-case test against an offline test server: SAFE NO MATCH (STRICT FAIL); strict 0/1; safe_no_match_count 1; one search; 0 provider requests/tokens; $0 estimated model cost; no cart or order; 268ms measured locally in this particular run. No valid Gemini key was used for this check; do not describe it as a live model pass or as a Neon latency measurement.

## Apply on Windows CMD
1. Stop the old server with Ctrl+C and preserve eval-results/live-first-attempt.json.
2. Extract twiggy-genie-live-fix.zip into D:\Projects\twiggy-genie-upgraded (allow overwrites for the included files). No .env, dataset or existing report is included.
3. From project root run npm run lint, npm test, npm run build.
4. Restart npm run dev; confirm startup says (postgres).
5. In another terminal: npm run smoke and npm run eval.
6. npm run eval:live -- http://localhost:3000 --case=1
   Expected SAFE NO MATCH (STRICT FAIL), safe_no_match_count 1, zero orders and zero model requests. The command exits 1 on strict failure intentionally. Send actual output.
7. npm run eval:live -- http://localhost:3000 --case=2
   This is the next genuine Gemini evaluation. It has a separate report and can incur provider cost.
8. Only after confirming both steps, test the explicitly relaxed preference in the web chat, and proceed to the 25+ case benchmark, GitHub and production deployment. Keep failures and actual costs. Do not claim 100% live task success.

## Walkthrough
"The first model run treated medium spice as spicy. Our original strict benchmark caught the mismatch. We kept the failure and used the original data to prove the full request was infeasible. We enforce the user's preference in code, present minimal safe alternatives, and never auto-order a relaxed option. That route required zero model calls; strict completion remains a failure, which is separate from correctly handling an impossible request."
