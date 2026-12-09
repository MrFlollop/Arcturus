# Arcturus on Cloudflare (`worker/`)

Arcturus rebuilt the BOARD way: one Cloudflare Worker serves the page and its API from one address, with a D1 database and an R2 bucket. People sign in with their Sunday Treat Google account. The plan: https://claude.ai/artifact/WYabwGByF7wZ8mMAPvunvF

The page in `public/` is the normal Arcturus page with a Google button in place of the passcode form, `HUB_URL` set to `/api`, and a People card without passcodes. The Worker speaks Code.gs's protocol (`{action, session, cv, ...}` in, `{ok, ...}` out), so everything else in the page is unchanged. The root `index.html` (GitHub Pages) is still the live Apps Script version until the switch-over.

## Stage 1 (10.0.0): what works

- Google sign-in, sundaytreat.com accounts only. Anyone new gets their own empty Arcturus the first time.
- Posts, growth, pillars, platforms, verdicts at 42 days, the clash check, the bin (30 days).
- The tracking task: `GET /api/track?token=ak_...&do=due|metrics|growth`, same steps as before.
- Settings for admins: People (switch off, sign out, new tracking key) and Feedback (stored, not emailed yet).
- Every night at 03:00 UTC: verdicts, bin and sign-in tidy-up, and a JSON backup to `backups/` in the bucket (newest 30 kept).

Coming next: the copy tool from the Apps Script Hub (stage 2), photos (stage 3), live (stage 4).

## Setting up (Playground)

1. D1 database `arcturus-playground`, location Western Europe, made by hand; its ID goes in `wrangler.jsonc`.
2. R2 bucket `arcturus-photos-playground`, private.
3. Workers & Pages > Create > Import a repository: MrFlollop/Arcturus, root directory `worker`, deploy command `npx wrangler deploy --env playground`, branch `playground`.
4. Add `https://arcturus-playground.red-mouse-2f97.workers.dev` as an Authorised JavaScript origin on the Google client "BOARD" (Google Cloud project st-hub-516518).

All four done on 9 Dec 2026. Preview builds are off, so only pushes to `playground` deploy. The Playground lives at https://arcturus-playground.red-mouse-2f97.workers.dev.

No secrets are needed.

## Working on it

- `npm install`, then `npm run dev` (port 8799). Put `DEV_LOGIN_EMAIL=you@sundaytreat.com` in `.dev.vars` to sign in without Google: the credential `dev` (or `dev:someone@sundaytreat.com`) then works locally. Never set it on Cloudflare.
- `npm test` checks the rules; `npm run test:local` checks the whole API against a running `npm run dev` with an empty database (`rm -rf .wrangler/state` first).
- After ANY edit to the page's script, run `node scripts/csp-hash.mjs`, or the page will not start.
- `/api` (GET) is the health check: version, environment, database time.
