/** Public storefront views: home, category, product, login, register. */

import {
  api,
  state,
  el,
  mount,
  setLoading,
  ensureSite,
  refreshUser,
  navigate,
  toast,
  inputEl,
  selectEl,
  field,
  nextId,
  money,
  fmtNumber,
  fmtDate,
  ORDER_STATUS,
  DEPOSIT_STATUS,
  pricingLabel,
  pricingUnitLabel,
  priceTag,
  estimateTotal,
  validQuantity,
  categoryIcon,
  productMedia,
  waHref,
  WHATSAPP_DISPLAY,
  errorBox,
} from '../core.js';

// ---------------------------------------------------------------- Home
export async function renderHome() {
  setLoading();
  const site = await ensureSite();
  const { categories } = await api('/api/categories');
  state.categories = categories;

  const hero = el('section', { class: 'hero' },
    el('img', { class: 'hero-logo', src: '/assets/logo.svg', alt: 'شعار Gedo Store — التاج الملكي', width: 108, height: 108 }),
    el('h1', { class: 'hero-title' }, site.siteName || 'Gedo Store', el('span', { class: 'hero-title-ar' }, 'متجر الخدمات الرقمية')),
    el('p', { class: 'hero-sub' }, 'تطبيقات، ألعاب، متابعين السوشيال ميديا، وخدمات أخرى — بأسعار واضحة وإتمام سريع من محفظتك.'),
    el('div', { class: 'hero-actions' },
      el('a', { class: 'btn btn-gold', href: waHref('مرحباً Gedo Store، أحتاج مساعدة') , target: '_blank', rel: 'noopener' },
        el('span', { class: 'wa-dot' }), 'خدمة العملاء واتساب: ', el('b', { dir: 'ltr' }, WHATSAPP_DISPLAY)),
      el('a', { class: 'btn btn-outline', href: '#/account' }, 'حسابي والمحفظة'),
    ),
    el('div', { class: 'trust-row' },
      el('span', { class: 'trust-chip' }, '⚡ تنفيذ بعد المراجعة'),
      el('span', { class: 'trust-chip' }, '🔒 دفع من رصيد المحفظة'),
      el('span', { class: 'trust-chip' }, '📲 متابعة الطلبات'),
    ),
  );

  const catsSection = el('section', { class: 'section', id: 'categories' },
    el('div', { class: 'section-head' },
      el('h2', {}, 'الأقسام'),
      el('span', { class: 'muted small' }, `${fmtNumber(categories.length)} أقسام`),
    ),
  );
  if (!categories.length) {
    catsSection.append(el('div', { class: 'empty-state' }, 'لا توجد أقسام متاحة حالياً.'));
  } else {
    catsSection.append(el('div', { class: 'grid grid-2' }, categories.map((cat) => el('a', { class: 'cat-card', href: `#/c/${encodeURIComponent(cat.slug)}` },
      el('div', { class: 'cat-icon' }, categoryIcon(cat)),
      el('div', { class: 'cat-body' },
        el('div', { class: 'cat-name' }, cat.name),
        el('div', { class: 'cat-desc' }, cat.description || 'تصفح المنتجات المتاحة في هذا القسم'),
        el('div', { class: 'cat-meta' }, `${fmtNumber(cat.productCount || 0)} منتج متاح`),
      ),
      el('span', { class: 'cat-arrow' }, '←'),
    ))));
  }

  const steps = el('section', { class: 'section' },
    el('h2', {}, 'كيف تعمل Gedo Store؟'),
    el('div', { class: 'grid grid-4 steps' },
      stepCard('1', 'أنشئ حسابك', 'سجل بالبريد الإلكتروني وانتظر موافقة الإدارة لتفعيل الحساب.'),
      stepCard('2', 'اشحن محفظتك', 'حوّل المبلغ يدوياً وارفع صورة الإيصال ليُضاف الرصيد بعد الموافقة.'),
      stepCard('3', 'اطلب الخدمة', 'اختر المنتج، أدخل الكمية المطلوبة ورابط حسابك، وسيُخصم السعر تلقائياً.'),
      stepCard('4', 'تابع طلبك', 'تابع حالة الطلب وسجل المعاملات من صفحة حسابك.'),
    ),
  );

  const support = el('section', { class: 'card support-card' },
    el('div', { class: 'row between wrap' },
      el('div', {},
        el('h3', { style: 'margin:0 0 4px' }, 'تحتاج مساعدة أو لديك استفسار؟'),
        el('p', { class: 'muted small', style: 'margin:0' }, 'فريق خدمة العملاء متاح على واتساب للرد على أسئلتك ومساعدتك في الإيداع والطلبات.'),
      ),
      el('a', { class: 'btn btn-gold', href: waHref('مرحباً، أحتاج مساعدة في Gedo Store'), target: '_blank', rel: 'noopener' }, `واتساب: ${WHATSAPP_DISPLAY}`),
    ),
  );

  mount(el('div', { class: 'page' }, hero, catsSection, steps, support));
}

