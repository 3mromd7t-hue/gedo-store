/**
 * Supabase store (PostgREST over fetch, service-role key stays server-side).
 * Tables are prefixed `gedo_` and created additively by supabase/migrations/0001_gedo_store.sql.
 * Money-changing operations are atomic Postgres RPC functions so balances cannot be forged
 * or double-spent by concurrent requests.
 */

import { StoreError } from './errors.js';

const DEPOSIT_COLUMNS =
  'id,user_id,amount_cents,method,reference,status,admin_note,reviewed_by,receipt_filename,receipt_content_type,receipt_size,created_at,reviewed_at';

const CATEGORY_COLUMNS = 'id,name,slug,description,sort_order,is_active,created_at';
const PRODUCT_COLUMNS =
  'id,category_id,name,description,image_url,pricing_method,unit_price_cents,min_quantity,max_quantity,requires_account_link,account_link_label,is_active,created_at';
const ORDER_COLUMNS =
  'id,user_id,product_id,product_name,category_name,pricing_method,unit_price_cents,quantity,total_cents,account_link,status,admin_note,refunded_at,created_at,updated_at';
const TX_COLUMNS = 'id,user_id,type,amount_cents,balance_after_cents,reference,note,created_by,created_at';

const mapUser = (row) =>
  row
    ? {
        id: row.id,
        email: row.email,
        passwordHash: row.password_hash,
        fullName: row.full_name || '',
        phone: row.phone || '',
        role: row.role,
        status: row.status,
        createdAt: row.created_at,
        balanceCents: row.balance_cents ?? row.gedo_wallets?.[0]?.balance_cents ?? 0,
      }
    : null;

const mapCategory = (row) =>
  row
    ? {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description || '',
        sortOrder: row.sort_order ?? 0,
        isActive: row.is_active,
        createdAt: row.created_at,
        productCount: row.product_count,
      }
    : null;

const mapProduct = (row) =>
  row
    ? {
        id: row.id,
        categoryId: row.category_id,
        name: row.name,
        description: row.description || '',
        imageUrl: row.image_url || '',
        pricingMethod: row.pricing_method,
        unitPriceCents: Number(row.unit_price_cents),
        minQuantity: row.min_quantity,
        maxQuantity: row.max_quantity,
        requiresAccountLink: row.requires_account_link,
        accountLinkLabel: row.account_link_label || '',
        isActive: row.is_active,
        createdAt: row.created_at,
      }
    : null;

const mapDeposit = (row) =>
  row
    ? {
        id: row.id,
        userId: row.user_id,
        amountCents: Number(row.amount_cents),
        method: row.method || '',
        reference: row.reference || '',
        status: row.status,
        adminNote: row.admin_note ?? null,
        reviewedBy: row.reviewed_by ?? null,
        createdAt: row.created_at,
        reviewedAt: row.reviewed_at ?? null,
        receipt: row.receipt_filename
          ? {
              filename: row.receipt_filename,
              contentType: row.receipt_content_type,
              size: row.receipt_size,
            }
          : null,
      }
    : null;

