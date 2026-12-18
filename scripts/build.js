/**
 * Build step: copies the static SPA from public/ to dist/ (served by the Node adapter)
 * and mirrors dist/ into pages/ for Cloudflare Pages static asset deployments.
 * No bundler is required: the storefront is plain HTML/CSS/ES modules.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const src = join(root, 'public');
const dist = join(root, 'dist');
const pages = join(root, 'pages');

function copyTree(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const s = join(from, entry.name);
    const d = join(to, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else if (entry.isFile()) cpSync(s, d);
  }
}

if (!existsSync(src)) {
  console.error('public/ directory not found');
  process.exit(1);
}
copyTree(src, dist);
copyTree(src, pages);

// Tiny build manifest for cache/debug visibility.
const files = [];
const walk = (dir, base = '') => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(full, rel);
    else files.push({ path: rel, bytes: statSync(full).size });
  }
};
walk(dist);
writeFileSync(join(dist, 'build-manifest.json'), JSON.stringify({ builtAt: new Date().toISOString(), files }, null, 2));
console.log(`Built Gedo Store static assets: ${files.length} files -> dist/ and pages/`);
