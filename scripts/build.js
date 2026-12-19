/**
 * Build step: pages/ is the source of truth for the storefront UI.
 *
 * 1. Syncs pages/ -> public/ (all HTML/CSS/JS, assets and images).
 *    Existing files in public/ that are NEWER than their pages/ counterpart
 *    are never overwritten; identical files are left untouched.
 * 2. Rebuilds dist/ from the merged public/ (served by the Node adapter in
 *    production) and writes a small build manifest.
 *
 * Plain HTML/CSS/ES modules — no bundler is required.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

function sameContent(a, b) {
  try {
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

function writePreservingTime(src, dest, srcStat) {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  utimesSync(dest, srcStat.atime, srcStat.mtime);
}

/** Merge `from` into `to`, keeping files in `to` that are newer than `from`. */
function syncTree(from, to, stats) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const s = join(from, entry.name);
    const d = join(to, entry.name);
    if (entry.isDirectory()) {
      syncTree(s, d, stats);
    } else if (entry.isFile()) {
      const srcStat = statSync(s);
      if (!existsSync(d)) {
        writePreservingTime(s, d, srcStat);
        stats.copied += 1;
        continue;
      }
      const destStat = statSync(d);
      if (sameContent(s, d)) {
        stats.unchanged += 1;
        continue;
      }
      if (srcStat.mtimeMs >= destStat.mtimeMs) {
        writePreservingTime(s, d, srcStat);
        stats.updated += 1;
      } else {
        stats.keptNewer.push(d.slice(to.length + 1));
      }
    }
  }
}

/** Clean copy of a tree (used for generated output in dist/). */
function copyTree(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const s = join(from, entry.name);
    const d = join(to, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else if (entry.isFile()) copyFileSync(s, d);
  }
}

export function buildSite({ root = defaultRoot } = {}) {
  const pagesDir = join(root, 'pages');
  const publicDir = join(root, 'public');
  const distDir = join(root, 'dist');

  if (!existsSync(publicDir) && !existsSync(pagesDir)) throw new Error('public/ directory not found');

  const stats = { copied: 0, updated: 0, unchanged: 0, keptNewer: [] };
  let source = 'public';
  if (existsSync(pagesDir)) {
    source = 'pages';
    syncTree(pagesDir, publicDir, stats);
  } else {
    console.warn('[gedo] pages/ not found — building dist from public/ only');
  }

  copyTree(publicDir, distDir);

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
  walk(distDir);
  writeFileSync(join(distDir, 'build-manifest.json'), JSON.stringify({ builtAt: new Date().toISOString(), source, files }, null, 2));

  return { source, files: files.length, ...stats };
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  try {
    const result = buildSite();
    const kept = result.keptNewer.length ? `, kept ${result.keptNewer.length} newer file(s) in public/` : '';
    console.log(`Built Gedo Store static assets: ${result.source} -> public/ (${result.copied} copied, ${result.updated} updated, ${result.unchanged} unchanged${kept}) -> dist/ (${result.files} files)`);
  } catch (error) {
    console.error('[gedo] build failed:', error && error.message ? error.message : error);
    process.exit(1);
  }
}
