# Vercel submission quickstart

This patch replaces the local server entry point with a tiny Express/Vite
launcher; the full backend lives in server/app.ts. Vercel's Node handler
imports that app and initializes Neon once per runtime. Vite builds the UI
to dist; /api/* and /mcp are routed to the handler. The database and API
credentials remain private.

## 1. Apply the submission patch
Stop the running local server (Ctrl+C in its terminal).
Extract twiggy-genie-submission-fix.zip into D:\Projects\twiggy-genie-upgraded.
Overwrite only included files. No real .env, official dataset or historical
eval report is included or overwritten. npm run lint, npm test, npm run build.
The final local adapter validation reported 31 tests, SDK smoke and 50/50
contract checks. These tests used memory and intercepted provider fetch in
the new test paths, not an authenticated Vercel deployment.

## 2. GitHub
Create a new empty PUBLIC GitHub repository after the brief unlock at
https://github.com/new (for example twiggy-genie-final). Do not auto-initialize
it with a README. In CMD from the project root:

git init -b main
git branch -M main
git check-ignore .env
git add .
git status --short
git ls-files .env

The last command must produce no output. If any secret was tracked in Git
history, do not push that history. Rotate exposed credentials and use a clean
repository. Check other staged files for credentials before committing.

git commit -m "Prepare Twiggy Genie competition submission"
git remote add origin https://github.com/YOUR_USERNAME/twiggy-genie-final.git
git push -u origin main

Replace the URL with the actual new repository URL. If origin already exists,
inspect it with git remote -v and set-url to the intended new repository only.
Authenticate privately when GitHub asks. The repository link is the real
public GitHub repository URL, not a fabricated example.

## 3. Vercel
Open https://vercel.com/new, import the new GitHub repository, choose Vite.
Root directory: the repository root. Build: npm run build. Output: dist.
Node.js 24.x. Keep Fluid compute enabled if available (function maxDuration
180s in vercel.json; supported plans must permit this). Private environment
variables for Production:

- DATABASE_URL: your existing Neon connection string, TLS enabled.
- JWT_SECRET_KEY: your existing securely generated secret (32+ characters).
- GEMINI_API_KEY: your existing Gemini API key.
- GEMINI_MODEL: gemini-helium.
- GEMINI_TRANSPORT: generateContent.

Do not set PORT or APP_URL to localhost in Vercel. The allowlist derives
production/preview hostnames from Vercel environment variables. The same
model's generateContent transport is an explicit change, not a retry or
silent provider substitution. It has mock-response coverage but live
availability is unverified. If the provider is still unavailable, the API
and MCP commerce remain separately usable; chat reports the failure safely.

Deploy. Copy the actual HTTPS production domain displayed by Vercel. Disable
deployment authentication protection for the public production URL, if
applicable, so judges can access it without a Vercel account. Do not share
the secret environment variable values.

## 4. Smoke the deployed URL once
curl https://YOUR-ACTUAL-VERCEL-DOMAIN/api/health
Expected: ok true, storage postgres, 120 restaurants, 3000 dishes,
gemini_configured true, gemini_transport generateContent.
npm run smoke -- https://YOUR-ACTUAL-VERCEL-DOMAIN

If time permits, run one live case on the public URL:
npm run eval:live -- https://YOUR-ACTUAL-VERCEL-DOMAIN --case=2
Only if the provider responds, run the required 25+ intents and capture
metrics honestly. Do not claim a full live pass until it exists.

Submit the real public GitHub repository link and the real Vercel production
application URL. The MCP URL is that domain plus /mcp.
