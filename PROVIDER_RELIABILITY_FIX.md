# Twiggy Genie — live provider reliability and evaluation correction

## Observed on user's Windows/Neon project
Case 2 ("get me a light jain lunch") timed out after 180,648 ms before any completed tool calls or terminal usage were recorded. The original report's observed zeros cannot establish no provider billing. Preserve eval-results/live-case-2.json as eval-results/live-case-2-timeout.json. Do not edit the historical report.

The prior health endpoint confirmed postgres, 120 restaurants/3000 dishes, configured Gemini key and gemini-helium model name. This does not establish live provider availability or confirm that the key is still authorized. The precise underlying cause (provider delay/network/quota/etc.) is not yet verified.

## Code changes
- Gemini Interactions SDK requests use an explicit cancellable deadline (30s per request by default, optional GEMINI_REQUEST_TIMEOUT_MS between 1000 and 60000) and no automatic SDK retries. The normal model loop has a 120s elapsed-time budget checked before model/tool operations. Slow DB operations are not hard-bounded by this model loop budget.
- Chat disconnect aborts pending provider calls; subsequent tool mutations check cancellation. No model tool can place an order. A timed-out upstream request may still be processed/billed by the provider, so unknown cost is never relabeled zero.
- SSE reports each provider attempt, cumulative usage, failure class; logs contain only sanitized error categories, configured model name, request count and duration.
- Evaluator preserves partial SSE trace, records usage_complete and state_observed, reports null cost if terminal provider usage is incomplete, skips confirmation after failed/incomplete turns, and stops the batch on provider/transport failure. Strict task scoring remains the same; no-match intent 1 remains strict fail with separately verified safe fallback.
- No model/key substitution, no dataset changes, no database migration, no dependencies or .env edits.

## Offline validation
- npm run lint, npm test (28/28, including seven new tests for timeout, quota, client cancellation, sanitized classification, interrupted SSE), npm run build passed.
- Installed SDK was tested with intercepted fetch, including a simulated 429 with no automatic retry and a simulated hang. No real Gemini credentials or real provider generation were used.
- HTTP offline simulation: case 1 safe no-match with usage_complete=true, 0 requests and estimated $0; case 2 timeout with one observed request, usage_complete=false, estimated_cost_usd=null, no completed order. These are not live Gemini task successes.
- Official SDK smoke and deterministic checks unchanged by the provider patch (see actual run).

## Windows apply
1. In project CMD, preserve the original: copy eval-results\live-case-2.json eval-results\live-case-2-timeout.json
2. Stop original npm run dev terminal using Ctrl+C. Do not start another copy while port 3000 is occupied.
3. Extract twiggy-genie-provider-fix.zip directly into D:\Projects\twiggy-genie-upgraded, allow overwrites for included files. No .env or previous reports included.
4. npm run lint, npm test, npm run build.
5. npm run dev; confirm (postgres). Then in a second terminal run npm run smoke.
6. Run only npm run eval:live -- http://localhost:3000 --case=2. Watch provider request and tool progress. If provider fails, capture complete output and do not repeatedly rerun. If it succeeds, send the actual result before a larger evaluation. The patch improves failure observability and bounds waiting; it cannot guarantee the external provider responds.
