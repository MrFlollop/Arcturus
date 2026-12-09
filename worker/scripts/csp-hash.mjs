// Recomputes the Content-Security-Policy hash of the page's one inline script. Run after ANY edit to that script:
//   node scripts/csp-hash.mjs            (from the worker folder)
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const file = new URL('../public/index.html', import.meta.url);
let html = readFileSync(file, 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (blocks.length !== 1) throw new Error('Expected exactly one inline <script>, found ' + blocks.length);
const hash = createHash('sha256').update(blocks[0][1], 'utf8').digest('base64');
const next = html.replace(/script-src 'sha256-[^']+'/, `script-src 'sha256-${hash}'`);
if (next === html && !html.includes(hash)) throw new Error('No script-src hash found in the CSP');
writeFileSync(file, next);
console.log('CSP script hash: sha256-' + hash);