const mapOrder = (row) =>
  row
    ? {
        id: row.id,
        userId: row.user_id,
        productId: row.product_id,
        productName: row.product_name,
        categoryName: row.category_name || '',
        pricingMethod: row.pricing_method,
        unitPriceCents: Number(row.unit_price_cents),
        quantity: row.quantity,
        totalCents: Number(row.total_cents),
        accountLink: row.account_link || '',
        status: row.status,
        adminNote: row.admin_note ?? null,
        refundedAt: row.refunded_at ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;

const mapTransaction = (row) =>
  row
    ? {
        id: row.id,
        userId: row.user_id,
        type: row.type,
        amountCents: Number(row.amount_cents),
        balanceAfterCents: Number(row.balance_after_cents),
        reference: row.reference ?? null,
        note: row.note || '',
        createdBy: row.created_by ?? null,
        createdAt: row.created_at,
      }
    : null;

function mapRpcError(message) {
  const match = /^GEDO:([a-z_]+):([\s\S]*)$/.exec(String(message || '').trim());
  if (match) {
    const code = match[1];
    const status =
      code === 'insufficient_balance' ? 402
        : code === 'account_inactive' ? 403
        : code === 'product_not_found' || code === 'user_not_found' || code === 'deposit_not_found' || code === 'order_not_found' ? 404
        : code === 'duplicate_email' || code === 'product_inactive' || code === 'deposit_not_pending' ? 409
        : 400;
    return new StoreError(code, match[2].trim(), status);
  }
  return null;
}

export function createSupabaseStore({ url, key }) {
  const base = `${url.replace(/\/+$/, '')}/rest/v1`;

  async function call(path, { method = 'GET', query = '', body, prefer } = {}) {
    const headers = {
      apikey: key,
      authorization: `Bearer ${key}`,
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (prefer) headers.prefer = prefer;
    let res;
    try {
      res = await fetch(`${base}/${path}${query}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new StoreError('database_unreachable', 'تعذر الوصول إلى قاعدة البيانات حالياً', 503);
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const message = data?.message || `خطأ في قاعدة البيانات (${res.status})`;
      const mapped = mapRpcError(message);
      if (mapped) throw mapped;
      if (res.status === 404 || /does not exist|schema cache/i.test(message)) {
        throw new StoreError('database_not_migrated', 'جداول المتجر غير مهيأة في قاعدة البيانات. طبّق ملف الترحيل أولاً.', 503);
      }
      throw new StoreError('database_error', message, 502);
    }
    return data;
  }

  const enc = encodeURIComponent;

  return {
    driver: 'supabase',

    // ---------- users ----------
    async findUserByEmail(email) {
      const rows = await call('gedo_users', {
        query: `?select=*,gedo_wallets(balance_cents)&email=eq.${enc(email.toLowerCase())}&limit=1`,
      });
      return mapUser(rows?.[0]);
    },
    async findUserById(id) {
      const rows = await call('gedo_users', {
        query: `?select=*,gedo_wallets(balance_cents)&id=eq.${enc(id)}&limit=1`,
      });
      return mapUser(rows?.[0]);
    },
    async createUser({ email, passwordHash, fullName, phone, role = 'customer', status = 'pending' }) {
      const data = await call('rpc/gedo_create_user', {
        method: 'POST',
        body: {
          p_email: email,
          p_password_hash: passwordHash,
          p_full_name: fullName || '',
          p_phone: phone || '',
          p_role: role,
          p_status: status,
        },
      });
      return mapUser(data);
    },
    async setUserStatus(id, status) {
      const rows = await call('gedo_users', {
        method: 'PATCH',
        query: `?id=eq.${enc(id)}&select=*`,
        body: { status, updated_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
      return mapUser(rows[0]);
    },
    async listUsers() {
      const rows = await call('gedo_users', {
        query: '?select=*,gedo_wallets(balance_cents)&order=created_at.desc',
      });
      return (rows || []).map(mapUser);
    },
    async ensureAdmin({ email, passwordHash, fullName = 'مدير المتجر' }) {
      const existing = await this.findUserByEmail(email);
      if (existing) return { created: false, user: existing };
      try {
        const user = await this.createUser({ email, passwordHash, fullName, phone: '', role: 'admin', status: 'active' });
        return { created: true, user };
      } catch (error) {
        if (error.code === 'duplicate_email') {
          return { created: false, user: await this.findUserByEmail(email) };
        }
        throw error;
      }
    },

    // ---------- sessions ----------
    async createSession({ userId, tokenHash, expiresAt }) {
      await call('gedo_sessions', {
        method: 'POST',
        body: { token_hash: tokenHash, user_id: userId, expires_at: expiresAt },
      });
      return { tokenHash, userId, expiresAt };
    },
    async findUserBySessionHash(tokenHash) {
      const rows = await call('gedo_sessions', {
        query: `?token_hash=eq.${enc(tokenHash)}&select=token_hash,expires_at,gedo_users(*,gedo_wallets(balance_cents))&limit=1`,
      });
      const session = rows?.[0];
      if (!session) return null;
      if (new Date(session.expires_at).getTime() <= Date.now()) {
        await this.deleteSession(tokenHash);
        return null;
      }
      return mapUser(session.gedo_users);
    },
    async deleteSession(tokenHash) {
      await call('gedo_sessions', { method: 'DELETE', query: `?token_hash=eq.${enc(tokenHash)}` });
    },

    // ---------- catalog ----------
    async listCategories({ activeOnly = false } = {}) {
      const catQuery = activeOnly
        ? `?select=${CATEGORY_COLUMNS}&is_active=eq.true&order=sort_order.asc,created_at.asc`
        : `?select=${CATEGORY_COLUMNS}&order=sort_order.asc,created_at.asc`;
      const [categories, products] = await Promise.all([
        call('gedo_categories', { query: catQuery }),
        call('gedo_products', { query: '?select=category_id&is_active=eq.true' }),
      ]);
      const counts = new Map();
      for (const row of products || []) counts.set(row.category_id, (counts.get(row.category_id) || 0) + 1);
      return (categories || []).map((row) => mapCategory({ ...row, product_count: counts.get(row.id) || 0 }));
    },
    async getCategory(id) {
      const rows = await call('gedo_categories', { query: `?select=${CATEGORY_COLUMNS}&id=eq.${enc(id)}&limit=1` });
      return mapCategory(rows?.[0]);
    },
    async getCategoryBySlug(slug) {
      const rows = await call('gedo_categories', { query: `?select=${CATEGORY_COLUMNS}&slug=eq.${enc(slug)}&limit=1` });
      return mapCategory(rows?.[0]);
    },
    async createCategory(data) {
      const rows = await call('gedo_categories', {
        method: 'POST',
        query: `?select=${CATEGORY_COLUMNS}`,
        body: {
          name: data.name,
          slug: data.slug,
          description: data.description || '',
          sort_order: data.sortOrder ?? 0,
          is_active: data.isActive !== false,
        },
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('database_error', 'تعذر إنشاء القسم', 502);
      const category = mapCategory(rows[0]);
      if (category.slug !== data.slug) {
        // unique violation surfaces as an error from Postgres before this point; kept defensive.
      }
      return category;
    },
    async updateCategory(id, patch) {
      const body = {};
      if (patch.name !== undefined) body.name = patch.name;
      if (patch.slug !== undefined) body.slug = patch.slug;
      if (patch.description !== undefined) body.description = patch.description;
      if (patch.sortOrder !== undefined) body.sort_order = patch.sortOrder;
      if (patch.isActive !== undefined) body.is_active = patch.isActive;
      const rows = await call('gedo_categories', {
        method: 'PATCH',
        query: `?id=eq.${enc(id)}&select=${CATEGORY_COLUMNS}`,
        body,
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('category_not_found', 'القسم غير موجود', 404);
      return mapCategory(rows[0]);
    },
    async listProducts({ categoryId = null, activeOnly = false } = {}) {
      const filters = ['select=' + PRODUCT_COLUMNS, 'order=created_at.asc'];
      if (categoryId) filters.push(`category_id=eq.${enc(categoryId)}`);
      if (activeOnly) filters.push('is_active=eq.true');
      const rows = await call('gedo_products', { query: `?${filters.join('&')}` });
      return (rows || []).map(mapProduct);
    },
    async getProduct(id) {
      const rows = await call('gedo_products', { query: `?select=${PRODUCT_COLUMNS}&id=eq.${enc(id)}&limit=1` });
      return mapProduct(rows?.[0]);
    },
    async createProduct(data) {
      const rows = await call('gedo_products', {
        method: 'POST',
        query: `?select=${PRODUCT_COLUMNS}`,
        body: productToRow(data),
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('database_error', 'تعذر إنشاء المنتج', 502);
      return mapProduct(rows[0]);
    },
    async updateProduct(id, patch) {
      const rows = await call('gedo_products', {
        method: 'PATCH',
        query: `?id=eq.${enc(id)}&select=${PRODUCT_COLUMNS}`,
        body: productToRow(patch, true),
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('product_not_found', 'المنتج غير موجود', 404);
      return mapProduct(rows[0]);
    },

    // ---------- wallet ----------
    async getBalance(userId) {
      const rows = await call('gedo_wallets', { query: `?user_id=eq.${enc(userId)}&select=balance_cents&limit=1` });
      return Number(rows?.[0]?.balance_cents ?? 0);
    },

    // ---------- deposits ----------
    async createDeposit({ userId, amountCents, method, reference, receipt }) {
      const rows = await call('gedo_deposits', {
        method: 'POST',
        query: `?select=${DEPOSIT_COLUMNS}`,
        body: {
          user_id: userId,
          amount_cents: amountCents,
          method: method || '',
          reference: reference || '',
          receipt_filename: receipt?.filename ?? null,
          receipt_content_type: receipt?.contentType ?? null,
          receipt_base64: receipt?.dataBase64 ?? null,
          receipt_size: receipt?.size ?? null,
        },
        prefer: 'return=representation',
      });
      if (!rows?.[0]) throw new StoreError('database_error', 'تعذر إنشاء طلب الإيداع', 502);
      return mapDeposit(rows[0]);
    },
    async getDeposit(id) {
      const rows = await call('gedo_deposits', { query: `?select=${DEPOSIT_COLUMNS}&id=eq.${enc(id)}&limit=1` });
      return mapDeposit(rows?.[0]);
    },
    async listDeposits({ userId = null } = {}) {
      const query = `?select=${DEPOSIT_COLUMNS}&order=created_at.desc${userId ? `&user_id=eq.${enc(userId)}` : ''}`;
      const rows = await call('gedo_deposits', { query });
      return (rows || []).map(mapDeposit);
    },
    async getDepositReceipt(depositId) {
      const rows = await call('gedo_deposits', {
        query: `?select=receipt_filename,receipt_content_type,receipt_base64&id=eq.${enc(depositId)}&limit=1`,
      });
      const row = rows?.[0];
      if (!row?.receipt_base64) return null;
      return { filename: row.receipt_filename, contentType: row.receipt_content_type, dataBase64: row.receipt_base64 };
    },
    async reviewDeposit({ depositId, adminId, action, note = null }) {
      const data = await call('rpc/gedo_review_deposit', {
        method: 'POST',
        body: { p_deposit_id: depositId, p_admin_id: adminId, p_action: action, p_note: note },
      });
      return { deposit: mapDeposit(data?.deposit), balanceCents: Number(data?.balanceCents ?? data?.balance_cents ?? 0) };
    },

    // ---------- orders ----------
    async placeOrder({ userId, productId, quantity, accountLink }) {
      const data = await call('rpc/gedo_place_order', {
        method: 'POST',
        body: { p_user_id: userId, p_product_id: productId, p_quantity: quantity, p_account_link: accountLink || '' },
      });
      return { order: mapOrder(data?.order), balanceCents: Number(data?.balanceCents ?? data?.balance_cents ?? 0) };
    },
    async getOrder(id) {
      const rows = await call('gedo_orders', { query: `?select=${ORDER_COLUMNS}&id=eq.${enc(id)}&limit=1` });
      return mapOrder(rows?.[0]);
    },
    async listOrders({ userId = null } = {}) {
      const query = `?select=${ORDER_COLUMNS}&order=created_at.desc${userId ? `&user_id=eq.${enc(userId)}` : ''}`;
      const rows = await call('gedo_orders', { query });
      return (rows || []).map(mapOrder);
    },
    async updateOrderStatus({ orderId, adminId, status, note = null }) {
      const data = await call('rpc/gedo_update_order_status', {
        method: 'POST',
        body: { p_order_id: orderId, p_admin_id: adminId, p_status: status, p_note: note },
      });
      return { order: mapOrder(data?.order), balanceCents: Number(data?.balanceCents ?? data?.balance_cents ?? 0) };
    },

    // ---------- transactions / admin ----------
    async listTransactions({ userId = null, limit = 200 } = {}) {
      const query = `?select=${TX_COLUMNS}&order=created_at.desc&limit=${Number(limit) || 200}${userId ? `&user_id=eq.${enc(userId)}` : ''}`;
      const rows = await call('gedo_transactions', { query });
      return (rows || []).map(mapTransaction);
    },
    async adjustBalance({ userId, adminId, amountCents, note = null }) {
      const data = await call('rpc/gedo_adjust_balance', {
        method: 'POST',
        body: { p_user_id: userId, p_admin_id: adminId, p_amount_cents: amountCents, p_note: note },
      });
      return { balanceCents: Number(data?.balanceCents ?? data?.balance_cents ?? 0), transaction: mapTransaction(data?.transaction) };
    },
    async adminStats() {
      const data = await call('rpc/gedo_admin_stats', { method: 'POST', body: {} });
      const stats = data?.stats ?? data ?? {};
      return {
        customers: Number(stats.customers ?? 0),
        pendingCustomers: Number(stats.pendingCustomers ?? stats.pending_customers ?? 0),
        pendingDeposits: Number(stats.pendingDeposits ?? stats.pending_deposits ?? 0),
        pendingDepositsCents: Number(stats.pendingDepositsCents ?? stats.pending_deposits_cents ?? 0),
        openOrders: Number(stats.openOrders ?? stats.open_orders ?? 0),
        totalOrders: Number(stats.totalOrders ?? stats.total_orders ?? 0),
        salesCents: Number(stats.salesCents ?? stats.sales_cents ?? 0),
        walletsTotalCents: Number(stats.walletsTotalCents ?? stats.wallets_total_cents ?? 0),
      };
    },
  };
}

function productToRow(data, partial = false) {
  const row = {};
  const set = (key, value) => {
    if (!partial || value !== undefined) row[key] = value;
  };
  set('category_id', data.categoryId);
  set('name', data.name);
  set('description', data.description ?? '');
  set('image_url', data.imageUrl ?? '');
  set('pricing_method', data.pricingMethod);
  set('unit_price_cents', data.unitPriceCents);
  set('min_quantity', data.minQuantity ?? 1);
  set('max_quantity', data.maxQuantity ?? 10_000_000);
  set('requires_account_link', data.requiresAccountLink !== false);
  set('account_link_label', data.accountLinkLabel ?? '');
  set('is_active', data.isActive !== false);
  if (partial) row.updated_at = new Date().toISOString();
  return row;
}
