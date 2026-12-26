> **Vercel submission:** use [VERCEL_SUBMISSION.md](VERCEL_SUBMISSION.md) for the current serverless Vite + Express deployment. The older Render instructions below remain an alternative.

# Submission, deployment, and verification (Windows)

## 1. Local setup

Extract the full upgraded ZIP to D:\Projects\twiggy-genie-upgraded (a new folder). Do not overwrite another project. In Command Prompt:

```cmd
cd /d D:\Projects\twiggy-genie-upgraded
code .
node -v
npm -v
npm ci
copy .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
notepad .env
```

Open https://console.neon.tech/ and create a **dedicated** database/project for this competition. Use Connect to copy its PostgreSQL connection string (TLS required). The direct connection is recommended when running schema migration; the application also uses transaction-scoped locks, so can work with transaction pooling. See https://neon.com/docs/connect/connection-pooling. Put the connection string in DATABASE_URL, paste the randomly generated secret in JWT_SECRET_KEY, and put your key from https://aistudio.google.com/api-keys in GEMINI_API_KEY. Do not send credentials in chat or GitHub. Rotate any previously exposed credentials.

The provided GEMINI_MODEL is gemini-helium (the original project model, configurable; see https://aistudio.google.com/docs/models/gemini-helium). The sample pricing values are standard paid rates; verify pricing for your tier and exact model. If the key does not support this model, set an available function-calling Gemini model and adjust GEMINI_PRICING_MODEL and rates accordingly.

```cmd
npm run lint
npm test
npm run build
npm run dev
```

Open http://localhost:3000/api/health. Expect `storage: postgres`, `gemini_configured: true`, 120 restaurants, 3000 dishes. The health key flag is configuration-only; a successful real chat confirms provider access.

In a new terminal:
```cmd
npm run smoke
npm run eval
npm run eval:live -- http://localhost:3000 --limit=1
npm run eval:live -- http://localhost:3000 --limit=40 --write-readme
```

Review honest failures in eval-results/live.json, not just the success rate. At least 25 live cases per brief. For local persistence integration test (requires separate test DB; no production data):
```cmd
set TEST_DATABASE_URL=YOUR_DEDICATED_TEST_DATABASE_CONNECTION_STRING
npm run test:postgres
set TEST_DATABASE_URL=
```
This starts two production-mode instances on ports 3161 and 3162, restarts them, and runs atomic persistence/checkout tests. Do not use your deployment database.

## 2. Create the public GitHub repository after the brief unlock

Create a fresh public repository in https://github.com/new; do not initialize it with a README if pushing the supplied full project. In your extracted project folder:

```cmd
git init -b main
git add .
git status
git diff --cached --stat
git check-ignore .env
```

Check that .env is ignored and that no actual secrets appear in staged files. If not, stop. Then:
```cmd
git commit -m "feat: complete Twiggy Genie MCP competition submission"
git remote add origin https://github.com/YOUR_USERNAME/YOUR_NEW_REPO.git
git push -u origin main
```
Replace the repository URL with your new repo. Never commit a real key or database password. If leaked in any history, rotate first. GitHub Actions runs lint, unit tests, build, real SDK smoke, contract evaluation and two-worker PostgreSQL integration on push.

## 3. Deploy Render

Create/import a new Blueprint in https://dashboard.render.com/ from that public repository (see https://render.com/docs/blueprint-spec). The bundled render.yaml sets Node, build/start command, health path, and generated JWT secret. Enter DATABASE_URL and GEMINI_API_KEY in private environment variables and confirm the available plan/region and any cost before provisioning; no hosting plan is assumed free or always awake. Verify NODE_ENV=production and GEMINI_MODEL. Keep NODE_VERSION at the provided compatible 24 release, or another tested Node 24 release.

The app starts on platform PORT, runs its database migration and serves the frontend. The allowed MCP Origin includes Render's external URL. For custom domains set APP_URL to the full HTTPS origin, with no trailing route.

If manually creating a Web Service instead of Blueprint:
- Build: npm ci --include=dev && npm run build
- Start: npm start
- Health path: /api/health
- Env: NODE_ENV=production; fresh JWT_SECRET_KEY; DATABASE_URL; GEMINI_API_KEY; GEMINI_MODEL; APP_URL

Open the public URL and /api/health. Confirm Postgres and the configured Gemini flag. Using your own credentials, test one normal chat in the deployed web app, click preview then yes; test no-peanut constraint and cancellation. Use the group share link from a second browser. Show speech if supported.

## 4. Validate the exact judge URL

```cmd
npm run smoke -- https://YOUR-DEPLOYED-HOST
npm run eval -- https://YOUR-DEPLOYED-HOST
npm run eval:live -- https://YOUR-DEPLOYED-HOST --limit=40 --write-readme
```

Review contract.json and live.json, including failures and usage, commit only sanitized metrics and README, push:
```cmd
git add README.md eval-results
git diff --cached --stat
git commit -m "docs: record reproducible submission evaluation"
git push
```

Final checklist:
- [ ] Public GitHub URL, repository created after unlock.
- [ ] Live HTTPS web app and /mcp URL reachable without any platform login.
- [ ] /api/eval/token and MCP SDK smoke succeeded publicly.
- [ ] Health shows persistent Postgres; provider key confirmed through a real chat.
- [ ] At least 25 live intents attempted; honest metrics and failure traces in README.
- [ ] Demo tested: allergy trap, preview -> yes, INR 2,000 additional approval, mult-turn edit, group order, tracking.
- [ ] No keys committed. Verify model quota ahead of judging, and don't enable unsafe spending.
- [ ] Submit both URLs and present evidence. A passing local test suite alone is not a judge score.

## 4-minute judge demo
1. Brief problem and three-part architecture (30s).
2. User profile: veg/no peanut, request spicy under ₹300 within 30m; show safe search, quote and live trace (60s).
3. Try a peanut dish, fake confirmation, stale or cross-user confirmation; show blocked proof receipts (60s).
4. Show yes / separate high-value approval, streaming tracking, optional group order and voice (45s).
5. Show the official SDK smoke, PostgreSQL restart evidence, contract report and actual live-model results with one real failure and explanation (45s).
