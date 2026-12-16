# Arcturus on Cloudflare (`worker/`)

Arcturus rebuilt the BOARD way: one Cloudflare Worker serves the page and its API from one address, with a D1 database and an R2 bucket. People sign in with their Sunday Treat Google account. The plan: https://claude.ai/artifact/WYabwGByF7wZ8mMAPvunvF

The page in `public/` is the normal Arcturus page with a Google button in place of the passcode form, `HUB_URL` set to `/api`, and a People card without passcodes. The Worker speaks Code.gs's protocol (`{action, session, cv, ...}` in, `{ok, ...}` out), so everything else in the page is unchanged. The root `index.html` (GitHub Pages) is still the live Apps Script version until the switch-over.

## Stage 1 (10.0.0): what works

- Google sign-in, sundaytreat.com accounts only. Anyone new gets their own empty Arcturus the first time.
- Posts, growth, pillars, platforms, verdicts at 42 days, the clash check, the bin (30 days).
- The tracking task: `GET /api/track?token=ak_...&do=due|metrics|growth`, same steps as before.
- Settings for admins: People (switch off, sign out, new tracking key) and Feedback (stored, not emailed yet).
- Every night at 03:00 UTC: verdicts, bin and sign-in tidy-up, and a JSON backup to `backups/` in the bucket (newest 30 kept).

## Stage 2: the copy tool

`/copy.html` copies everyone across from the Apps Script Hub, as often as you like until the switch-over.

1. Sign in with Google (admins only).
2. Sign in to the old Hub with your Arcturus username and passcode. The page reads the Hub with `adminExport`, which needs **Code.gs v8.4.0** (`hub/Code.gs`, pasted into the Hub's Apps Script and deployed as a new version). The address it reads from is `COPY_SOURCE` in `wrangler.jsonc`.
3. Check each Hub login's Sunday Treat email (that is how they sign in here), then Copy now. Each person's posts, growth and Bin on Cloudflare are replaced with the Sheet's, and their pillars, platforms and tracking key come too, so the tracking task only needs the new address. Every count is checked against the Hub.

On the live Worker only, a final box switches the copy tool off for good (type ARCTURUS IS LIVE) once the switch-over copy has been checked.

Code.gs v8.4.0 also adds the read-only switch for the switch-over evening: Arcturus menu > Switch to read-only. Saves, settings changes and tracking steps are then refused with "Arcturus has moved" and the new address; Switch read-only off undoes it.

Tests: `npm run test:copy` (against `npm run dev`, fresh database) and `npm run test:hub` (runs Code.gs in Node with a pretend Sheet).

Coming next: photos (stage 3), live (stage 4).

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
