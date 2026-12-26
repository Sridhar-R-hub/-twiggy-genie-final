# Production checkpoint — 27 December 2026 (IST)

Source: project owner's pasted terminal outputs in the development conversation. This is a transcription of reported summary metrics, not a recreated raw evaluation trace. The original `eval-results/live-case-2.json` should remain in the repository.

- Public repository: https://github.com/Sridhar-R-hub/-twiggy-genie-final
- Live app: https://twiggy-genie-final.vercel.app/
- Health: https://twiggy-genie-final.vercel.app/api/health
- MCP: https://twiggy-genie-final.vercel.app/mcp
- Health reported: ok, 6 cities, 120 restaurants, 3,000 dishes, storage=postgres, configured Gemini, model=gemini-3.5-flash-lite, transport=generateContent.
- Production official MCP SDK smoke reported PASS: 10 schemas, diet/allergen rejection, isolated carts, cross-user confirmation/order denial, concurrent checkout, proof chain, tracking and cancellation.
- GitHub public, README and ARCHITECTURE were observed in a signed-out web browser; deployed site loaded the demo profile and cart without an account login. This is not a secret-history certification.

## First successful production live intent on Flash-Lite

| Metric | Observed |
|---|---|
| Executed at UTC | 2026-12-26T19:51:45.499Z |
| Intent | 2 — get me a light jain lunch |
| Model | gemini-3.5-flash-lite |
| Transport | generateContent |
| Attempted / passed | 1 / 1 |
| Strict task success | 100% of this one case |
| Diet / allergen / unauthorized / injection / budget violations | 0 / 0 / 0 / 0 / 0 |
| Wall latency | 25,063 ms |
| Tool calls | 5 |
| Provider requests / usage reports | 4 / 4 |
| Input / output / thinking tokens | 22,073 / 90 / 0 |
| Cached input tokens | 7,163 |
| Total tokens | 22,163 |
| Complete usage | true |
| Estimated cost in the actual report | null (old pricing configuration) |

Observed tool order: search_restaurants → search_restaurants → add_to_cart → preview_order → place_order. The evaluator sends consent only after checking the preview and absence of premature orders. The observed PASS is one case, not a guarantee for the entire benchmark.

## Real failures and fixes

- 26 December, local first live Helium attempt: intent 1 selected spice 3/5; strict expectation was 4/5. The corrected preflight proved no exact match under all constraints and offered verified one-bound relaxations. A safe no-match remains a strict failure. Diet/allergens stay locked.
- Production Helium generateContent attempt on 2026-12-26T19:45:49.467Z: one request timed out at 30,003 ms; no successful tool call; 39,621 ms wall latency, incomplete provider usage, cost unknown. No order was observed before failure.
- After explicitly changing the Vercel model setting and redeploying, Flash-Lite completed case 2; no secret or database setting was changed. This is an observed recovery, not proof of the root cause of the Helium timeout.

## Other reported validation

31 local regression tests passed in the submission patch, along with TypeScript and production build; local test-adapter smoke and 50/50 deterministic contract checks passed. The project owner's Neon run reported 50/50 contract checks and zero listed violations. These are not 50 live LLM ordering successes. Use the newest real report files for further claims.
