# Development log — historical and final implementation

The following milestones come from the project development conversation and owner-reported terminal results. Earlier prototype tests do not count as final TypeScript tests. This document is not a reconstructed Git history.

| Phase | Work / observed result |
|---|---|
| Initial Python prototype (December 2026) | FastAPI/backend foundation, configuration, security and health tests, engineering documentation; owner reported initial runs of 13 then 21 tests passing. Separate earlier implementation. |
| Final TypeScript upgrade | Node/Express, React/Vite, typed MCP endpoints, authentication, commerce simulator and the bundled official dataset. |
| Persistence | Local health switched from memory to postgres after Neon connection configuration; production health later also confirmed postgres. |
| Core validation | Owner reported 15 passing tests; later 28 after guardrail and timeout improvements. Submission patch local validation reported 31 passing tests, TypeScript build, deterministic 50/50 and SDK smoke. |
| Live intent 1 | Actual 3/5 spice mismatch; tightened definition and verified safe no-match without relaxing diet/allergens. |
| Live intent 2 / Helium | Timeouts before/after partial tools; provider deadline, cancellation, usage completeness and partial SSE evidence were added. Minimal Interactions generation returned HTTP 503. |
| Vercel deployment | Shared Express app and Node function adapter; public production page, health and official SDK smoke verified. |
| Final model configuration | Explicit generateContent with Gemini 3.5 Flash-Lite; owner reported one successful production end-to-end case 2. 25+ distinct live intents still require the actual aggregate report. |

## AI usage disclosure
ChatGPT assisted with architecture, implementation guidance, code and test improvements, security review, documentation and troubleshooting. A VS Code AI assistant also assisted implementation and refactoring. Gemini is the runtime tool-calling model. The project owner configured, ran and reviewed the development and deployment workflow. Adjust this disclosure to your actual contribution and competition rules; don't assert independent authorship or comprehensive understanding unless truthful.

## Trade-offs
The current architecture favors reproducibility and safety over maximum throughput. Immutable catalog JSON, PostgreSQL transaction/advisory locks, guarded tools and conservative no-match handling reduce order ambiguity and unsafe mutations. Full production reliability, distributed abuse limits and external forecast integration are not established.
