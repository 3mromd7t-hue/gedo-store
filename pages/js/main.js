import { ensureSite, refreshUser, renderHeader, initTheme, state, el, mount, waHref, WHATSAPP_DISPLAY } from './core.js';
import { renderHome, renderCategory, renderProduct, renderLogin, renderRegister, renderNotFound } from './views/public.js';
import { renderAccount } from './views/account.js';
import { renderAdmin } from './views/admin.js';

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  return { parts, query: new URLSearchParams(queryPart || '') };
}

async function router() {
  const { parts, query } = parseRoute();
  window.scrollTo(0, 0);
  try {
    if (!parts.length) await renderHome();
    else if (parts[0] === 'c' && parts[1]) await renderCategory(parts[1]);
    else if (parts[0] === 'p' && parts[1]) await renderProduct(parts[1]);
    else if (parts[0] === 'login') await renderLogin(query.get('next'));
    else if (parts[0] === 'register') await renderRegister(query.get('next'));
    else if (parts[0] === 'account') await renderAccount(parts[1] || 'overview');
    else if (parts[0] === 'admin') await renderAdmin(parts[1] || 'overview', query);
    else await renderNotFound();
  } catch (err) {
    console.error('[gedo] view error', err);
    mount(el('div', { class: 'card center', style: 'max-width:460px; margin:20px auto' },
      el('h2', {}, 'حدث خطأ'),
      el('p', { class: 'muted' }, (err && err.message) || 'تعذر تحميل الصفحة'),
      el('a', { class: 'btn btn-gold', href: '#/' }, 'العودة للرئيسية'),
    ));
  }
  renderHeader();
}

async function boot() {
  initTheme();
  try {
    await ensureSite();
  } catch (err) {
    console.error('[gedo] site config failed', err);
  }
  try {
    await refreshUser();
  } catch {
    state.user = null;
  }
  const footerWa = document.getElementById('footer-wa');
  if (footerWa) {
    footerWa.href = waHref('مرحباً Gedo Store، أحتاج مساعدة');
    const label = footerWa.querySelector('b');
    if (label) label.textContent = WHATSAPP_DISPLAY;
  }
  const yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
  window.addEventListener('hashchange', router);
  await router();
}

boot();
