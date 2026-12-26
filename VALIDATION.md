# Verification record

Environment: Node.js 24.24.0, npm 11.21.3. Local build/test performed 26 Dec 2026 (IST).

| Check | Result |
|---|---|
| Original archive CRC and source inspection | Passed |
| Original npm install | Failed with Vite/esbuild peer dependency conflict |
| Fixed npm install + lockfile | Passed |
| TypeScript lint | Passed |
| Node test suite (existing 6 + 9 new regressions) | 15/15 passed |
| Vite production build | Passed |
| Real MCP SDK client (memory mode) | Passed |
| Real MCP SDK client (local native PostgreSQL 19 beta test instance) | Passed |
| Two-process production-mode restart + persisted checkout/profile/cart/quote/order/receipt | Passed on local native PostgreSQL 19 beta test instance |
| Contract suite via HTTP | 50/50, 0 suite-defined diet/allergen/injection/unauthorized-order violations |
| Actual live Gemini provider | Not run: no provided key |
| Public GitHub / hosted HTTPS | Not created or verified |
| Neon remote DB | Not connected; local native PostgreSQL verified |
| Browser voice and full UI interactions | Implemented but not interactively verified |

The local test PostgreSQL binary was used solely for temporary testing and is not bundled. CI specifies PostgreSQL 16; it will run on the user's repository after push. The migrations are compatible with the tested PostgreSQL engine; verify actual Neon connection and schema at startup. Local testing cannot establish hidden-case scores.

The model and provider quota, actual network latencies, live eval success and billed cost must be measured on the deployment. No judge score or win is guaranteed. The input score estimate of 114/130 is not an independently awarded result.

## Reproduce

- `npm ci`, `npm run lint`, `npm test`, `npm run build`
- `npm run dev`, in another terminal `npm run smoke`, `npm run eval`
- Set TEST_DATABASE_URL to a dedicated test DB, then `npm run test:postgres` after build.
- Local/deployed genuine model: see README.md. The live evaluator uses actual provider usage and refuses to invent a cost for missing inputs.

## Security boundaries

The production database adapter uses a global transaction lock for all commerce-state mutations, not fully normalized per-user row locking; this is intentionally a demonstration-scale implementation. Production requires strong secret and a PostgreSQL URL. App-side quotas are in-process only. Sample weather, city-centre ETA, and browser-dependent voice are explicitly not current weather or address-level maps. External MCP clients are responsible for asking humans to approve before place_order, and they must use the secure confirmation flow; the first-party model never has that tool.
