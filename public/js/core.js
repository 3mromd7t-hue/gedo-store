/** Gedo Store front-end core: API client, formatting, DOM helpers and small UI primitives. */

export const state = { site: null, user: null, categories: null };
export const WHATSAPP_DISPLAY = '01115835885';

export function waHref(text = '') {
  const raw = state.site && state.site.whatsapp ? String(state.site.whatsapp) : WHATSAPP_DISPLAY;
  let digits = raw.replace(/[^\d]/g, '');
  if (digits.startsWith('0')) digits = `20${digits.slice(1)}`;
  const query = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${digits}${query}`;
}

export async function api(path, { method = 'GET', body } = {}) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    const err = new Error('تعذر الاتصال بالسيرفر، تحقق من اتصالك بالإنترنت');
    err.code = 'network';
    throw err;
  }
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error) || 'حدث خطأ غير متوقع');
    err.status = res.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

export async function ensureSite() {
  if (!state.site) state.site = await api('/api/site');
  return state.site;
}

export async function refreshUser() {
  try {
    const { user } = await api('/api/auth/me');
    state.user = user || null;
  } catch {
    state.user = null;
  }
  renderHeader();
  return state.user;
}

export function renderHeader() {
  const actions = document.getElementById('header-actions');
  if (!actions) return;
  const items = [];
  items.push(themeToggleButton());
  items.push(el('a', { class: 'header-link hide-mobile', href: '#/' }, 'الرئيسية'));
  if (state.user) {
    items.push(el('a', { class: 'header-link', href: '#/account' }, 'حسابي'));
    if (state.user.role === 'admin') items.push(el('a', { class: 'header-link', href: '#/admin' }, 'الإدارة'));
  } else {
    items.push(el('a', { class: 'header-link', href: '#/login' }, 'دخول'));
    items.push(el('a', { class: 'header-link hide-mobile', href: '#/register' }, 'تسجيل جديد'));
  }
  items.push(el('a', { class: 'header-link wa', href: waHref(), target: '_blank', rel: 'noopener' }, 'واتساب'));
  actions.replaceChildren(...items);
}

export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

// ---------- DOM helpers ----------
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'value' && (tag === 'input' || tag === 'select' || tag === 'textarea')) node.value = value;
    else if (key === 'checked' && tag === 'input') node.checked = Boolean(value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

let fieldSeq = 0;
export function nextId(prefix = 'f') {
  fieldSeq += 1;
  return `${prefix}-${fieldSeq}`;
}

export function inputEl(id, attrs = {}) {
  return el('input', { id, class: 'input', ...attrs });
}

export function textareaEl(id, attrs = {}) {
  const area = el('textarea', { id, class: 'input', ...attrs });
  if (attrs.value !== undefined) area.value = attrs.value;
  return area;
}

export function selectEl(id, options, value, attrs = {}) {
  const select = el('select', { id, class: 'input', ...attrs }, options.map(([v, label]) => el('option', { value: v }, label)));
  select.value = value ?? '';
  return select;
}

export function field(labelText, control, hint) {
  const wrap = el('div', { class: 'field' });
  if (control && control.id) wrap.append(el('label', { for: control.id }, labelText));
  else wrap.append(el('label', {}, labelText));
  if (control) wrap.append(control);
  if (hint) wrap.append(el('span', { class: 'hint' }, hint));
  return wrap;
}

export function checkboxField(labelText, checked, id = nextId('cb')) {
  const input = el('input', { id, type: 'checkbox' });
  input.checked = Boolean(checked);
  const node = el('label', { class: 'checkbox-row', for: id }, input, el('span', {}, labelText));
  return { node, input };
}

export function setLoading() {
  const app = document.getElementById('app');
  if (app) {
    app.replaceChildren(el('div', { class: 'loading-screen' },
      el('img', { src: '/assets/logo.svg', alt: '', width: 72, height: 72, class: 'loading-logo' }),
      el('p', {}, 'جارٍ التحميل…'),
    ));
  }
}

export function mount(node) {
  const app = document.getElementById('app');
  if (app) app.replaceChildren(node);
  window.scrollTo(0, 0);
}

export function toast(message, kind = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const item = el('div', { class: `toast ${kind}` }, message);
  root.append(item);
  setTimeout(() => item.remove(), 3800);
}

export function openModal(titleOrOptions, contentNode) {
  // Object form: openModal({ title, content: (close) => node }) returns { open, close }
  // so callers can build a dialog lazily on click.
  if (titleOrOptions && typeof titleOrOptions === 'object') {
    const opts = titleOrOptions;
    return {
      open() {
        const body = el('div', {});
        const close = openModal(opts.title, body);
        const built = typeof opts.content === 'function' ? opts.content(close) : opts.content;
        if (built) body.replaceChildren(built);
      },
      close() {
        const root = document.getElementById('modal-root');
        if (root) root.replaceChildren();
      },
    };
  }
  const title = titleOrOptions;
  const root = document.getElementById('modal-root');
  if (!root) return () => {};
  const close = () => root.replaceChildren();
  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    el('div', { class: 'modal-head' },
      el('h3', {}, title),
      el('button', { class: 'modal-close', type: 'button', 'aria-label': 'إغلاق', onclick: close }, '✕'),
    ),
    contentNode,
  );
  const backdrop = el('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); } }, modal);
  root.replaceChildren(backdrop);
  return close;
}

// ---------- formatting ----------
export function fmtNumber(n) {
  return new Intl.NumberFormat('en-US').format(Number(n) || 0);
}

export function money(cents) {
  const label = (state.site && state.site.currencyLabel) || 'ج.م';
  const value = Number(cents || 0) / 100;
  const text = value.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${text} ${label}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
}

export const ORDER_STATUS = {
  pending: { label: 'جديد', cls: 'badge-gold' },
  processing: { label: 'قيد التنفيذ', cls: 'badge-amber' },
  completed: { label: 'مكتمل', cls: 'badge-green' },
  cancelled: { label: 'ملغي', cls: 'badge-red' },
};

export const DEPOSIT_STATUS = {
  pending: { label: 'بانتظار المراجعة', cls: 'badge-amber' },
  approved: { label: 'تمت الموافقة', cls: 'badge-green' },
  rejected: { label: 'مرفوض', cls: 'badge-red' },
};

export const USER_STATUS = {
  pending: { label: 'بانتظار الموافقة', cls: 'badge-amber' },
  active: { label: 'مفعل', cls: 'badge-green' },
  disabled: { label: 'موقوف', cls: 'badge-gray' },
  rejected: { label: 'مرفوض', cls: 'badge-red' },
};

export const TX_TYPES = {
  deposit: 'إيداع رصيد',
  purchase: 'شراء طلب',
  refund: 'استرداد طلب',
  adjustment: 'تعديل إداري',
};

export function depositMethodLabel(value) {
  const found = state.site && state.site.depositMethods ? state.site.depositMethods.find((m) => m.value === value) : null;
  return found ? found.label : value;
}

// ---------- pricing preview (mirrors server/pricing.js; server is authoritative) ----------
export function pricingUnitLabel(method) {
  if (method === 'per_thousand') return 'لكل 1000 وحدة';
  if (method === 'per_order') return 'سعر ثابت للطلب';
  return 'لكل وحدة';
}

export function pricingLabel(method) {
  const found = state.site && state.site.pricingMethods ? state.site.pricingMethods.find((m) => m.value === method) : null;
  return found ? found.label : pricingUnitLabel(method);
}

export function priceTag(product) {
  return { main: money(product.unitPriceCents), unit: pricingUnitLabel(product.pricingMethod) };
}

export function estimateTotal(product, quantity) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1) return null;
  const unit = Number(product.unitPriceCents);
  if (product.pricingMethod === 'per_order') return qty === 1 ? unit : null;
  if (product.pricingMethod === 'per_thousand') return Math.round((unit * qty) / 1000);
  return unit * qty;
}

export function validQuantity(product, qty) {
  if (!Number.isInteger(qty) || qty < 1) return 'أدخل كمية صحيحة أكبر من صفر';
  const max = product.maxQuantity || 10000000;
  const min = product.minQuantity || 1;
  if (qty > max) return `أقصى كمية لهذا المنتج هي ${fmtNumber(max)}`;
  if (qty < min) return `أقل كمية لهذا المنتج هي ${fmtNumber(min)}`;
  if (product.pricingMethod === 'per_order' && qty !== 1) return 'هذا المنتج يُطلب بكمية 1 فقط (سعر ثابت للطلب)';
  const total = estimateTotal(product, qty);
  if (total === null || total <= 0) return 'إجمالي الطلب غير صالح لهذه الكمية';
  return null;
}

// ---------- light / dark theme ----------
const THEME_KEY = 'gedo-theme';
const THEME_COLORS = { dark: '#070708', light: '#fbf7ee' };
const SUN_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg>';
const MOON_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.3 8.3 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/></svg>';

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function syncThemeToggle(btn) {
  const isLight = currentTheme() === 'light';
  btn.innerHTML = isLight ? MOON_ICON : SUN_ICON;
  btn.setAttribute('aria-label', isLight ? 'التبديل إلى الوضع الداكن' : 'التبديل إلى الوضع الفاتح');
  btn.title = isLight ? 'الوضع الداكن' : 'الوضع الفاتح';
  btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
}

export function applyTheme(theme) {
  const isLight = theme === 'light';
  if (isLight) document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  const meta = document.getElementById('theme-color');
  if (meta) meta.setAttribute('content', isLight ? THEME_COLORS.light : THEME_COLORS.dark);
  try { localStorage.setItem(THEME_KEY, isLight ? 'light' : 'dark'); } catch { /* storage disabled */ }
  document.querySelectorAll('.theme-toggle').forEach(syncThemeToggle);
}

export function initTheme() {
  const isLight = currentTheme() === 'light';
  const meta = document.getElementById('theme-color');
  if (meta) meta.setAttribute('content', isLight ? THEME_COLORS.light : THEME_COLORS.dark);
  document.querySelectorAll('.theme-toggle').forEach(syncThemeToggle);
}

export function themeToggleButton() {
  const btn = el('button', {
    class: 'theme-toggle',
    type: 'button',
    onclick: () => {
      const next = currentTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      toast(next === 'light' ? 'تم تفعيل الوضع الفاتح' : 'تم تفعيل الوضع الداكن', 'success');
    },
  });
  syncThemeToggle(btn);
  return btn;
}

// ---------- shared view fragments ----------
const CATEGORY_VISUALS = {
  apps: { image: '/assets/categories/apps.svg', emoji: '📱' },
  games: { image: '/assets/categories/games.svg', emoji: '🎮' },
  social: { image: '/assets/categories/social.svg', emoji: '👥' },
  other: { image: '/assets/categories/other.svg', emoji: '✨' },
  generic: { image: '/assets/categories/shop.svg', emoji: '🛍️' },
};

export function categoryVisual(cat) {
  const key = `${(cat && cat.slug) || ''} ${(cat && cat.name) || ''} ${(cat && cat.icon) || ''}`.toLowerCase();
  if (key.includes('game') || key.includes('لعبة') || key.includes('ألعاب') || key.includes('العاب')) return CATEGORY_VISUALS.games;
  if (key.includes('follow') || key.includes('social') || key.includes('متابع') || key.includes('سوشيال')) return CATEGORY_VISUALS.social;
  if (key.includes('app') || key.includes('تطبيق')) return CATEGORY_VISUALS.apps;
  if (key.includes('other') || key.includes('خدمات') || key.includes('أخرى') || key.includes('اخرى')) return CATEGORY_VISUALS.other;
  return CATEGORY_VISUALS.generic;
}

export function categoryIcon(cat) {
  const key = `${cat.slug || ''} ${cat.name || ''}`.toLowerCase();
  if (key.includes('game') || key.includes('لعبة') || key.includes('ألعاب') || key.includes('العاب')) return '🎮';
  if (key.includes('follow') || key.includes('social') || key.includes('متابع')) return '👥';
  if (key.includes('app') || key.includes('تطبيق')) return '📱';
  if (key.includes('other') || key.includes('خدمات') || key.includes('أخرى')) return '✨';
  return '🛍️';
}

export function productMedia(product, wrapperClass = 'product-media') {
  const wrap = el('div', { class: wrapperClass });
  const fallback = () => {
    wrap.replaceChildren(el('img', { class: 'media-fallback', src: '/assets/logo.svg', alt: '' }));
  };
  if (product.imageUrl) {
    wrap.append(el('img', { src: product.imageUrl, alt: product.name, loading: 'lazy', onerror: fallback }));
  } else {
    fallback();
  }
  return wrap;
}

export function loginRequired(message, nextHash) {
  const next = nextHash || (location.hash && location.hash !== '#' && location.hash !== '#/' ? location.hash : '#/account');
  return el('div', { class: 'card center', style: 'max-width:460px; margin:20px auto' },
    el('img', { src: '/assets/logo.svg', alt: '', width: 68, height: 68, style: 'margin:0 auto 8px' }),
    el('h2', { style: 'font-size:1.2rem' }, 'تسجيل الدخول مطلوب'),
    el('p', { class: 'muted small' }, message || 'سجل الدخول للمتابعة.'),
    el('div', { class: 'row wrap', style: 'justify-content:center; margin-top:10px' },
      el('a', { class: 'btn btn-gold', href: `#/login?next=${encodeURIComponent(next)}` }, 'تسجيل الدخول'),
      el('a', { class: 'btn btn-outline', href: `#/register?next=${encodeURIComponent(next)}` }, 'حساب جديد'),
    ),
  );
}

export function errorBox(err, retryHash) {
  return el('div', { class: 'alert danger' },
    el('p', { style: 'margin:0 0 8px' }, (err && err.message) || 'حدث خطأ'),
    retryHash ? el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => navigate(retryHash) }, 'إعادة المحاولة') : null,
  );
}
