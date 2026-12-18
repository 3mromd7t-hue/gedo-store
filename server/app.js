/**
 * Gedo Store HTTP API — framework-free, Web-standard Request/Response handler.
 * Runs on Node (server/node.js) and Cloudflare Workers (worker/index.js).
 */

import {
  base64ToBytes,
  cleanText,
  fail,
  isEmail,
  isSafeHttpUrl,
  json,
  normalizeEmail,
  parseAmountCents,
  parseCookies,
  readJsonBody,
  slugify,
} from './lib.js';
import { hashPassword, randomToken, sha256Hex, verifyPassword } from './auth.js';
import { computeTotalCents, PRICING_METHODS, PricingError } from './pricing.js';
import { StoreError, ORDER_STATUSES } from './store/errors.js';

export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const DEPOSIT_METHODS = [
  { value: 'vodafone_cash', label: 'فودافون كاش' },
  { value: 'instapay', label: 'InstaPay' },
  { value: 'bank_transfer', label: 'تحويل بنكي' },
  { value: 'other', label: 'طريقة أخرى' },
];
export const MIN_DEPOSIT_CENTS = 5_00;
export const MAX_DEPOSIT_CENTS = 100_000_00;
export const MIN_PASSWORD_LENGTH = 8;

const ORDER_STATUS_LABELS = {
  pending: 'جديد',
  processing: 'قيد التنفيذ',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

function publicUser(user, balanceCents) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName || '',
    phone: user.phone || '',
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    balanceCents: Number(balanceCents ?? user.balanceCents ?? 0),
  };
}

