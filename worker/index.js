/**
 * Cloudflare Workers entry point (optional edge deployment of the same API).
 * Static assets (pages/ folder) are served by Cloudflare Pages / Workers Assets.
 * Configure secrets with `wrangler secret put SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`
 * / `ADMIN_EMAIL` / `ADMIN_PASSWORD` — never put them in wrangler.toml.
 */

import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { createSupabaseStore } from '../server/store/supabase.js';

let cached = null;

async function getApp(env) {
  const key = `${env.SUPABASE_URL || ''}|${env.ADMIN_EMAIL || ''}|${env.STORE_DRIVER || ''}`;
  if (cached && cached.key === key) return cached;
  const config = loadConfig(env);
  if (config.storeDriver !== 'supabase') {
    throw new Error('Cloudflare Workers deployment requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or STORE_DRIVER=supabase).');
  }
  const store = createSupabaseStore({ url: config.supabaseUrl, key: config.supabaseKey });
  const app = await createApp({ store, config });
  cached = { key, app };
  return cached;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      // Non-API routes are handled by the static assets binding when configured.
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not Found', { status: 404 });
    }
    try {
      const { app } = await getApp(env);
      const ip = request.headers.get('cf-connecting-ip') || '';
      return await app(request, { ip });
    } catch (error) {
      console.error('[gedo] worker error:', error && error.message ? error.message : error);
      return new Response(JSON.stringify({ error: 'خدمة المتجر غير مهيأة حالياً', code: 'worker_not_configured' }), {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  },
};
