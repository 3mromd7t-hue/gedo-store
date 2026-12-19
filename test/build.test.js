import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../scripts/build.js';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const oldTime = new Date('2026-01-01T00:00:00Z');
const newTime = new Date('2026-06-01T00:00:00Z');

function withTempRoot(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'gedo-build-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('build syncs pages -> public without overwriting newer files', () => {
  withTempRoot((root) => {
    const pages = join(root, 'pages');
    const pub = join(root, 'public');
    mkdirSync(join(pages, 'js'), { recursive: true });
    mkdirSync(join(pages, 'assets'), { recursive: true });
    mkdirSync(join(pub, 'js'), { recursive: true });

    // New files that exist only in pages must be copied.
    writeFileSync(join(pages, 'index.html'), '<!doctype html><title>new</title>');
    writeFileSync(join(pages, 'assets', 'cat.svg'), '<svg/>');

    // Older public file with different content must be overwritten by pages.
    writeFileSync(join(pages, 'styles.css'), 'new-css');
    writeFileSync(join(pub, 'styles.css'), 'old-css');
    utimesSync(join(pages, 'styles.css'), newTime, newTime);
    utimesSync(join(pub, 'styles.css'), oldTime, oldTime);

    // Identical file must be left untouched (mtime preserved).
    writeFileSync(join(pages, 'js', 'same.js'), 'same');
    writeFileSync(join(pub, 'js', 'same.js'), 'same');
    utimesSync(join(pages, 'js', 'same.js'), oldTime, oldTime);
    utimesSync(join(pub, 'js', 'same.js'), oldTime, oldTime);

    // Newer file in public with different content must NOT be overwritten.
    writeFileSync(join(pages, 'hotfix.css'), 'pages-version');
    writeFileSync(join(pub, 'hotfix.css'), 'newer-public-version');
    utimesSync(join(pages, 'hotfix.css'), oldTime, oldTime);
    utimesSync(join(pub, 'hotfix.css'), newTime, newTime);

    const result = buildSite({ root });

    assert.equal(result.source, 'pages');
    assert.equal(readFileSync(join(pub, 'index.html'), 'utf8'), '<!doctype html><title>new</title>');
    assert.equal(readFileSync(join(pub, 'assets', 'cat.svg'), 'utf8'), '<svg/>');
    assert.equal(readFileSync(join(pub, 'styles.css'), 'utf8'), 'new-css');
    assert.equal(readFileSync(join(pub, 'hotfix.css'), 'utf8'), 'newer-public-version');
    assert.deepEqual(result.keptNewer, ['hotfix.css']);
    assert.equal(statSync(join(pub, 'js', 'same.js')).mtimeMs, oldTime.getTime());

    // dist mirrors the merged public tree and includes the kept newer file.
    const dist = join(root, 'dist');
    assert.equal(readFileSync(join(dist, 'hotfix.css'), 'utf8'), 'newer-public-version');
    assert.equal(readFileSync(join(dist, 'styles.css'), 'utf8'), 'new-css');
    assert.equal(readFileSync(join(dist, 'index.html'), 'utf8'), '<!doctype html><title>new</title>');
    const manifest = JSON.parse(readFileSync(join(dist, 'build-manifest.json'), 'utf8'));
    assert.equal(manifest.source, 'pages');
    assert.ok(manifest.files.some((f) => f.path === 'assets/cat.svg'));
  });
});

test('built public/index.html exposes the new category tiles design and light/dark toggle', () => {
  withTempRoot((root) => {
    cpSync(join(repoRoot, 'pages'), join(root, 'pages'), { recursive: true });
    const result = buildSite({ root });
    assert.equal(result.source, 'pages');

    const html = readFileSync(join(root, 'public', 'index.html'), 'utf8');
    // Theme bootstrap + app entry point + stylesheet.
    assert.match(html, /gedo-theme/);
    assert.match(html, /data-theme/);
    assert.match(html, /href="\/styles\.css"/);
    assert.match(html, /src="\/js\/main\.js"/);

    // Assets referenced from the built index.html carry the new UI.
    const core = readFileSync(join(root, 'public', 'js', 'core.js'), 'utf8');
    assert.match(core, /theme-toggle/);
    assert.match(core, /التبديل إلى الوضع الفاتح/);
    assert.match(core, /التبديل إلى الوضع الداكن/);
    const publicView = readFileSync(join(root, 'public', 'js', 'views', 'public.js'), 'utf8');
    assert.match(publicView, /cat-grid/);
    assert.match(publicView, /categoryTile/);
    const css = readFileSync(join(root, 'public', 'styles.css'), 'utf8');
    assert.match(css, /\.cat-tile/);
    assert.match(css, /data-theme="light"|data-theme=light/);
    assert.ok(existsSync(join(root, 'public', 'assets', 'categories', 'apps.svg')));

    // Every file from pages exists in public with identical content.
    const expected = ['index.html', 'styles.css', 'js/core.js', 'js/main.js', 'js/views/public.js', 'assets/categories/social.svg'];
    for (const rel of expected) {
      assert.equal(
        readFileSync(join(root, 'public', rel), 'utf8'),
        readFileSync(join(root, 'pages', rel), 'utf8'),
        `mismatch for ${rel}`,
      );
    }
  });
});