export async function createApp({ store, config }) {
  const routes = [];
  const route = (method, path, handler) => {
    routes.push({ method, segments: path.split('/').filter(Boolean), handler });
  };

  function matchRoute(method, pathname) {
    const parts = pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    for (const r of routes) {
      if (r.method !== method || r.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const seg = r.segments[i];
        if (seg.startsWith(':')) params[seg.slice(1)] = parts[i];
        else if (seg !== parts[i]) { ok = false; break; }
      }
      if (ok) return { handler: r.handler, params };
    }
    return null;
  }

  // ---------- bootstrap admin ----------
  async function ensureBootstrapAdmin() {
    if (!config.adminEmail || !config.adminPassword) return;
    if (!isEmail(config.adminEmail)) return;
    if (config.adminPassword.length < MIN_PASSWORD_LENGTH) {
      console.warn('[gedo] ADMIN_PASSWORD is shorter than 8 characters; admin bootstrap skipped.');
      return;
    }
    const existing = await store.findUserByEmail(config.adminEmail);
    if (existing) return;
    const passwordHash = await hashPassword(config.adminPassword);
    await store.ensureAdmin({ email: config.adminEmail, passwordHash });
    console.log(`[gedo] bootstrap admin created for ${config.adminEmail}`);
  }
  await ensureBootstrapAdmin();

  // ---------- auth helpers ----------
  const cookieSecure = (request) => {
    const proto = request.headers.get('x-forwarded-proto') || '';
    try {
      return proto.split(',')[0].trim() === 'https' || new URL(request.url).protocol === 'https:';
    } catch {
      return false;
    }
  };

  function sessionCookie(request, token, maxAgeSeconds) {
    const parts = [
      `${config.sessionCookie}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSeconds}`,
    ];
    if (cookieSecure(request)) parts.push('Secure');
    return parts.join('; ');
  }

  async function resolveUser(request) {
    const cookies = parseCookies(request.headers.get('cookie'));
    const token = cookies[config.sessionCookie];
    if (!token || token.length < 20) return null;
    const tokenHash = await sha256Hex(token);
    const user = await store.findUserBySessionHash(tokenHash);
    return user || null;
  }

  // ---------- validation helpers ----------
  function parseCategoryPayload(body, { partial = false } = {}) {
    const out = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (!partial || has('name')) {
      const name = cleanText(body.name, 80);
      if (name.length < 2) throw new StoreError('invalid_name', 'اسم القسم مطلوب (حرفان على الأقل)');
      out.name = name;
    }
    if (!partial || has('slug')) {
      const slug = cleanText(body.slug, 60).toLowerCase();
      if (slug && !/^[a-z0-9\u0600-\u06FF][a-z0-9\u0600-\u06FF-]*$/.test(slug)) {
        throw new StoreError('invalid_slug', 'معرف القسم (slug) يجب أن يحتوي حروفاً وأرقاماً وشرطات فقط');
      }
      if (slug && !partial) out.slug = slug;
      else if (!partial) out.slug = slugify(body.name) || `section-${Date.now().toString(36)}`;
    }
    if (!partial || has('description')) out.description = cleanText(body.description, 300);
    if (!partial || has('sortOrder')) {
      const n = Number(body.sortOrder ?? 0);
      out.sortOrder = Number.isFinite(n) ? Math.max(-1000, Math.min(1000, Math.trunc(n))) : 0;
    }
    if (!partial || has('isActive')) out.isActive = body.isActive !== false;
    return out;
  }

  function parseProductPayload(body, { partial = false } = {}) {
    const out = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (!partial || has('categoryId')) {
      const categoryId = cleanText(body.categoryId, 64);
      if (!categoryId) throw new StoreError('invalid_category', 'يجب اختيار القسم');
      out.categoryId = categoryId;
    }
    if (!partial || has('name')) {
      const name = cleanText(body.name, 120);
      if (name.length < 2) throw new StoreError('invalid_name', 'اسم المنتج مطلوب (حرفان على الأقل)');
      out.name = name;
    }
    if (!partial || has('description')) out.description = cleanText(body.description, 2000);
    if (!partial || has('imageUrl')) {
      const raw = cleanText(body.imageUrl, 500);
      if (raw && !isSafeHttpUrl(raw) && !raw.startsWith('/')) {
        throw new StoreError('invalid_image', 'رابط صورة المنتج يجب أن يبدأ بـ http:// أو https://');
      }
      out.imageUrl = raw;
    }
    if (!partial || has('pricingMethod')) {
      const method = cleanText(body.pricingMethod, 30);
      if (!PRICING_METHODS.includes(method)) throw new StoreError('invalid_pricing_method', 'طريقة التسعير غير مدعومة');
      out.pricingMethod = method;
    }
    if (!partial || has('unitPrice') || has('unitPriceCents')) {
      const cents = body.unitPriceCents !== undefined ? Number(body.unitPriceCents) : parseAmountCents(body.unitPrice);
      if (!Number.isInteger(cents) || cents <= 0) throw new StoreError('invalid_price', 'سعر الوحدة غير صالح');
      if (cents > 100_000_000) throw new StoreError('invalid_price', 'سعر الوحدة أكبر من الحد المسموح');
      out.unitPriceCents = cents;
    }
    if (!partial || has('minQuantity')) {
      const n = Number(body.minQuantity ?? 1);
      if (!Number.isInteger(n) || n < 1) throw new StoreError('invalid_min_quantity', 'أقل كمية غير صالحة');
      out.minQuantity = n;
    }
    if (!partial || has('maxQuantity')) {
      const n = Number(body.maxQuantity ?? 10_000_000);
      if (!Number.isInteger(n) || n < 1 || n > 10_000_000) throw new StoreError('invalid_max_quantity', 'أقصى كمية غير صالحة');
      out.maxQuantity = n;
    }
    if (!partial || has('requiresAccountLink')) out.requiresAccountLink = body.requiresAccountLink !== false;
    if (!partial || has('accountLinkLabel')) {
      out.accountLinkLabel = cleanText(body.accountLinkLabel, 100) || 'رابط الحساب / اسم المستخدم';
    }
    if (!partial || has('isActive')) out.isActive = body.isActive !== false;
    if (out.minQuantity !== undefined && out.maxQuantity !== undefined && out.maxQuantity < out.minQuantity) {
      throw new StoreError('invalid_quantity_range', 'أقصى كمية يجب أن تكون أكبر من أو تساوي أقل كمية');
    }
    return out;
  }

  function requireAuth(handler, { admin = false } = {}) {
    return async (ctx) => {
      if (!ctx.user) return fail(401, 'يجب تسجيل الدخول أولاً', 'unauthenticated');
      if (admin) {
        if (ctx.user.role !== 'admin' || ctx.user.status !== 'active') {
          return fail(403, 'صلاحيات المدير مطلوبة', 'forbidden');
        }
      } else if (ctx.user.status !== 'active') {
        return fail(403, 'الحساب غير مفعل بعد. انتظر موافقة الإدارة.', 'account_inactive');
      }
      return handler(ctx);
    };
  }

  // ---------- public routes ----------
  route('GET', '/api/health', async () => json({ ok: true, store: store.driver, time: new Date().toISOString() }));

  route('GET', '/api/site', async () =>
    json({
      siteName: config.siteName,
      whatsapp: config.whatsapp,
      currency: config.currency,
      currencyLabel: config.currencyLabel,
      pricingMethods: [
        { value: 'per_unit', label: 'لكل وحدة', hint: 'السعر × الكمية' },
        { value: 'per_thousand', label: 'لكل 1000 وحدة', hint: 'السعر × الكمية ÷ 1000' },
        { value: 'per_order', label: 'سعر ثابت للطلب', hint: 'سعر واحد للطلب كامل (الكمية 1)' },
      ],
      depositMethods: DEPOSIT_METHODS,
      receiptTypes: RECEIPT_TYPES,
      minDepositCents: MIN_DEPOSIT_CENTS,
      maxDepositCents: MAX_DEPOSIT_CENTS,
      maxReceiptBytes: config.maxReceiptBytes,
      orderStatuses: ORDER_STATUSES.map((value) => ({ value, label: ORDER_STATUS_LABELS[value] })),
    }),
  );

  route('GET', '/api/categories', async () => json({ categories: await store.listCategories({ activeOnly: true }) }));

  route('GET', '/api/categories/:slug', async ({ params }) => {
    const category = await store.getCategoryBySlug(params.slug);
    if (!category || !category.isActive) return fail(404, 'القسم غير موجود', 'category_not_found');
    const products = await store.listProducts({ categoryId: category.id, activeOnly: true });
    return json({ category, products });
  });

  route('GET', '/api/products/:id', async ({ params }) => {
    const product = await store.getProduct(params.id);
    if (!product || !product.isActive) return fail(404, 'المنتج غير موجود', 'product_not_found');
    const category = await store.getCategory(product.categoryId);
    if (!category || !category.isActive) return fail(404, 'المنتج غير موجود', 'product_not_found');
    return json({ product, category });
  });

  // ---------- auth ----------
  route('POST', '/api/auth/register', async (ctx) => {
    const { body } = ctx;
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const fullName = cleanText(body.fullName, 80);
    const phone = cleanText(body.phone, 20);
    if (!isEmail(email)) return fail(400, 'البريد الإلكتروني غير صالح', 'invalid_email');
    if (password.length < MIN_PASSWORD_LENGTH) return fail(400, `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`, 'weak_password');
    if (password.length > 128) return fail(400, 'كلمة المرور طويلة جداً', 'invalid_password');
    if (fullName.length < 2) return fail(400, 'الاسم مطلوب', 'invalid_name');
    const passwordHash = await hashPassword(password);
    const user = await store.createUser({ email, passwordHash, fullName, phone, role: 'customer', status: 'pending' });
    return json({ message: 'registered_pending_approval', user: publicUser(user, 0) }, { status: 201 });
  });

  route('POST', '/api/auth/login', async (ctx) => {
    const { body } = ctx;
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) return fail(400, 'أدخل البريد الإلكتروني وكلمة المرور', 'missing_credentials');
    const user = await store.findUserByEmail(email);
    const ok = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !ok) return fail(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة', 'invalid_credentials');
    if (user.status === 'pending') return fail(403, 'حسابك قيد مراجعة الإدارة، سيتم تفعيله قريباً', 'pending_approval');
    if (user.status === 'rejected') return fail(403, 'تم رفض طلب حسابك، تواصل مع الدعم', 'account_rejected');
    if (user.status === 'disabled') return fail(403, 'حسابك موقوف حالياً، تواصل مع الدعم', 'account_disabled');
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + config.sessionDays * 86400 * 1000).toISOString();
    await store.createSession({ userId: user.id, tokenHash, expiresAt });
    const balanceCents = await store.getBalance(user.id);
    return json({ user: publicUser(user, balanceCents) }, { headers: { 'set-cookie': sessionCookie(ctx.request, token, config.sessionDays * 86400) } });
  });

  route('POST', '/api/auth/logout', async (ctx) => {
    const cookies = parseCookies(ctx.request.headers.get('cookie'));
    const token = cookies[config.sessionCookie];
    if (token) await store.deleteSession(await sha256Hex(token)).catch(() => {});
    return json({ ok: true }, { headers: { 'set-cookie': sessionCookie(ctx.request, '', 0) } });
  });

  route('GET', '/api/auth/me', async (ctx) => {
    if (!ctx.user) return json({ user: null });
    const balanceCents = await store.getBalance(ctx.user.id);
    return json({ user: publicUser(ctx.user, balanceCents) });
  });

  // ---------- customer ----------
  route('GET', '/api/me/orders', requireAuth(async (ctx) => {
    const orders = await store.listOrders({ userId: ctx.user.id });
    return json({ orders });
  }));

  route('GET', '/api/me/orders/:id', requireAuth(async (ctx) => {
    const order = await store.getOrder(ctx.params.id);
    if (!order || order.userId !== ctx.user.id) return fail(404, 'الطلب غير موجود', 'order_not_found');
    return json({ order });
  }));

  route('GET', '/api/me/deposits', requireAuth(async (ctx) => {
    const deposits = await store.listDeposits({ userId: ctx.user.id });
    return json({ deposits });
  }));

  route('GET', '/api/me/transactions', requireAuth(async (ctx) => {
    const transactions = await store.listTransactions({ userId: ctx.user.id, limit: 200 });
    return json({ transactions });
  }));

  route('POST', '/api/me/deposits', requireAuth(async (ctx) => {
    const { body } = ctx;
    const amountCents = parseAmountCents(body.amount);
    if (!Number.isInteger(amountCents) || amountCents < MIN_DEPOSIT_CENTS) {
      return fail(400, `أقل مبلغ إيداع هو ${MIN_DEPOSIT_CENTS / 100} ${config.currencyLabel}`, 'invalid_amount');
    }
    if (amountCents > MAX_DEPOSIT_CENTS) {
      return fail(400, `أقصى مبلغ إيداع هو ${(MAX_DEPOSIT_CENTS / 100).toLocaleString('en-US')} ${config.currencyLabel}`, 'amount_too_large');
    }
    const method = cleanText(body.method, 40);
    if (!DEPOSIT_METHODS.some((m) => m.value === method)) return fail(400, 'طريقة الإيداع غير مدعومة', 'invalid_method');
    const reference = cleanText(body.reference, 120);

    const receiptRaw = body.receipt;
    if (!receiptRaw || typeof receiptRaw !== 'object') return fail(400, 'صورة إيصال التحويل مطلوبة', 'receipt_required');
    const contentType = cleanText(receiptRaw.contentType, 80).toLowerCase();
    if (!RECEIPT_TYPES.includes(contentType)) return fail(400, 'نوع الملف غير مدعوم (صورة JPG/PNG/WEBP أو PDF)', 'invalid_receipt_type');
    const dataBase64 = typeof receiptRaw.dataBase64 === 'string'
      ? receiptRaw.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
      : '';
    if (!dataBase64) return fail(400, 'صورة إيصال التحويل مطلوبة', 'receipt_required');
    const bytes = base64ToBytes(dataBase64);
    if (bytes.length === 0) return fail(400, 'ملف الإيصال فارغ', 'receipt_empty');
    if (bytes.length > config.maxReceiptBytes) {
      return fail(413, `حجم الإيصال يجب أن يكون أقل من ${Math.round(config.maxReceiptBytes / 1024 / 1024)} ميجابايت`, 'receipt_too_large');
    }
    const filename = cleanText(receiptRaw.filename, 120) || 'receipt';
    const deposit = await store.createDeposit({
      userId: ctx.user.id,
      amountCents,
      method,
      reference,
      receipt: { filename, contentType, size: bytes.length, dataBase64 },
    });
    return json({ deposit }, { status: 201 });
  }));

  route('POST', '/api/me/orders', requireAuth(async (ctx) => {
    const { body } = ctx;
    const productId = cleanText(body.productId, 64);
    if (!productId) return fail(400, 'المنتج مطلوب', 'product_required');
    const product = await store.getProduct(productId);
    if (!product || !product.isActive) return fail(404, 'المنتج غير موجود أو غير متاح', 'product_not_found');
    const accountLink = cleanText(body.accountLink, 500);
    if (product.requiresAccountLink && accountLink.length < 3) {
      return fail(400, product.accountLinkLabel ? `${product.accountLinkLabel} مطلوب` : 'رابط/اسم الحساب مطلوب', 'account_link_required');
    }
    // Server-side price preview is only for validation; the store recomputes inside its atomic transaction.
    computeTotalCents(product, body.quantity);
    const result = await store.placeOrder({
      userId: ctx.user.id,
      productId: product.id,
      quantity: body.quantity,
      accountLink,
    });
    return json(result, { status: 201 });
  }));

  // ---------- receipts (owner or admin) ----------
  route('GET', '/api/deposits/:id/receipt', async (ctx) => {
    if (!ctx.user) return fail(401, 'يجب تسجيل الدخول أولاً', 'unauthenticated');
    const deposit = await store.getDeposit(ctx.params.id);
    if (!deposit) return fail(404, 'طلب الإيداع غير موجود', 'deposit_not_found');
    const isAdmin = ctx.user.role === 'admin' && ctx.user.status === 'active';
    if (!isAdmin && deposit.userId !== ctx.user.id) return fail(403, 'غير مسموح', 'forbidden');
    const receipt = await store.getDepositReceipt(deposit.id);
    if (!receipt) return fail(404, 'لا يوجد إيصال لهذا الطلب', 'receipt_not_found');
    const bytes = base64ToBytes(receipt.dataBase64);
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': receipt.contentType || 'application/octet-stream',
        'content-disposition': `inline; filename="${encodeURIComponent(receipt.filename || 'receipt')}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });

  // ---------- admin ----------
  const admin = (handler) => requireAuth(handler, { admin: true });

  const withUserMap = async (items) => {
    const users = await store.listUsers();
    const map = new Map(users.map((u) => [u.id, u]));
    return { map, users };
  };

  route('GET', '/api/admin/stats', admin(async () => json({ stats: await store.adminStats() })));

  route('GET', '/api/admin/categories', admin(async () => json({ categories: await store.listCategories() })));
  route('POST', '/api/admin/categories', admin(async (ctx) => {
    const data = parseCategoryPayload(ctx.body);
    return json({ category: await store.createCategory(data) }, { status: 201 });
  }));
  route('PATCH', '/api/admin/categories/:id', admin(async (ctx) => {
    const data = parseCategoryPayload(ctx.body, { partial: true });
    return json({ category: await store.updateCategory(ctx.params.id, data) });
  }));

  route('GET', '/api/admin/products', admin(async (ctx) => {
    const categoryId = ctx.url.searchParams.get('categoryId') || null;
    return json({ products: await store.listProducts({ categoryId }), categories: await store.listCategories() });
  }));
  route('POST', '/api/admin/products', admin(async (ctx) => {
    const data = parseProductPayload(ctx.body);
    return json({ product: await store.createProduct(data) }, { status: 201 });
  }));
  route('PATCH', '/api/admin/products/:id', admin(async (ctx) => {
    const data = parseProductPayload(ctx.body, { partial: true });
    return json({ product: await store.updateProduct(ctx.params.id, data) });
  }));

  route('GET', '/api/admin/customers', admin(async () => {
    const users = await store.listUsers();
    // Never send password hashes to the browser.
    return json({ customers: users.map((u) => publicUser(u, u.balanceCents)) });
  }));
  route('PATCH', '/api/admin/customers/:id', admin(async (ctx) => {
    const status = cleanText(ctx.body.status, 20);
    if (!['pending', 'active', 'rejected', 'disabled'].includes(status)) {
      return fail(400, 'حالة الحساب غير صالحة', 'invalid_status');
    }
    const target = await store.findUserById(ctx.params.id);
    if (!target) return fail(404, 'الحساب غير موجود', 'user_not_found');
    if (target.id === ctx.user.id) return fail(400, 'لا يمكنك تغيير حالة حسابك', 'self_change_forbidden');
    const user = await store.setUserStatus(target.id, status);
    return json({ customer: publicUser(user, await store.getBalance(user.id)) });
  }));
  route('POST', '/api/admin/customers/:id/adjust', admin(async (ctx) => {
    const amountCents = parseAmountCents(String(ctx.body.amount ?? '').replace(/^-/, ''));
    if (!Number.isInteger(amountCents) || amountCents === 0) return fail(400, 'المبلغ غير صالح', 'invalid_amount');
    const signed = String(ctx.body.amount).trim().startsWith('-') ? -amountCents : amountCents;
    const note = cleanText(ctx.body.note, 200);
    const result = await store.adjustBalance({ userId: ctx.params.id, adminId: ctx.user.id, amountCents: signed, note });
    return json(result);
  }));

  route('GET', '/api/admin/deposits', admin(async () => {
    const deposits = await store.listDeposits();
    const { map } = await withUserMap();
    return json({
      deposits: deposits.map((d) => ({
        ...d,
        user: map.get(d.userId) ? { id: d.userId, email: map.get(d.userId).email, fullName: map.get(d.userId).fullName } : null,
      })),
    });
  }));
  route('POST', '/api/admin/deposits/:id/review', admin(async (ctx) => {
    const action = cleanText(ctx.body.action, 20);
    if (action !== 'approve' && action !== 'reject') return fail(400, 'الإجراء غير صالح', 'invalid_action');
    const note = cleanText(ctx.body.note, 200) || null;
    const result = await store.reviewDeposit({ depositId: ctx.params.id, adminId: ctx.user.id, action, note });
    return json(result);
  }));

  route('GET', '/api/admin/orders', admin(async () => {
    const orders = await store.listOrders();
    const { map } = await withUserMap();
    return json({
      orders: orders.map((o) => ({
        ...o,
        user: map.get(o.userId) ? { id: o.userId, email: map.get(o.userId).email, fullName: map.get(o.userId).fullName } : null,
      })),
    });
  }));
  route('POST', '/api/admin/orders/:id/status', admin(async (ctx) => {
    const status = cleanText(ctx.body.status, 20);
    if (!ORDER_STATUSES.includes(status)) return fail(400, 'حالة الطلب غير صالحة', 'invalid_status');
    const note = cleanText(ctx.body.note, 200) || null;
    const result = await store.updateOrderStatus({ orderId: ctx.params.id, adminId: ctx.user.id, status, note });
    return json(result);
  }));

  route('GET', '/api/admin/transactions', admin(async () => {
    const transactions = await store.listTransactions({ limit: 500 });
    const { map } = await withUserMap();
    return json({
      transactions: transactions.map((t) => ({
        ...t,
        user: map.get(t.userId) ? { id: t.userId, email: map.get(t.userId).email } : null,
      })),
    });
  }));

  // ---------- dispatcher ----------
  const rateBuckets = new Map();
  function rateLimited(ip) {
    if (!ip) return false;
    const now = Date.now();
    const windowMs = 10 * 60 * 1000;
    const bucket = rateBuckets.get(ip);
    if (!bucket || now - bucket.start > windowMs) {
      rateBuckets.set(ip, { start: now, count: 1 });
      return false;
    }
    bucket.count += 1;
    return bucket.count > 30;
  }

  return async function handle(request, context = {}) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return fail(400, 'طلب غير صالح', 'bad_request');
    }
    if (!url.pathname.startsWith('/api/')) return fail(404, 'المسار غير موجود', 'not_found');

    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = request.headers.get('origin');
      if (origin) {
        let originHost = '';
        try { originHost = new URL(origin).host; } catch { return fail(403, 'طلب غير مسموح', 'bad_origin'); }
        const host = request.headers.get('host') || url.host;
        if (originHost !== host) return fail(403, 'طلب غير مسموح', 'bad_origin');
      }
      if (url.pathname.startsWith('/api/auth/') && rateLimited(context.ip)) {
        return fail(429, 'محاولات كثيرة، حاول مرة أخرى بعد قليل', 'rate_limited');
      }
    }

    const matched = matchRoute(method, url.pathname);
    if (!matched) return fail(404, 'المسار غير موجود', 'not_found');

    try {
      const ctx = { request, url, params: matched.params, method, user: null, body: {}, ip: context.ip || '' };
      if (method !== 'GET' && method !== 'HEAD') {
        ctx.body = await readJsonBody(request, 4 * 1024 * 1024);
      }
      ctx.user = await resolveUser(request);
      return await matched.handler(ctx);
    } catch (error) {
      if (error instanceof StoreError || error instanceof PricingError) {
        return fail(error.status || 400, error.message, error.code);
      }
      if (error && error.status) {
        const messages = {
          invalid_json: 'بيانات الطلب غير صالحة',
          invalid_body: 'بيانات الطلب غير صالحة',
          body_too_large: 'حجم الطلب أكبر من المسموح',
        };
        return fail(error.status, messages[error.message] || 'طلب غير صالح', error.message);
      }
      console.error('[gedo] unhandled error:', error && error.stack ? error.stack : error);
      return fail(500, 'حدث خطأ غير متوقع، حاول مرة أخرى', 'internal_error');
    }
  };
}
