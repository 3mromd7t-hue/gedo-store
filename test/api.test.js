import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { createLocalStore } from '../server/store/local.js';

const ADMIN_EMAIL = 'admin@gedo.test';
const ADMIN_PASSWORD = 'GedoAdmin#2026';
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function client(app) {
  return async function call(method, path, { body, cookie, headers } = {}) {
    const h = { ...(headers || {}) };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (cookie) h.cookie = cookie;
    const res = await app(new Request(`http://localhost${path}`, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { data = null; }
    return { status: res.status, data, raw, headers: res.headers };
  };
}

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

test('Gedo Store API end-to-end', async (t) => {
  const store = createLocalStore({ dataDir: null });
  const config = loadConfig({ STORE_DRIVER: 'local', ADMIN_EMAIL, ADMIN_PASSWORD });
  const app = await createApp({ store, config });
  const call = client(app);

  const state = {};

  await t.test('health, site info and seeded categories', async () => {
    const health = await call('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.store, 'local');

    const site = await call('GET', '/api/site');
    assert.equal(site.status, 200);
    assert.equal(site.data.siteName, 'Gedo Store');
    assert.equal(site.data.whatsapp, '01115835885');

    const cats = await call('GET', '/api/categories');
    assert.equal(cats.status, 200);
    assert.deepEqual(cats.data.categories.map((c) => c.slug).sort(), ['apps', 'games', 'other-services', 'social-media']);
  });

  await t.test('registration requires admin approval before login', async () => {
    const reg = await call('POST', '/api/auth/register', {
      body: { email: 'Customer1@Example.com', password: 'Customer#2026', fullName: 'عميل أول', phone: '01000000000' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.status, 'pending');
    assert.equal('passwordHash' in reg.data.user, false);

    const dup = await call('POST', '/api/auth/register', {
      body: { email: 'customer1@example.com', password: 'Customer#2026', fullName: 'مكرر' },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'duplicate_email');

    const pendingLogin = await call('POST', '/api/auth/login', {
      body: { email: 'customer1@example.com', password: 'Customer#2026' },
    });
    assert.equal(pendingLogin.status, 403);
    assert.equal(pendingLogin.data.code, 'pending_approval');

    const badPass = await call('POST', '/api/auth/login', {
      body: { email: 'customer1@example.com', password: 'wrong-password' },
    });
    assert.equal(badPass.status, 401);
  });

  await t.test('bootstrap admin can log in and approve customers', async () => {
    const adminLogin = await call('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    state.admin = cookieOf(adminLogin);

    const list = await call('GET', '/api/admin/customers', { cookie: state.admin });
    assert.equal(list.status, 200);
    assert.equal(list.raw.includes('passwordHash'), false);
    const target = list.data.customers.find((c) => c.email === 'customer1@example.com');
    assert.ok(target);
    state.customer1 = target.id;

    const self = list.data.customers.find((c) => c.email === ADMIN_EMAIL);
    const selfChange = await call('PATCH', `/api/admin/customers/${self.id}`, { cookie: state.admin, body: { status: 'disabled' } });
    assert.equal(selfChange.status, 400);

    const approve = await call('PATCH', `/api/admin/customers/${state.customer1}`, { cookie: state.admin, body: { status: 'active' } });
    assert.equal(approve.status, 200);
    assert.equal(approve.data.customer.status, 'active');

    const login = await call('POST', '/api/auth/login', {
      body: { email: 'customer1@example.com', password: 'Customer#2026' },
    });
    assert.equal(login.status, 200);
    state.c1 = cookieOf(login);

    const me = await call('GET', '/api/auth/me', { cookie: state.c1 });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'customer1@example.com');
    assert.equal(me.data.user.balanceCents, 0);
  });

  await t.test('customers cannot reach admin endpoints or alter their own balance', async () => {
    assert.equal((await call('GET', '/api/admin/stats')).status, 401);
    assert.equal((await call('GET', '/api/admin/stats', { cookie: state.c1 })).status, 403);
    assert.equal((await call('GET', '/api/admin/customers', { cookie: state.c1 })).status, 403);
    assert.equal((await call('POST', `/api/admin/customers/${state.customer1}/adjust`, { cookie: state.c1, body: { amount: 1000 } })).status, 403);
    assert.equal((await call('PATCH', `/api/admin/customers/${state.customer1}`, { cookie: state.c1, body: { status: 'active' } })).status, 403);
    assert.equal((await call('POST', '/api/admin/products', { cookie: state.c1, body: { name: 'x' } })).status, 403);
    // No self-service balance endpoints exist.
    assert.equal((await call('PATCH', '/api/me', { cookie: state.c1, body: { balanceCents: 999999 } })).status, 404);
    assert.equal((await call('PATCH', '/api/auth/me', { cookie: state.c1, body: { balanceCents: 999999 } })).status, 404);
    const me = await call('GET', '/api/auth/me', { cookie: state.c1 });
    assert.equal(me.data.user.balanceCents, 0);
  });

  await t.test('cross-origin writes are rejected', async () => {
    const res = await call('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.data.code, 'bad_origin');
  });

  await t.test('admin manages categories and products', async () => {
    const cats = await call('GET', '/api/admin/categories', { cookie: state.admin });
    const games = cats.data.categories.find((c) => c.slug === 'games');
    const social = cats.data.categories.find((c) => c.slug === 'social-media');
    const apps = cats.data.categories.find((c) => c.slug === 'apps');
    state.gamesId = games.id;

    const dupCat = await call('POST', '/api/admin/categories', { cookie: state.admin, body: { name: 'ألعاب', slug: 'games' } });
    assert.equal(dupCat.status, 409);

    const custom = await call('POST', '/api/admin/categories', { cookie: state.admin, body: { name: 'عروض خاصة', slug: 'special-offers', sortOrder: 5 } });
    assert.equal(custom.status, 201);
    state.customCatId = custom.data.category.id;

    const p1 = await call('POST', '/api/admin/products', {
      cookie: state.admin,
      body: { categoryId: games.id, name: 'شدات ببجي', description: 'شحن شدات', pricingMethod: 'per_thousand', unitPrice: '50', minQuantity: 1000, maxQuantity: 500000, requiresAccountLink: true, accountLinkLabel: 'معرف اللاعب (ID)' },
    });
    assert.equal(p1.status, 201);
    assert.equal(p1.data.product.unitPriceCents, 5000);
    state.p1 = p1.data.product;

    const p2 = await call('POST', '/api/admin/products', {
      cookie: state.admin,
      body: { categoryId: social.id, name: 'متابعين انستجرام', pricingMethod: 'per_order', unitPrice: '120', requiresAccountLink: false },
    });
    assert.equal(p2.status, 201);
    assert.equal(p2.data.product.unitPriceCents, 12000);
    state.p2 = p2.data.product;

    const p3 = await call('POST', '/api/admin/products', {
      cookie: state.admin,
      body: { categoryId: apps.id, name: 'اشتراك تطبيق', pricingMethod: 'per_unit', unitPrice: '75', requiresAccountLink: true },
    });
    assert.equal(p3.status, 201);
    state.p3 = p3.data.product;

    const pOff = await call('POST', '/api/admin/products', {
      cookie: state.admin,
      body: { categoryId: apps.id, name: 'منتج معطل', pricingMethod: 'per_unit', unitPrice: '10', isActive: false },
    });
    assert.equal(pOff.status, 201);

    const badPrice = await call('POST', '/api/admin/products', {
      cookie: state.admin,
      body: { categoryId: apps.id, name: 'سعر خاطئ', pricingMethod: 'per_unit', unitPrice: '-3' },
    });
    assert.equal(badPrice.status, 400);

    // Each category lists only its own active products.
    const gamesList = await call('GET', '/api/categories/games');
    assert.deepEqual(gamesList.data.products.map((p) => p.id), [state.p1.id]);
    const socialList = await call('GET', '/api/categories/social-media');
    assert.deepEqual(socialList.data.products.map((p) => p.id), [state.p2.id]);
    const appsList = await call('GET', '/api/categories/apps');
    assert.deepEqual(appsList.data.products.map((p) => p.id), [state.p3.id]);

    // Disable then re-enable p3.
    const disabled = await call('PATCH', `/api/admin/products/${state.p3.id}`, { cookie: state.admin, body: { isActive: false } });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.data.product.isActive, false);
    assert.equal((await call('GET', '/api/products/' + state.p3.id)).status, 404);
    const enabled = await call('PATCH', `/api/admin/products/${state.p3.id}`, { cookie: state.admin, body: { isActive: true, unitPrice: '80' } });
    assert.equal(enabled.data.product.isActive, true);
    assert.equal(enabled.data.product.unitPriceCents, 8000);

    // Disabled category hides its products.
    const offCat = await call('PATCH', `/api/admin/categories/${state.customCatId}`, { cookie: state.admin, body: { isActive: false } });
    assert.equal(offCat.data.category.isActive, false);
    assert.equal((await call('GET', '/api/categories/special-offers')).status, 404);
  });

  await t.test('deposits need a receipt and an admin approval before balance is credited', async () => {
    const noReceipt = await call('POST', '/api/me/deposits', { cookie: state.c1, body: { amount: '3000', method: 'vodafone_cash' } });
    assert.equal(noReceipt.status, 400);
    assert.equal(noReceipt.data.code, 'receipt_required');

    const badType = await call('POST', '/api/me/deposits', {
      cookie: state.c1,
      body: { amount: '3000', method: 'vodafone_cash', receipt: { filename: 'x.exe', contentType: 'application/x-msdownload', dataBase64: TINY_PNG_B64 } },
    });
    assert.equal(badType.status, 400);
    assert.equal(badType.data.code, 'invalid_receipt_type');

    const tooSmall = await call('POST', '/api/me/deposits', {
      cookie: state.c1,
      body: { amount: '1', method: 'vodafone_cash', receipt: { filename: 'r.png', contentType: 'image/png', dataBase64: TINY_PNG_B64 } },
    });
    assert.equal(tooSmall.status, 400);

    const dep = await call('POST', '/api/me/deposits', {
      cookie: state.c1,
      body: { amount: '3000', method: 'vodafone_cash', reference: 'TRX-123', receipt: { filename: 'r.png', contentType: 'image/png', dataBase64: TINY_PNG_B64 } },
    });
    assert.equal(dep.status, 201);
    assert.equal(dep.data.deposit.status, 'pending');
    assert.equal(dep.data.deposit.amountCents, 300000);
    assert.equal('dataBase64' in (dep.data.deposit.receipt || {}), false);
    state.deposit1 = dep.data.deposit;

    // Balance untouched while pending.
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 0);

    // Receipt is private: owner ok, unauthenticated 401, other users 403.
    assert.equal((await call('GET', `/api/deposits/${state.deposit1.id}/receipt`)).status, 401);
    const ownerReceipt = await app(new Request(`http://localhost/api/deposits/${state.deposit1.id}/receipt`, { headers: { cookie: state.c1 } }));
    assert.equal(ownerReceipt.status, 200);
    assert.equal(ownerReceipt.headers.get('content-type'), 'image/png');
    assert.ok((await ownerReceipt.arrayBuffer()).byteLength > 0);

    const reg2 = await call('POST', '/api/auth/register', { body: { email: 'customer2@example.com', password: 'Customer#2026', fullName: 'عميل ثانٍ' } });
    assert.equal(reg2.status, 201);
    state.customer2 = reg2.data.user.id;
    await call('PATCH', `/api/admin/customers/${state.customer2}`, { cookie: state.admin, body: { status: 'active' } });
    const login2 = await call('POST', '/api/auth/login', { body: { email: 'customer2@example.com', password: 'Customer#2026' } });
    state.c2 = cookieOf(login2);
    assert.equal((await call('GET', `/api/deposits/${state.deposit1.id}/receipt`, { cookie: state.c2 })).status, 403);
    assert.equal((await call('GET', '/api/me/orders', { cookie: state.c2 })).data.orders.length, 0);

    // Customer cannot review deposits; admin approval credits the wallet exactly once.
    assert.equal((await call('POST', `/api/admin/deposits/${state.deposit1.id}/review`, { cookie: state.c1, body: { action: 'approve' } })).status, 403);
    const badAction = await call('POST', `/api/admin/deposits/${state.deposit1.id}/review`, { cookie: state.admin, body: { action: 'teleport' } });
    assert.equal(badAction.status, 400);
    const approve = await call('POST', `/api/admin/deposits/${state.deposit1.id}/review`, { cookie: state.admin, body: { action: 'approve', note: 'تم التحقق' } });
    assert.equal(approve.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 300000);

    const again = await call('POST', `/api/admin/deposits/${state.deposit1.id}/review`, { cookie: state.admin, body: { action: 'approve' } });
    assert.equal(again.status, 409);
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 300000);

    // Rejecting a deposit never credits the balance.
    const dep2 = await call('POST', '/api/me/deposits', {
      cookie: state.c2,
      body: { amount: '500', method: 'instapay', receipt: { filename: 'r.png', contentType: 'image/png', dataBase64: TINY_PNG_B64 } },
    });
    assert.equal(dep2.status, 201);
    const reject = await call('POST', `/api/admin/deposits/${dep2.data.deposit.id}/review`, { cookie: state.admin, body: { action: 'reject', note: 'إيصال غير واضح' } });
    assert.equal(reject.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c2 })).data.user.balanceCents, 0);

    const deposits = await call('GET', '/api/me/deposits', { cookie: state.c1 });
    assert.equal(deposits.data.deposits.length, 1);
    assert.equal(deposits.data.deposits[0].status, 'approved');
  });

  await t.test('orders: server-side pricing, balance checks and account link validation', async () => {
    const preview = await call('GET', `/api/products/${state.p1.id}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.data.product.unitPriceCents, 5000);
    assert.equal(preview.data.product.pricingMethod, 'per_thousand');

    // Missing account link for a product that requires one.
    const noLink = await call('POST', '/api/me/orders', { cookie: state.c1, body: { productId: state.p1.id, quantity: 55000 } });
    assert.equal(noLink.status, 400);
    assert.equal(noLink.data.code, 'account_link_required');

    // Quantity rules are enforced server-side.
    const zeroQty = await call('POST', '/api/me/orders', { cookie: state.c1, body: { productId: state.p1.id, quantity: 0, accountLink: '12345' } });
    assert.equal(zeroQty.status, 400);
    const tooMuch = await call('POST', '/api/me/orders', { cookie: state.c1, body: { productId: state.p1.id, quantity: 100000, accountLink: '12345' } });
    assert.equal(tooMuch.status, 402);
    assert.equal(tooMuch.data.code, 'insufficient_balance');

    const perOrderTwo = await call('POST', '/api/me/orders', { cookie: state.c1, body: { productId: state.p2.id, quantity: 2 } });
    assert.equal(perOrderTwo.status, 400);
    assert.equal(perOrderTwo.data.code, 'quantity_must_be_one');

    // Client-supplied price fields are ignored: 55,000 at 50 EGP/1000 = 2,750 EGP.
    const order = await call('POST', '/api/me/orders', {
      cookie: state.c1,
      body: { productId: state.p1.id, quantity: 55000, accountLink: 'player-9911', totalCents: 1, unitPriceCents: 1 },
    });
    assert.equal(order.status, 201);
    assert.equal(order.data.order.totalCents, 275000);
    assert.equal(order.data.order.quantity, 55000);
    assert.equal(order.data.order.unitPriceCents, 5000);
    assert.equal(order.data.order.pricingMethod, 'per_thousand');
    assert.equal(order.data.order.status, 'pending');
    assert.equal(order.data.order.accountLink, 'player-9911');
    assert.equal(order.data.balanceCents, 25000);
    state.order1 = order.data.order;

    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 25000);

    // Another customer cannot read this order.
    assert.equal((await call('GET', `/api/me/orders/${state.order1.id}`, { cookie: state.c2 })).status, 404);
    // Customer cannot change their order status.
    assert.equal((await call('POST', `/api/admin/orders/${state.order1.id}/status`, { cookie: state.c1, body: { status: 'completed' } })).status, 403);

    const myOrders = await call('GET', '/api/me/orders', { cookie: state.c1 });
    assert.equal(myOrders.data.orders.length, 1);
    const myTx = await call('GET', '/api/me/transactions', { cookie: state.c1 });
    assert.deepEqual(myTx.data.transactions.map((t) => t.type).sort(), ['deposit', 'purchase']);
  });

  await t.test('admin tracks orders, cancels with refund, and adjusts balances safely', async () => {
    const processing = await call('POST', `/api/admin/orders/${state.order1.id}/status`, { cookie: state.admin, body: { status: 'processing', note: 'جاري الشحن' } });
    assert.equal(processing.status, 200);
    assert.equal(processing.data.order.status, 'processing');

    const badStatus = await call('POST', `/api/admin/orders/${state.order1.id}/status`, { cookie: state.admin, body: { status: 'flying' } });
    assert.equal(badStatus.status, 400);

    const cancelled = await call('POST', `/api/admin/orders/${state.order1.id}/status`, { cookie: state.admin, body: { status: 'cancelled', note: 'تعذر التنفيذ' } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.order.status, 'cancelled');
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 300000);

    // Cancelling twice must not refund twice.
    await call('POST', `/api/admin/orders/${state.order1.id}/status`, { cookie: state.admin, body: { status: 'cancelled' } });
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c1 })).data.user.balanceCents, 300000);

    // Customer sees the final status + refund transaction.
    const detail = await call('GET', `/api/me/orders/${state.order1.id}`, { cookie: state.c1 });
    assert.equal(detail.data.order.status, 'cancelled');
    assert.ok(detail.data.order.refundedAt);
    const tx = await call('GET', '/api/me/transactions', { cookie: state.c1 });
    assert.ok(tx.data.transactions.some((x) => x.type === 'refund' && x.amountCents === 275000));

    // Admin manual wallet adjustments.
    const adjustDown = await call('POST', `/api/admin/customers/${state.customer2}/adjust`, { cookie: state.admin, body: { amount: '2.5', note: 'اختبار' } });
    assert.equal(adjustDown.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c2 })).data.user.balanceCents, 250);
    const overdraft = await call('POST', `/api/admin/customers/${state.customer2}/adjust`, { cookie: state.admin, body: { amount: '-100' } });
    assert.equal(overdraft.status, 402);
    assert.equal((await call('GET', '/api/auth/me', { cookie: state.c2 })).data.user.balanceCents, 250);
    // Admin views across the store.
    const adminOrders = await call('GET', '/api/admin/orders', { cookie: state.admin });
    assert.equal(adminOrders.data.orders.length, 1);
    assert.equal(adminOrders.data.orders[0].user.email, 'customer1@example.com');
    const adminDeposits = await call('GET', '/api/admin/deposits', { cookie: state.admin });
    assert.equal(adminDeposits.data.deposits.length, 2);
    const adminTx = await call('GET', '/api/admin/transactions', { cookie: state.admin });
    const txTypes = new Set(adminTx.data.transactions.map((x) => x.type));
    for (const expected of ['deposit', 'purchase', 'refund', 'adjustment']) assert.ok(txTypes.has(expected), `missing ${expected} transaction`);
    const stats = await call('GET', '/api/admin/stats', { cookie: state.admin });
    assert.equal(stats.status, 200);
    assert.equal(stats.data.stats.totalOrders, 1);
    assert.equal(stats.data.stats.customers, 2);
    assert.equal(stats.data.stats.pendingDeposits, 0);
  });

  await t.test('logout invalidates the session', async () => {
    const out = await call('POST', '/api/auth/logout', { cookie: state.c1 });
    assert.equal(out.status, 200);
    const me = await call('GET', '/api/auth/me', { cookie: state.c1 });
    assert.equal(me.status, 200);
    assert.equal(me.data.user, null);
    assert.equal((await call('GET', '/api/me/orders', { cookie: state.c1 })).status, 401);
  });
});