function stepCard(n, title, desc) {
  return el('div', { class: 'step-card' },
    el('div', { class: 'step-num' }, n),
    el('div', { class: 'step-title' }, title),
    el('div', { class: 'small muted' }, desc),
  );
}

// ---------------------------------------------------------------- Category
export async function renderCategory(slug) {
  setLoading();
  await ensureSite();
  let data;
  try {
    data = await api(`/api/categories/${encodeURIComponent(slug)}`);
  } catch (err) {
    if (err.status === 404) return renderNotFound('القسم المطلوب غير موجود أو غير متاح حالياً.');
    throw err;
  }
  const { category, products } = data;

  const head = el('div', { class: 'page-head' },
    el('a', { class: 'back-link', href: '#/' }, '→ الرئيسية'),
    el('div', { class: 'row gap-lg' },
      el('div', { class: 'cat-icon big' }, categoryIcon(category)),
      el('div', {},
        el('h1', { style: 'margin:0' }, category.name),
        el('p', { class: 'muted small', style: 'margin:4px 0 0' }, category.description || 'اختر المنتج وحدد الكمية المطلوبة.'),
      ),
    ),
  );

  let grid;
  if (!products.length) {
    grid = el('div', { class: 'empty-state' }, 'لا توجد منتجات متاحة في هذا القسم حالياً.');
  } else {
    grid = el('div', { class: 'grid grid-2 product-grid' }, products.map(productCard));
  }

  mount(el('div', { class: 'page' }, head, grid));
}

