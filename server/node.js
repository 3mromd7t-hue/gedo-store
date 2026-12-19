/**
 * Node HTTP adapter: converts IncomingMessage -> Request, runs the shared fetch handler,
 * and serves the static SPA from ./public (or ./dist when built).
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createStore } from './store/index.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error('body_too_large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function startServer({ env = process.env, staticDir } = {}) {
  const config = loadConfig(env);
  const store = await createStore(config);
  const app = await createApp({ store, config });
  const publicDir = staticDir || resolve(ROOT, 'dist');

  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host || `localhost:${config.port}`;
      const url = `http://${host}${req.url || '/'}`;
      const isApi = (req.url || '').startsWith('/api/');

      if (isApi) {
        const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
        let body;
        if (hasBody) {
          try {
            body = await readBody(req, 6 * 1024 * 1024);
          } catch (error) {
            res.writeHead(error.status || 400, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'حجم الطلب أكبر من المسموح', code: 'body_too_large' }));
            return;
          }
        }
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          if (key === 'host') continue;
          headers.set(key, Array.isArray(value) ? value.join(', ') : value);
        }
        const request = new Request(url, { method: req.method, headers, body: hasBody ? body : undefined });
        const ip = (req.socket && req.socket.remoteAddress) || '';
        const response = await app(request, { ip });
        const outHeaders = {};
        response.headers.forEach((value, key) => { outHeaders[key] = value; });
        res.writeHead(response.status, outHeaders);
        const buffer = Buffer.from(await response.arrayBuffer());
        res.end(buffer);
        return;
      }

      // Static files (GET/HEAD only)
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      const pathname = decodeURIComponent(new URL(url).pathname);
      const rel = normalize(pathname).replace(/^([/\\])+/, '');
      let filePath = resolve(publicDir, rel);
      if (!filePath.startsWith(publicDir + sep) && filePath !== publicDir) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        let info = await stat(filePath);
        if (info.isDirectory()) {
          filePath = join(filePath, 'index.html');
          info = await stat(filePath);
        }
        const data = await readFile(filePath);
        const ext = extname(filePath).toLowerCase();
        const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
        // HTML/CSS/JS are unversioned: always revalidate so a new deploy is visible immediately.
        headers['cache-control'] = ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=3600';
        headers['x-content-type-options'] = 'nosniff';
        headers['referrer-policy'] = 'strict-origin-when-cross-origin';
        headers['x-frame-options'] = 'DENY';
        res.writeHead(200, headers);
        res.end(req.method === 'HEAD' ? undefined : data);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
    } catch (error) {
      console.error('[gedo] server error:', error);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'حدث خطأ غير متوقع', code: 'internal_error' }));
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(config.port, config.host, resolveListen);
  });
  console.log(`[gedo] Gedo Store listening on http://${config.host}:${config.port} (store=${store.driver})`);
  return { server, config, store };
}

// Allow `node server/node.js` directly
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((error) => {
    console.error('[gedo] failed to start:', error);
    process.exit(1);
  });
}
