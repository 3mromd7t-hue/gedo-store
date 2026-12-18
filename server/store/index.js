import { StoreError } from './errors.js';

export async function createStore(config) {
  if (config.storeDriver === 'supabase') {
    if (!config.supabaseUrl || !config.supabaseKey) {
      throw new Error('STORE_DRIVER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    }
    const { createSupabaseStore } = await import('./supabase.js');
    return createSupabaseStore({ url: config.supabaseUrl, key: config.supabaseKey });
  }
  const { createLocalStore } = await import('./local.js');
  return createLocalStore({ dataDir: config.dataDir });
}

export { StoreError };
