# Arcturus
A personalised social media tracker and post app built to help me keep on top of my socials

## Hosting
Served by the Cloudflare Worker `arcturus` (Sunday Treat account) at https://arcturus.sundaytreat.com, built from `main` on every push. `wrangler.jsonc` and `.assetsignore` set this up; the page itself is unchanged. GitHub Pages serves the same files at https://mrflollop.github.io/Arcturus/ until it is switched off.

Sign-in is Google only (Sunday Treat accounts) from v9.4.0, checked by the hub (Code.gs 8.4.0 or newer). The Worker's Git connection (Settings > Builds) must stay connected for pushes to deploy.
