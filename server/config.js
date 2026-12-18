/**
 * Runtime configuration for Gedo Store.
 * Secrets are read from the server environment only and are never sent to the browser.
 */

export function loadConfig(env = {}) {
  const supabaseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const hasSupabase = Boolean(supabaseUrl && supabaseKey);
  const requested = String(env.STORE_DRIVER || 'auto').trim().toLowerCase();
  const storeDriver = requested === 'supabase' || requested === 'local'
    ? requested
    : (hasSupabase ? 'supabase' : 'local');

  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || '0.0.0.0',
    storeDriver,
    hasSupabase,
    supabaseUrl,
    supabaseKey,
    dataDir: env.GEDO_DATA_DIR || 'data',
    adminEmail: String(env.ADMIN_EMAIL || '').trim().toLowerCase(),
    adminPassword: String(env.ADMIN_PASSWORD || ''),
    siteName: 'Gedo Store',
    whatsapp: String(env.GEDO_WHATSAPP || '01115835885').trim(),
    currency: 'EGP',
    currencyLabel: 'ج.م',
    sessionCookie: 'gedo_session',
    sessionDays: 30,
    maxReceiptBytes: 2 * 1024 * 1024,
  };
}
