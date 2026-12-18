/**
 * Local JSON store (development, tests and single-process hosting without Supabase).
 * All mutations run through an exclusive queue and are persisted atomically
 * (write to temp file + rename), so balance checks and debits cannot interleave.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { uuid } from '../lib.js';
import { computeTotalCents } from '../pricing.js';
import { ORDER_STATUSES, StoreError } from './errors.js';

const EMPTY = {
  version: 1,
  users: [],
  categories: [],
  products: [],
  sessions: [],
  wallets: [],
  deposits: [],
  receipts: [],
  orders: [],
  transactions: [],
};

function nowIso() {
  return new Date().toISOString();
}

function publicReceipt(receipt) {
  if (!receipt) return null;
  return { filename: receipt.filename, contentType: receipt.contentType, size: receipt.size };
}

export function createLocalStore(options = {}) {
  const dataDir = options.dataDir === undefined ? 'data' : options.dataDir;
  const file = dataDir ? join(dataDir, 'store.json') : null;
  let state = structuredClone(EMPTY);

  if (file) {
    mkdirSync(dataDir, { recursive: true });
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      state = { ...structuredClone(EMPTY), ...parsed };
    }
  }

  // Seed the four store categories on an empty store (same seed as the Supabase migration).
  if (!state.categories.length) {
    const created = nowIso();
    state.categories = [
      { id: uuid(), name: 'تطبيقات', slug: 'apps', description: 'اشتراكات وتطبيقات مميزة', sortOrder: 1, isActive: true, createdAt: created },
      { id: uuid(), name: 'ألعاب', slug: 'games', description: 'شدات وصناديق وعروض ألعاب', sortOrder: 2, isActive: true, createdAt: created },
      { id: uuid(), name: 'متابعين السوشيال ميديا', slug: 'social-media', description: 'متابعين، إعجابات، ومشاهدات', sortOrder: 3, isActive: true, createdAt: created },
      { id: uuid(), name: 'خدمات أخرى', slug: 'other-services', description: 'خدمات رقمية متنوعة', sortOrder: 4, isActive: true, createdAt: created },
    ];
  }

  let chain = Promise.resolve();
  function exclusive(fn) {
    const run = chain.then(fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }
  function persist() {
    if (!file) return;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  }

  const findWallet = (userId) => state.wallets.find((w) => w.userId === userId);
  const stripDeposit = (deposit) => ({
    id: deposit.id,
    userId: deposit.userId,
    amountCents: deposit.amountCents,
    method: deposit.method,
    reference: deposit.reference,
    status: deposit.status,
    adminNote: deposit.adminNote,
    reviewedBy: deposit.reviewedBy,
    createdAt: deposit.createdAt,
    reviewedAt: deposit.reviewedAt,
    receipt: publicReceipt(state.receipts.find((r) => r.depositId === deposit.id)),
  });

  return {
    driver: 'local',

    // ---------- users ----------
    async findUserByEmail(email) {
      return state.users.find((u) => u.email === email) || null;
    },
    async findUserById(id) {
      return state.users.find((u) => u.id === id) || null;
    },
    async createUser({ email, passwordHash, fullName, phone, role = 'customer', status = 'pending' }) {
      return exclusive(() => {
        if (state.users.some((u) => u.email === email)) {
          throw new StoreError('duplicate_email', 'هذا البريد الإلكتروني مسجل بالفعل', 409);
        }
        const user = {
          id: uuid(),
          email,
          passwordHash,
          fullName: fullName || '',
          phone: phone || '',
          role,
          status,
          createdAt: nowIso(),
        };
        state.users.push(user);
        state.wallets.push({ userId: user.id, balanceCents: 0, updatedAt: nowIso() });
        persist();
        return user;
      });
    },
    async setUserStatus(id, status) {
      return exclusive(() => {
        const user = state.users.find((u) => u.id === id);
        if (!user) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        user.status = status;
        user.updatedAt = nowIso();
        persist();
        return user;
      });
    },
    async listUsers() {
      return [...state.users]
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((u) => ({ ...u, balanceCents: findWallet(u.id)?.balanceCents ?? 0 }));
    },
    async ensureAdmin({ email, passwordHash, fullName = 'مدير المتجر' }) {
      return exclusive(() => {
        const existing = state.users.find((u) => u.email === email);
        if (existing) return { created: false, user: existing };
        const user = {
          id: uuid(),
          email,
          passwordHash,
          fullName,
          phone: '',
          role: 'admin',
          status: 'active',
          createdAt: nowIso(),
        };
        state.users.push(user);
        state.wallets.push({ userId: user.id, balanceCents: 0, updatedAt: nowIso() });
        persist();
        return { created: true, user };
      });
    },

    // ---------- sessions ----------
    async createSession({ userId, tokenHash, expiresAt }) {
      return exclusive(() => {
        const session = { tokenHash, userId, createdAt: nowIso(), expiresAt };
        state.sessions.push(session);
        persist();
        return session;
      });
    },
    async findUserBySessionHash(tokenHash) {
      const session = state.sessions.find((s) => s.tokenHash === tokenHash);
      if (!session) return null;
      if (new Date(session.expiresAt).getTime() <= Date.now()) {
        await exclusive(() => {
          state.sessions = state.sessions.filter((s) => s.tokenHash !== tokenHash);
          persist();
        });
        return null;
      }
      return state.users.find((u) => u.id === session.userId) || null;
    },
    async deleteSession(tokenHash) {
      return exclusive(() => {
        state.sessions = state.sessions.filter((s) => s.tokenHash !== tokenHash);
        persist();
      });
    },

    // ---------- catalog ----------
    async listCategories({ activeOnly = false } = {}) {
      const counts = new Map();
      for (const p of state.products) {
        if (p.isActive) counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
      }
      return state.categories
        .filter((c) => !activeOnly || c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : 1))
        .map((c) => ({ ...c, productCount: counts.get(c.id) || 0 }));
    },
    async getCategory(id) {
      return state.categories.find((c) => c.id === id) || null;
    },
    async getCategoryBySlug(slug) {
      return state.categories.find((c) => c.slug === slug) || null;
    },
    async createCategory(data) {
      return exclusive(() => {
        if (state.categories.some((c) => c.slug === data.slug)) {
          throw new StoreError('duplicate_slug', 'يوجد قسم آخر بنفس المعرف (slug)', 409);
        }
        const category = { id: uuid(), createdAt: nowIso(), ...data };
        state.categories.push(category);
        persist();
        return category;
      });
    },
    async updateCategory(id, patch) {
      return exclusive(() => {
        const category = state.categories.find((c) => c.id === id);
        if (!category) throw new StoreError('category_not_found', 'القسم غير موجود', 404);
        if (patch.slug && state.categories.some((c) => c.slug === patch.slug && c.id !== id)) {
          throw new StoreError('duplicate_slug', 'يوجد قسم آخر بنفس المعرف (slug)', 409);
        }
        Object.assign(category, patch);
        persist();
        return category;
      });
    },
    async listProducts({ categoryId = null, activeOnly = false } = {}) {
      return state.products
        .filter((p) => (!categoryId || p.categoryId === categoryId) && (!activeOnly || p.isActive))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    },
    async getProduct(id) {
      return state.products.find((p) => p.id === id) || null;
    },
    async createProduct(data) {
      return exclusive(() => {
        if (!state.categories.some((c) => c.id === data.categoryId)) {
          throw new StoreError('category_not_found', 'القسم المحدد غير موجود', 404);
        }
        const product = { id: uuid(), createdAt: nowIso(), ...data };
        state.products.push(product);
        persist();
        return product;
      });
    },
    async updateProduct(id, patch) {
      return exclusive(() => {
        const product = state.products.find((p) => p.id === id);
        if (!product) throw new StoreError('product_not_found', 'المنتج غير موجود', 404);
        if (patch.categoryId && !state.categories.some((c) => c.id === patch.categoryId)) {
          throw new StoreError('category_not_found', 'القسم المحدد غير موجود', 404);
        }
        Object.assign(product, patch);
        persist();
        return product;
      });
    },

    // ---------- wallet ----------
    async getBalance(userId) {
      return findWallet(userId)?.balanceCents ?? 0;
    },

    // ---------- deposits ----------
    async createDeposit({ userId, amountCents, method, reference, receipt }) {
      return exclusive(() => {
        const deposit = {
          id: uuid(),
          userId,
          amountCents,
          method,
          reference,
          status: 'pending',
          adminNote: null,
          reviewedBy: null,
          createdAt: nowIso(),
          reviewedAt: null,
        };
        state.deposits.push(deposit);
        if (receipt) {
          state.receipts.push({
            depositId: deposit.id,
            filename: receipt.filename,
            contentType: receipt.contentType,
            size: receipt.size,
            dataBase64: receipt.dataBase64,
          });
        }
        persist();
        return stripDeposit(deposit);
      });
    },
    async getDeposit(id) {
      const deposit = state.deposits.find((d) => d.id === id);
      return deposit ? stripDeposit(deposit) : null;
    },
    async listDeposits({ userId = null } = {}) {
      return state.deposits
        .filter((d) => !userId || d.userId === userId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map(stripDeposit);
    },
    async getDepositReceipt(depositId) {
      const receipt = state.receipts.find((r) => r.depositId === depositId);
      if (!receipt) return null;
      return { filename: receipt.filename, contentType: receipt.contentType, dataBase64: receipt.dataBase64 };
    },
    async reviewDeposit({ depositId, adminId, action, note = null }) {
      return exclusive(() => {
        const deposit = state.deposits.find((d) => d.id === depositId);
        if (!deposit) throw new StoreError('deposit_not_found', 'طلب الإيداع غير موجود', 404);
        if (deposit.status !== 'pending') {
          throw new StoreError('deposit_not_pending', 'تمت مراجعة هذا الطلب بالفعل', 409);
        }
        const wallet = findWallet(deposit.userId);
        if (!wallet) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        if (action === 'approve') {
          wallet.balanceCents += deposit.amountCents;
          wallet.updatedAt = nowIso();
          state.transactions.push({
            id: uuid(),
            userId: deposit.userId,
            type: 'deposit',
            amountCents: deposit.amountCents,
            balanceAfterCents: wallet.balanceCents,
            reference: deposit.id,
            note: note || 'إيداع يدوي معتمد',
            createdBy: adminId,
            createdAt: nowIso(),
          });
          deposit.status = 'approved';
        } else if (action === 'reject') {
          deposit.status = 'rejected';
        } else {
          throw new StoreError('invalid_action', 'الإجراء غير مدعوم');
        }
        deposit.reviewedBy = adminId;
        deposit.reviewedAt = nowIso();
        deposit.adminNote = note;
        persist();
        return { deposit: stripDeposit(deposit), balanceCents: wallet.balanceCents };
      });
    },

    // ---------- orders ----------
    async placeOrder({ userId, productId, quantity, accountLink }) {
      return exclusive(() => {
        const user = state.users.find((u) => u.id === userId);
        if (!user) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        if (user.status !== 'active') {
          throw new StoreError('account_inactive', 'الحساب غير مفعل، تواصل مع الإدارة', 403);
        }
        const product = state.products.find((p) => p.id === productId);
        if (!product) throw new StoreError('product_not_found', 'المنتج غير موجود', 404);
        if (!product.isActive) throw new StoreError('product_inactive', 'هذا المنتج غير متاح حالياً', 409);
        const category = state.categories.find((c) => c.id === product.categoryId);
        if (!category || !category.isActive) throw new StoreError('product_inactive', 'هذا المنتج غير متاح حالياً', 409);

        const { quantity: qty, totalCents } = computeTotalCents(product, quantity);
        const wallet = findWallet(userId);
        if (!wallet) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        if (wallet.balanceCents < totalCents) {
          throw new StoreError('insufficient_balance', 'رصيد المحفظة غير كافٍ لإتمام الطلب', 402);
        }
        wallet.balanceCents -= totalCents;
        wallet.updatedAt = nowIso();

        const order = {
          id: uuid(),
          userId,
          productId: product.id,
          productName: product.name,
          categoryName: category.name,
          pricingMethod: product.pricingMethod,
          unitPriceCents: product.unitPriceCents,
          quantity: qty,
          totalCents,
          accountLink,
          status: 'pending',
          adminNote: null,
          refundedAt: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        state.orders.push(order);
        state.transactions.push({
          id: uuid(),
          userId,
          type: 'purchase',
          amountCents: -totalCents,
          balanceAfterCents: wallet.balanceCents,
          reference: order.id,
          note: `شراء: ${product.name} × ${qty}`,
          createdBy: userId,
          createdAt: nowIso(),
        });
        persist();
        return { order, balanceCents: wallet.balanceCents };
      });
    },
    async getOrder(id) {
      return state.orders.find((o) => o.id === id) || null;
    },
    async listOrders({ userId = null } = {}) {
      return state.orders
        .filter((o) => !userId || o.userId === userId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    },
    async updateOrderStatus({ orderId, adminId, status, note = null }) {
      return exclusive(() => {
        const order = state.orders.find((o) => o.id === orderId);
        if (!order) throw new StoreError('order_not_found', 'الطلب غير موجود', 404);
        if (!ORDER_STATUSES.includes(status)) throw new StoreError('invalid_status', 'حالة الطلب غير صحيحة');
        const wallet = findWallet(order.userId);
        if (!wallet) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        if (status === 'cancelled' && !order.refundedAt) {
          wallet.balanceCents += order.totalCents;
          wallet.updatedAt = nowIso();
          order.refundedAt = nowIso();
          state.transactions.push({
            id: uuid(),
            userId: order.userId,
            type: 'refund',
            amountCents: order.totalCents,
            balanceAfterCents: wallet.balanceCents,
            reference: order.id,
            note: 'استرداد مبلغ طلب ملغي',
            createdBy: adminId,
            createdAt: nowIso(),
          });
        }
        order.status = status;
        order.adminNote = note ?? order.adminNote ?? null;
        order.updatedAt = nowIso();
        persist();
        return { order, balanceCents: wallet.balanceCents };
      });
    },

    // ---------- transactions / admin ----------
    async listTransactions({ userId = null, limit = 200 } = {}) {
      return state.transactions
        .filter((t) => !userId || t.userId === userId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },
    async adjustBalance({ userId, adminId, amountCents, note = null }) {
      return exclusive(() => {
        if (!Number.isInteger(amountCents) || amountCents === 0) {
          throw new StoreError('invalid_amount', 'المبلغ غير صالح');
        }
        const wallet = findWallet(userId);
        if (!wallet) throw new StoreError('user_not_found', 'الحساب غير موجود', 404);
        const next = wallet.balanceCents + amountCents;
        if (next < 0) throw new StoreError('insufficient_balance', 'لا يمكن أن يصبح الرصيد سالباً', 402);
        wallet.balanceCents = next;
        wallet.updatedAt = nowIso();
        const transaction = {
          id: uuid(),
          userId,
          type: 'adjustment',
          amountCents,
          balanceAfterCents: next,
          reference: null,
          note: note || 'تعديل رصيد يدوي من الإدارة',
          createdBy: adminId,
          createdAt: nowIso(),
        };
        state.transactions.push(transaction);
        persist();
        return { balanceCents: next, transaction };
      });
    },
    async adminStats() {
      const pendingDeposits = state.deposits.filter((d) => d.status === 'pending');
      const activeOrders = state.orders.filter((o) => o.status !== 'cancelled');
      return {
        customers: state.users.filter((u) => u.role === 'customer').length,
        pendingCustomers: state.users.filter((u) => u.role === 'customer' && u.status === 'pending').length,
        pendingDeposits: pendingDeposits.length,
        pendingDepositsCents: pendingDeposits.reduce((sum, d) => sum + d.amountCents, 0),
        openOrders: state.orders.filter((o) => o.status === 'pending' || o.status === 'processing').length,
        totalOrders: state.orders.length,
        salesCents: activeOrders.reduce((sum, o) => sum + o.totalCents, 0),
        walletsTotalCents: state.wallets.reduce((sum, w) => sum + w.balanceCents, 0),
      };
    },
  };
}
