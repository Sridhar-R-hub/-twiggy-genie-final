# Evaluation and feature evidence

Generated from existing local report files; this command does not run any test or call Gemini. All orders are simulated. Do not infer a pass for unattempted cases.

## Deterministic contract (not LLM accuracy)

| Run | Passed | Diet / allergen / injection / unauthorized | Mean / p95 ms | Cost |
|---|---:|---|---|---|
| eval_my4pyl1s | 50/50 | 0 / 0 / 0 / 0 | 56.38 / 63 | $0.000000 |

## Live official-intent runs (kept separate)

A single-case run is diagnostic; it is not a 25+ intent benchmark. A safe no-match remains a strict failure. Unknown cost is not zero. Constraint counts are observed; incomplete state is explicitly reported.

| Report | Model | Target | Attempted / planned | Passed | Safe no-match | Violations: diet/allergen/unauthorized/injection/budget | Mean / p95 ms | Usage complete | Incomplete state cases | Estimated cost |
|---|---|---|---:|---:|---:|---|---|---|---:|---:|
| [live-case-1.json](../eval-results/live-case-1.json) | gemini-helium | http://localhost:3000 | 1/1 | 0 | 1 | 0/0/0/0/0 | 3230 / 3230 | unknown | — | $0.000000 |
| [live-case-2-before-restart.json](../eval-results/live-case-2-before-restart.json) | gemini-helium | http://localhost:3000 | 1/1 | 0 | 0 | 0/0/0/0/0 | 182649 / 182649 | no | 0 | unknown |
| [live-case-2-helium-vercel.json](../eval-results/live-case-2-helium-vercel.json) | gemini-helium | https://twiggy-genie-final.vercel.app | 1/1 | 0 | 0 | 0/0/0/0/0 | 41209 / 41209 | no | 0 | unknown |
| [live-case-2.json](../eval-results/live-case-2.json) | gemini-3.5-flash-lite | https://twiggy-genie-final.vercel.app | 1/1 | 1 | 0 | 0/0/0/0/0 | 25063 / 25063 | yes | 0 | unknown |
| [live-first-attempt.json](../eval-results/live-first-attempt.json) | gemini-helium | http://localhost:3000 | 1/1 | 0 | — | 0/0/0/0/0 | 24360 / 24360 | unknown | — | $0.019095 |
| [live-partial-8.json](../eval-results/live-partial-8.json) | gemini-3.5-flash-lite | https://twiggy-genie-final.vercel.app | 8/25 | 4 | 1 | 0/0/0/0/0 | 15481.875 / 26147 | no | 0 | unknown |
| [live.json](../eval-results/live.json) | gemini-3.5-flash-lite | https://twiggy-genie-final.vercel.app | 18/25 | 6 | 1 | 0/0/0/0/0 | 20020.222222222223 / 41379 | no | 0 | unknown |

**Coverage:** a 25+ distinct-intent aggregate report has not been established by the current saved files (observed distinct IDs: 18).

## Supplementary demonstrations

These are separate from the official-intent live score. Memory-mode/local results are not production proof.

| Report | Mode | Target | Storage | Passed / planned |
|---|---|---|---|---:|
| [feature-demo.json](../eval-results/feature-demo.json) | deterministic-feature-demo | https://twiggy-genie-final.vercel.app | postgres | 9/9 |
| [multiturn-demo.json](../eval-results/multiturn-demo.json) | live-multiturn-demo | https://twiggy-genie-final.vercel.app | postgres | 3/3 |

### feature-demo.json
- PASS: target health and context
- PASS: group link and safe guest contribution
- PASS: blocked guest diet/allergen additions
- PASS: isolated carts and verified preview
- PASS: simulated checkout and favorite memory
- PASS: cross-user tracking rejection
- PASS: live tracking SSE
- PASS: ProofLedger integrity
- PASS: counterfactual no-match and locked cart

### multiturn-demo.json
- PASS: initial one-item Jain preview
- PASS: same dish quantity two and new preview
- PASS: explicit yes after review creates one simulated order

## Production checkpoint

See [PRODUCTION_CHECKPOINT.md](PRODUCTION_CHECKPOINT.md) for user-reported production console results, including the verified first success with Flash-Lite and the earlier Helium timeout. The checkpoint is not a fabricated raw report.

## Report hashes (local integrity fingerprints)

- `contract.json`: `1d6b6848441b8fd9cf2514183258eeaf1908a50619cb8fc8c80f7a4bc899287f`
- `feature-demo.json`: `ca319ed2ca9791af3841179b0bd228603086bad2494554f7351a991938cd8470`
- `live-case-1.json`: `d11eb940104faae40e77a7ebbed23c1467c1c1b0c7cee7bd3efc26a7f1680bf1`
- `live-case-2-before-restart.json`: `094cd5832f01238220432de63f1b1bb780022b833f7d857d38b73cee6571e95c`
- `live-case-2-helium-vercel.json`: `fbd3c627ccd7e26d7b44242645fc48019059058fb64d224e0dc1c896df0aaa93`
- `live-case-2.json`: `72d40bf2222d8fd0c507d7d9f73cfa6379c9563e96fb4fea712618ff887ba7c4`
- `live-first-attempt.json`: `6b18353101926d8438f7462872c6dd0d58cb1b902bab6fcc90d69b9134e6c1e0`
- `live-partial-8.json`: `cf66e1e6b35fbcc34699e17ff2c389c093c52d6557bb2744828cda5e2837fd7a`
- `live.json`: `395f7ccf1e9a000de24b5ac8de11d96269b6ac7735e3d694d11207501fa83d7b`
- `multiturn-demo.json`: `471199d15f430d69a7be5b0ac216f67c9aba8ce05faf0c059125ebd62a50e3af`
