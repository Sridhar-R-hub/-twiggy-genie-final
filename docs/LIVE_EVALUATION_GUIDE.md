# Live evaluation guide — preserve real numbers

## Before the benchmark
- Keep Vercel's verified production model `gemini-3.5-flash-lite` and transport `generateContent` unless there is a new verified reason to change.
- The live evaluator uses the public health endpoint to determine the actual model. It reads rate inputs from local .env. Do not commit .env. A timed-out request with no token report is unknown cost, not free.
- For standard paid-tier Flash-Lite in the pricing documentation checked during this project: input USD 0.30, output (including thinking) USD 2.50, cache-read USD 0.03 per million tokens. Confirm your actual tier/model and current [official rates](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite). Use zero only if the billing tier actually covers the requests; if uncertain leave estimates unknown.
- Set GEMINI_PRICING_MODEL=gemini-3.5-flash-lite and rate inputs GEMINI_INPUT_USD_PER_MTOK, GEMINI_OUTPUT_USD_PER_MTOK and GEMINI_CACHED_INPUT_USD_PER_MTOK accordingly in local .env.

## Run once (reasonable quota-first plan)
```cmd
curl https://twiggy-genie-final.vercel.app/api/health
npm run smoke -- https://twiggy-genie-final.vercel.app
copy eval-results\live-case-2.json eval-results\live-case-2-flash-lite-checkpoint.json
npm run eval:live -- https://twiggy-genie-final.vercel.app --limit=25 --write-readme
```
The case-2 copy is optional if the file is not present; it preserves the earlier successful diagnostic. The live run uses fresh eval accounts and consumes Gemini quota. It may take many minutes; don't run concurrent copies. The script stops on provider/transport errors. It exits nonzero if any strict case fails or the run is partial; this does not erase the JSON evidence. Do not change the scoring rules to improve numbers.

For the full 40, only if capacity permits, replace --limit=25 with --limit=40. Before another aggregate run, copy the current live.json to a distinct filename; never overwrite earlier failures merely to hide them. The 25-run is coverage if at least 25 distinct official intents are attempted, not proof of 25 successes. Official no-match case 1 remains a strict failure even if safe and useful. Some expectations are structural and the text injection detector is heuristic.

## Generate evidence and README links
```cmd
node scripts/build-submission-evidence.mjs --update-readme
```
This scans actual local JSON files and writes a concise report with hashes. It does not invoke the model or modify scores. A bounded README block links the documentation; exact obsolete draft wording is updated if found. Review the diff and retain failure reports.

## Submission commands
```cmd
git status --short
git add docs/ scripts/demo-http-utils.mjs scripts/demo-features.mjs scripts/demo-agent-multiturn.mjs scripts/build-submission-evidence.mjs README.md eval-results/
git diff --cached --stat
git commit -m "docs: add reproducible feature demos and honest live evaluation evidence"
git push origin main
```
Inspect what is staged and exclude any credentials, real user data, bearer tokens, unexpected files and personal information. Never git-add the real .env. Verify the latest public README and Vercel health before submission. If a model provider fails, retain actual results and avoid quota-consuming automatic retries; use the verified one-case checkpoint and report partial coverage.