function productCard(product) {
  const tag = priceTag(product);
  return el('a', { class: 'product-card', href: `#/p/${encodeURIComponent(product.id)}` },
    productMedia(product),
    el('div', { class: 'product-body' },
      el('div', { class: 'product-name' }, product.name),
      el('div', { class: 'price-line' }, el('span', { class: 'price-main' }, tag.main), el('span', { class: 'price-unit' }, tag.unit)),
      el('div', { class: 'small muted clamp-2' }, product.description || ' '),
      el('div', { class: 'product-foot' },
        el('span', { class: 'badge badge-gold' }, pricingLabel(product.pricingMethod)),
        el('span', { class: 'order-cta' }, 'اطلب الآن ←'),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Product
export async function renderProduct(id) {
  setLoading();
  const site = await ensureSite();
  const user = await refreshUser();
  let product;
  try {
    const res = await api(`/api/products/${encodeURIComponent(id)}`);
    product = res.product;
    product.categoryName = res.category ? res.category.name : '';
    product.categorySlug = res.category ? res.category.slug : '';
  } catch (err) {
    if (err.status === 404) return renderNotFound('المنتج المطلوب غير موجود أو غير متاح حالياً.');
    throw err;
  }

  const tag = priceTag(product);
  const isPerOrder = product.pricingMethod === 'per_order';
  const minQ = product.minQuantity || 1;
  const maxQ = product.maxQuantity || 10000000;

  const qtyInput = inputEl(nextId('qty'), {
    type: 'number',
    dir: 'ltr',
    min: minQ,
    max: maxQ,
    step: 1,
    inputmode: 'numeric',
    value: isPerOrder ? 1 : '',
    placeholder: isPerOrder ? '1' : 'مثال: 10000',
    disabled: isPerOrder,
  });
  qtyInput.style.textAlign = 'center';
  qtyInput.style.fontWeight = '800';
  qtyInput.style.fontSize = '1.15rem';
  qtyInput.style.letterSpacing = '0.02em';

  const linkLabel = product.accountLinkLabel || 'رابط الحساب / اسم المستخدم';
  const linkInput = inputEl(nextId('acct'), {
    type: 'text',
    placeholder: product.requiresAccountLink ? 'https://... أو اسم المستخدم / رقم الحساب' : 'لا يتطلب هذا المنتج رابط حساب',
    maxlength: 300,
    disabled: !product.requiresAccountLink,
  });
  if (!product.requiresAccountLink) linkInput.value = '';

  const totalValue = el('span', { class: 'total-value' }, '—');
  const qtyNote = el('div', { class: 'hint', id: nextId('qty-note') });
  const balanceInfo = el('div', { class: 'balance-hint' });
  const errBox = el('div', { class: 'form-error', style: 'display:none' });

  const chipWrap = el('div', { class: 'chip-row' });
  if (!isPerOrder) {
    const candidates = [...new Set([minQ, 10, 100, 1000, 5000, 10000, 55000, 100000])]
      .filter((n) => Number.isInteger(n) && n >= minQ && n <= maxQ)
      .sort((a, b) => a - b)
      .slice(0, 7);
    if (!candidates.includes(10000) && 10000 >= minQ && 10000 <= maxQ) candidates.push(10000);
    for (const n of candidates.sort((a, b) => a - b)) {
      chipWrap.append(el('button', { class: 'qty-chip', type: 'button', onclick: () => { qtyInput.value = String(n); recompute(); } }, fmtNumber(n)));
    }
    if (!candidates.length) chipWrap.style.display = 'none';
  } else {
    chipWrap.style.display = 'none';
  }

  const buyBtn = el('button', { class: 'btn btn-gold btn-block btn-lg', type: 'submit' }, 'شراء الآن من المحفظة');
  const walletLink = el('a', { class: 'small', href: '#/account/deposits', style: 'color:var(--gold-bright); font-weight:700; text-align:center; display:block' }, 'إيداع رصيد في المحفظة ←');

  function readQty() {
    const raw = String(qtyInput.value || '').trim();
    const n = Number(raw);
    return Number.isInteger(n) ? n : NaN;
  }

  function recompute() {
    const qty = readQty();
    const issue = validQuantity(product, qty);
    const total = issue ? null : estimateTotal(product, qty);
    totalValue.textContent = total ? money(total) : '—';
    qtyNote.textContent = issue || '';
    qtyNote.style.color = issue ? '#ffb4b5' : '';
    if (user) {
      if (total) {
        const after = user.balanceCents - total;
        if (after >= 0) {
          balanceInfo.replaceChildren('رصيدك الحالي: ', el('b', {}, money(user.balanceCents)), ' — المتبقي بعد الطلب: ', el('b', {}, money(after)));
          balanceInfo.style.color = '';
          balanceInfo.style.background = 'rgba(47, 191, 107, 0.08)';
          balanceInfo.style.borderColor = 'rgba(47, 191, 107, 0.35)';
        } else {
          balanceInfo.replaceChildren('رصيدك الحالي ', el('b', {}, money(user.balanceCents)), ' لا يكفي لهذا الطلب. تحتاج إيداع ', el('b', {}, money(-after)), ' على الأقل.');
          balanceInfo.style.color = '#f6d59b';
          balanceInfo.style.background = 'rgba(231, 169, 59, 0.1)';
          balanceInfo.style.borderColor = 'rgba(231, 169, 59, 0.4)';
        }
      } else {
        balanceInfo.replaceChildren('رصيدك الحالي: ', el('b', {}, money(user.balanceCents)));
        balanceInfo.style.color = '';
        balanceInfo.style.background = '';
        balanceInfo.style.borderColor = '';
      }
    }
    buyBtn.disabled = Boolean(issue);
  }

  qtyInput.addEventListener('input', recompute);
  linkInput.addEventListener('input', recompute);

  let actionArea;
  if (user) {
    const form = el('form', { class: 'form-grid', novalidate: true },
      field(isPerOrder ? 'الكمية (سعر ثابت للطلب)' : 'الكمية المطلوبة', qtyInput, isPerOrder ? null : `أقل كمية: ${fmtNumber(minQ)} • أقصى كمية: ${fmtNumber(maxQ)}`),
      chipWrap,
      qtyNote,
      field(linkLabel, linkInput, product.requiresAccountLink ? 'اكتب رابط الحساب أو اسم المستخدم بدقة ليتم تنفيذ طلبك.' : null),
      el('div', { class: 'total-box' },
        el('div', {},
          el('div', { class: 'total-label' }, 'الإجمالي المطلوب'),
          el('div', { class: 'small muted' }, 'يُحسب تلقائياً قبل الطلب. السعر النهائي يُعتمد من السيرفر.'),
        ),
        totalValue,
      ),
      balanceInfo,
      errBox,
      buyBtn,
      walletLink,
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.style.display = 'none';
      const qty = readQty();
      const issue = validQuantity(product, qty);
      if (issue) {
        qtyNote.textContent = issue;
        qtyNote.style.color = '#ffb4b5';
        return;
      }
      const accountLink = linkInput.value.trim();
      if (product.requiresAccountLink && accountLink.length < 2) {
        errBox.textContent = `${linkLabel} مطلوب لإتمام الطلب`;
        errBox.style.display = 'block';
        linkInput.focus();
        return;
      }
      buyBtn.disabled = true;
      buyBtn.textContent = 'جارٍ تنفيذ الطلب…';
      try {
        const res = await api('/api/me/orders', {
          method: 'POST',
          body: { productId: product.id, quantity: qty, accountLink: product.requiresAccountLink ? accountLink : '' },
        });
        await refreshUser();
        toast(`تم إنشاء الطلب بنجاح — الإجمالي ${money(res.order.totalCents)}`, 'success');
        navigate('#/account/orders');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.style.display = 'block';
        await refreshUser();
        recompute();
        buyBtn.disabled = false;
        buyBtn.textContent = 'شراء الآن من المحفظة';
      }
    });
    actionArea = form;
  } else {
    actionArea = el('div', { class: 'stack' },
      el('div', { class: 'alert' }, 'سجل الدخول أو أنشئ حساباً جديداً لإتمام الطلب من رصيد محفظتك.'),
      el('a', { class: 'btn btn-gold btn-block', href: `#/login?next=${encodeURIComponent(`#/p/${product.id}`)}` }, 'تسجيل الدخول للشراء'),
      el('a', { class: 'btn btn-outline btn-block', href: `#/register?next=${encodeURIComponent(`#/p/${product.id}`)}` }, 'إنشاء حساب جديد'),
    );
  }

  const view = el('div', { class: 'page' },
    el('div', { class: 'page-head' },
      el('a', { class: 'back-link', href: `#/c/${encodeURIComponent(product.categorySlug || '')}` }, `→ ${product.categoryName || 'القسم'}`),
    ),
    el('div', { class: 'product-detail' },
      el('div', { class: 'card product-detail-media' }, productMedia(product, 'product-hero-media')),
      el('div', { class: 'card product-info' },
        el('div', { class: 'title-row' },
          el('h1', { style: 'margin:0; font-size:1.25rem' }, product.name),
          el('span', { class: 'badge badge-gold' }, product.categoryName || ''),
        ),
        product.description ? el('p', { class: 'muted', style: 'margin:8px 0 0; white-space:pre-line; line-height:1.8' }, product.description) : null,
        el('div', { class: 'price-box' },
          el('div', {},
            el('div', { class: 'price-main big' }, tag.main),
            el('div', { class: 'price-unit' }, pricingUnitLabel(product.pricingMethod)),
          ),
          el('div', { class: 'price-method' }, pricingLabel(product.pricingMethod)),
        ),
        el('div', { class: 'notice' },
          el('strong', {}, 'طريقة الحساب: '),
          product.pricingMethod === 'per_thousand'
            ? 'السعر لكل 1000 وحدة، والإجمالي = (السعر × الكمية ÷ 1000). يجوز اختيار أي كمية صحيحة مثل 10,000 أو 55,000 أو 100,000.'
            : product.pricingMethod === 'per_order'
              ? 'سعر ثابت للطلب الواحد بغض النظر عن الكمية.'
              : 'الإجمالي = السعر لكل وحدة × الكمية المطلوبة.',
        ),
        actionArea,
      ),
    ),
  );
  mount(view);
  recompute();
}

// ---------------------------------------------------------------- NotFound
export function renderNotFound(message) {
  mount(el('div', { class: 'card center', style: 'max-width:460px; margin:24px auto' },
    el('img', { src: '/assets/logo.svg', alt: '', width: 68, height: 68, style: 'margin:0 auto 8px' }),
    el('h2', {}, 'الصفحة غير موجودة'),
    el('p', { class: 'muted small' }, message || 'الرابط الذي تحاول الوصول إليه غير متاح.'),
    el('a', { class: 'btn btn-gold', href: '#/' }, 'العودة للرئيسية'),
  ));
}

// ---------------------------------------------------------------- Auth
function safeNext(next) {
  return typeof next === 'string' && next.startsWith('#/') ? next : null;
}

export async function renderLogin(next) {
  setLoading();
  await ensureSite();
  const user = await refreshUser();
  if (user) {
    toast('أنت مسجل الدخول بالفعل', 'info');
    navigate(safeNext(next) || (user.role === 'admin' ? '#/admin' : '#/account'));
    return;
  }

  const emailInput = inputEl(nextId('login-email'), { type: 'email', dir: 'ltr', autocomplete: 'email', placeholder: 'name@example.com', required: true });
  const passInput = inputEl(nextId('login-pass'), { type: 'password', dir: 'ltr', autocomplete: 'current-password', placeholder: '••••••••', required: true });
  const errBox = el('div', { class: 'form-error', style: 'display:none' });
  const btn = el('button', { class: 'btn btn-gold btn-block', type: 'submit' }, 'تسجيل الدخول');

  const form = el('form', { class: 'form-grid', novalidate: true },
    field('البريد الإلكتروني', emailInput),
    field('كلمة المرور', passInput),
    errBox,
    btn,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'جارٍ الدخول…';
    try {
      const res = await api('/api/auth/login', { method: 'POST', body: { email: emailInput.value.trim(), password: passInput.value } });
      await refreshUser();
      toast('تم تسجيل الدخول بنجاح', 'success');
      navigate(safeNext(next) || (res.user.role === 'admin' ? '#/admin' : '#/account'));
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
      btn.disabled = false;
      btn.textContent = 'تسجيل الدخول';
    }
  });

  mount(el('div', { class: 'page auth-page' },
    el('div', { class: 'card', style: 'max-width:460px; margin:0 auto; width:100%' },
      el('div', { class: 'center', style: 'margin-bottom:14px' },
        el('img', { src: '/assets/logo.svg', alt: '', width: 74, height: 74, style: 'margin:0 auto 6px' }),
        el('h1', { style: 'font-size:1.25rem; margin:0' }, 'تسجيل الدخول'),
        el('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'ادخل إلى حسابك في Gedo Store لمتابعة طلباتك وإدارة محفظتك.'),
      ),
      form,
      el('div', { class: 'center', style: 'margin-top:14px' },
        el('span', { class: 'muted small' }, 'ليس لديك حساب؟ '),
        el('a', { href: `#/register${next ? `?next=${encodeURIComponent(next)}` : ''}`, style: 'color:var(--gold-bright); font-weight:700' }, 'إنشاء حساب جديد'),
      ),
      el('p', { class: 'muted small center', style: 'margin:10px 0 0' }, 'الحسابات الجديدة تحتاج موافقة الإدارة قبل التفعيل.'),
    ),
  ));
}

export async function renderRegister(next) {
  setLoading();
  await ensureSite();
  const user = await refreshUser();
  if (user) {
    navigate(safeNext(next) || '#/account');
    return;
  }

  const nameInput = inputEl(nextId('reg-name'), { placeholder: 'مثال: أحمد محمد', maxlength: 80, autocomplete: 'name', required: true });
  const emailInput = inputEl(nextId('reg-email'), { type: 'email', dir: 'ltr', autocomplete: 'email', placeholder: 'name@example.com', required: true });
  const phoneInput = inputEl(nextId('reg-phone'), { type: 'tel', dir: 'ltr', autocomplete: 'tel', placeholder: '01xxxxxxxxx (اختياري)', maxlength: 20 });
  const passInput = inputEl(nextId('reg-pass'), { type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: '6 أحرف على الأقل', required: true });
  const confirmInput = inputEl(nextId('reg-confirm'), { type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: 'أعد كتابة كلمة المرور', required: true });
  const errBox = el('div', { class: 'form-error', style: 'display:none' });
  const btn = el('button', { class: 'btn btn-gold btn-block', type: 'submit' }, 'إنشاء الحساب');

  const form = el('form', { class: 'form-grid', novalidate: true },
    field('الاسم بالكامل *', nameInput),
    field('البريد الإلكتروني *', emailInput),
    field('رقم الهاتف (واتساب)', phoneInput, 'يساعد الإدارة على التواصل معك بخصوص الإيداعات والطلبات.'),
    field('كلمة المرور *', passInput, '6 أحرف على الأقل'),
    field('تأكيد كلمة المرور *', confirmInput),
    errBox,
    btn,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.style.display = 'none';
    const fail = (msg) => { errBox.textContent = msg; errBox.style.display = 'block'; };
    if (nameInput.value.trim().length < 2) return fail('يرجى إدخال الاسم بالكامل');
    if (!/^\S+@\S+\.\S+$/.test(emailInput.value.trim())) return fail('البريد الإلكتروني غير صالح');
    if (passInput.value.length < 6) return fail('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
    if (passInput.value !== confirmInput.value) return fail('كلمتا المرور غير متطابقتين');
    btn.disabled = true;
    btn.textContent = 'جارٍ إنشاء الحساب…';
    try {
      const res = await api('/api/auth/register', {
        method: 'POST',
        body: { fullName: nameInput.value.trim(), email: emailInput.value.trim(), phone: phoneInput.value.trim(), password: passInput.value },
      });
      const target = safeNext(next);
      mount(el('div', { class: 'page auth-page' },
        el('div', { class: 'card center', style: 'max-width:480px; margin:0 auto' },
          el('div', { style: 'font-size:2.6rem; line-height:1' }, '⏳'),
          el('h1', { style: 'font-size:1.3rem; margin:8px 0' }, 'تم إنشاء الحساب بنجاح'),
          el('p', { class: 'muted', style: 'margin:0 0 12px; line-height:1.8' }, 'حسابك الآن بانتظار موافقة الإدارة. سيتمكن المسؤول من تفعيل حسابك قريباً، وبعدها يمكنك تسجيل الدخول وشحن المحفظة والشراء.'),
          el('a', { class: 'btn btn-gold', href: '#/login' }, 'الذهاب لتسجيل الدخول'),
          target ? el('a', { class: 'btn btn-outline btn-block', style: 'margin-top:8px', href: `#/login?next=${encodeURIComponent(target)}` }, 'تسجيل الدخول والمتابعة') : null,
        ),
      ));
    } catch (err) {
      fail(err.message);
      btn.disabled = false;
      btn.textContent = 'إنشاء الحساب';
    }
  });

  mount(el('div', { class: 'page auth-page' },
    el('div', { class: 'card', style: 'max-width:480px; margin:0 auto; width:100%' },
      el('div', { class: 'center', style: 'margin-bottom:14px' },
        el('img', { src: '/assets/logo.svg', alt: '', width: 74, height: 74, style: 'margin:0 auto 6px' }),
        el('h1', { style: 'font-size:1.25rem; margin:0' }, 'إنشاء حساب جديد'),
        el('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'سجل ببريدك الإلكتروني، وبعد موافقة الإدارة يُفعَّل الحساب لتشحن محفظتك وتطلب الخدمات.'),
      ),
      form,
      el('div', { class: 'center', style: 'margin-top:14px' },
        el('span', { class: 'muted small' }, 'لديك حساب بالفعل؟ '),
        el('a', { href: `#/login${next ? `?next=${encodeURIComponent(next)}` : ''}`, style: 'color:var(--gold-bright); font-weight:700' }, 'تسجيل الدخول'),
      ),
    ),
  ));
}

export function orderStatusBadge(status) {
  const st = ORDER_STATUS[status] || { label: status, cls: 'badge-gray' };
  return el('span', { class: `badge ${st.cls}` }, st.label);
}

export function depositStatusBadge(status) {
  const st = DEPOSIT_STATUS[status] || { label: status, cls: 'badge-gray' };
  return el('span', { class: `badge ${st.cls}` }, st.label);
}

export function ProductRowCard() {
  return null;
}

export function orderCard(order, { showCustomer = false } = {}) {
  return el('div', { class: 'list-item' },
    el('div', { class: 'title-row' },
      el('span', { class: 'name' }, order.productName),
      orderStatusBadge(order.status),
    ),
    el('div', { class: 'meta-row' },
      order.categoryName ? el('span', {}, `القسم: ${order.categoryName}`) : null,
      el('span', {}, `الكمية: ${fmtNumber(order.quantity)}`),
      el('span', {}, `السعر: ${money(order.unitPriceCents)} (${pricingUnitLabel(order.pricingMethod)})`),
      el('span', {}, `الإجمالي: ${money(order.totalCents)}`),
      el('span', {}, fmtDate(order.createdAt)),
    ),
    order.accountLink ? el('div', { class: 'small muted', dir: 'auto' }, `الحساب: ${order.accountLink}`) : null,
    order.adminNote ? el('div', { class: 'small', style: 'color:var(--gold-bright)' }, `ملاحظة الإدارة: ${order.adminNote}`) : null,
    showCustomer && order.user ? el('div', { class: 'small muted' }, `العميل: ${order.user.fullName || ''} ${order.user.email ? `(${order.user.email})` : ''}`) : null,
  );
}

export { pricingUnitLabel };
