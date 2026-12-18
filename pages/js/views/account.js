/** Customer account views: wallet overview, orders tracking, deposit requests, transactions. */

import {
  api,
  state,
  el,
  mount,
  setLoading,
  toast,
  navigate,
  inputEl,
  selectEl,
  field,
  nextId,
  money,
  fmtNumber,
  fmtDate,
  ORDER_STATUS,
  DEPOSIT_STATUS,
  TX_TYPES,
  depositMethodLabel,
  ensureSite,
  refreshUser,
  loginRequired,
  errorBox,
  waHref,
  WHATSAPP_DISPLAY,
} from '../core.js';
import { orderCard, orderStatusBadge, depositStatusBadge } from './public.js';

const TABS = [
  ['overview', 'نظرة عامة'],
  ['orders', 'طلباتي'],
  ['deposits', 'الإيداع'],
  ['transactions', 'المعاملات'],
];

export async function renderAccount(tab = 'overview') {
  setLoading();
  await ensureSite();
  const user = await refreshUser();
  if (!user) {
    mount(loginRequired('سجل الدخول للوصول إلى حسابك ومحفظتك وطلباتك.', '#/account'));
    return;
  }
  if (user.status !== 'active') {
    const msg =
      user.status === 'rejected'
        ? 'تم رفض طلب حسابك. تواصل مع خدمة العملاء على واتساب لمزيد من التفاصيل.'
        : user.status === 'disabled'
          ? 'حسابك موقوف حالياً. تواصل مع الإدارة على واتساب.'
          : 'تم إنشاء حسابك بنجاح، وهو الآن قيد مراجعة الإدارة. بعد الموافقة ستتمكن من تسجيل الدخول وشحن المحفظة والطلب.';
    mount(el('div', { class: 'card center', style: 'max-width:520px; margin:20px auto' },
      el('img', { src: '/assets/logo.svg', alt: '', width: 68, height: 68, style: 'margin:0 auto 8px' }),
      el('h2', { style: 'font-size:1.2rem' }, 'حسابك بانتظار موافقة الإدارة'),
      el('p', { class: 'muted', style: 'line-height:1.8' }, msg),
      el('div', { class: 'row wrap', style: 'justify-content:center' },
        el('a', { class: 'btn btn-gold', href: waHref(`مرحباً، حسابي ${user.email} في Gedo Store يحتاج متابعة.`), target: '_blank', rel: 'noopener' }, 'مراسلة الإدارة على واتساب'),
        el('button', { class: 'btn btn-outline', type: 'button', onclick: logout }, 'تسجيل الخروج'),
      ),
    ));
    return;
  }

  const validTab = TABS.some(([key]) => key === tab) ? tab : 'overview';
  const head = el('div', { class: 'page-head' },
    el('div', { class: 'row between wrap' },
      el('div', {},
        el('h1', { style: 'margin:0' }, 'حسابي'),
        el('p', { class: 'muted small', style: 'margin:4px 0 0' }, `مرحباً ${user.fullName || user.email}`),
      ),
      el('div', { class: 'row wrap' },
        user.role === 'admin' ? el('a', { class: 'btn btn-outline btn-sm', href: '#/admin' }, 'لوحة الإدارة') : null,
        el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: logout }, 'تسجيل الخروج'),
      ),
    ),
  );
  const tabs = el('div', { class: 'tabs' }, TABS.map(([key, label]) => el('a', { class: `tab ${validTab === key ? 'active' : ''}`, href: `#/account/${key}` }, label)));
  const panel = el('div', { class: 'stack' });
  mount(el('div', { class: 'page' }, head, tabs, panel));

  if (validTab === 'overview') await loadOverview(panel, user);
  else if (validTab === 'orders') await loadOrders(panel);
  else if (validTab === 'deposits') await loadDeposits(panel, user);
  else await loadTransactions(panel);
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    /* ignore */
  }
  await refreshUser();
  toast('تم تسجيل الخروج', 'info');
  navigate('#/');
}

function statMini(label, value) {
  return el('div', { class: 'stat-card' },
    el('div', { class: 'stat-value' }, value),
    el('div', { class: 'stat-label' }, label),
  );
}

// ---------------------------------------------------------------- Overview
async function loadOverview(panel, user) {
  let orders;
  let transactions;
  let deposits;
  try {
    const [ordersRes, txRes, depositsRes] = await Promise.all([
      api('/api/me/orders'),
      api('/api/me/transactions'),
      api('/api/me/deposits'),
    ]);
    orders = ordersRes.orders;
    transactions = txRes.transactions;
    deposits = depositsRes.deposits;
  } catch (err) {
    panel.replaceChildren(errorBox(err, '#/account/overview'));
    return;
  }

  const pendingDeposits = deposits.filter((d) => d.status === 'pending');
  const activeOrders = orders.filter((o) => o.status === 'pending' || o.status === 'processing');

  const walletCard = el('div', { class: 'wallet-card' },
    el('div', { class: 'wallet-label' }, 'رصيد المحفظة'),
    el('div', { class: 'wallet-amount' }, money(user.balanceCents)),
    el('div', { class: 'wallet-sub' }, `الحساب: ${user.email}`),
    el('div', { class: 'row wrap', style: 'margin-top:10px' },
      el('a', { class: 'btn btn-gold btn-sm', href: '#/account/deposits' }, '+ إيداع رصيد'),
      el('a', { class: 'btn btn-outline btn-sm', href: '#/account/orders' }, 'طلباتي'),
      el('a', { class: 'btn btn-outline btn-sm', href: '#/account/transactions' }, 'المعاملات'),
    ),
  );

  const summary = el('div', { class: 'grid grid-3' },
    statMini('طلبات قيد التنفيذ', fmtNumber(activeOrders.length)),
    statMini('إيداعات بانتظار المراجعة', fmtNumber(pendingDeposits.length)),
    statMini('إجمالي الطلبات', fmtNumber(orders.length)),
  );

  const ordersSection = el('section', {},
    el('div', { class: 'section-head' },
      el('h2', { style: 'font-size:1.05rem; margin:0' }, 'أحدث الطلبات'),
      el('a', { class: 'small', href: '#/account/orders', style: 'color:var(--gold-bright)' }, 'عرض الكل'),
    ),
    orders.length
      ? el('div', { class: 'stack' }, orders.slice(0, 3).map((o) => orderCard(o)))
      : el('div', { class: 'empty-state small' }, 'لا توجد طلبات بعد. تصفح المنتجات وابدأ أول طلب.'),
  );

  const txSection = el('section', {},
    el('div', { class: 'section-head' },
      el('h2', { style: 'font-size:1.05rem; margin:0' }, 'أحدث المعاملات'),
      el('a', { class: 'small', href: '#/account/transactions', style: 'color:var(--gold-bright)' }, 'عرض الكل'),
    ),
    transactions.length
      ? el('div', { class: 'stack' }, transactions.slice(0, 3).map(txRow))
      : el('div', { class: 'empty-state small' }, 'لا توجد معاملات بعد.'),
  );

  panel.replaceChildren(walletCard, summary, ordersSection, txSection);
}

function txRow(tx) {
  const positive = tx.amountCents > 0;
  const label = TX_TYPES[tx.type] || tx.type;
  return el('div', { class: 'list-item' },
    el('div', { class: 'title-row' },
      el('span', { class: 'name' }, label),
      el('span', { class: `tx-amount ${positive ? 'positive' : 'negative'}` }, `${positive ? '+' : ''}${money(tx.amountCents)}`),
    ),
    el('div', { class: 'meta-row' },
      el('span', {}, fmtDate(tx.createdAt)),
      el('span', {}, `الرصيد بعد المعاملة: ${money(tx.balanceAfterCents)}`),
      tx.user ? el('span', {}, `العميل: ${tx.user.email}`) : null,
    ),
    tx.note ? el('div', { class: 'small muted' }, tx.note) : null,
  );
}

// ---------------------------------------------------------------- Orders
export async function loadOrders(panel) {
  panel.replaceChildren(el('div', { class: 'muted small' }, 'جارٍ تحميل الطلبات…'));
  let data;
  try {
    data = await api('/api/me/orders');
  } catch (err) {
    panel.replaceChildren(errorBox(err, '#/account/orders'));
    return;
  }
  if (!data.orders.length) {
    panel.replaceChildren(el('div', { class: 'empty-state' }, 'لا توجد طلبات بعد. تصفح المنتجات وابدأ أول طلب.'));
    return;
  }
  panel.replaceChildren(...data.orders.map((order) => {
    const card = orderCard(order);
    card.append(orderSteps(order));
    return card;
  }));
}

function orderSteps(order) {
  if (order.status === 'cancelled') {
    return el('div', { class: 'small', style: 'color:var(--danger-text)' }, 'تم إلغاء الطلب واسترداد المبلغ إلى محفظتك.');
  }
  const steps = ['pending', 'processing', 'completed'];
  const idx = steps.indexOf(order.status);
  return el('div', { class: 'order-steps' }, steps.map((s, i) => el('span', { class: `order-step ${i <= idx ? 'done' : ''}` }, ORDER_STATUS[s].label)));
}

// ---------------------------------------------------------------- Deposits
async function loadDeposits(panel, user) {
  const site = state.site;
  const amountInput = inputEl(nextId('dep-amt'), {
    type: 'number',
    step: '0.01',
    dir: 'ltr',
    min: site.minDepositCents / 100,
    placeholder: `مثال: ${site.minDepositCents / 100}`,
  });
  const methodSel = selectEl(nextId('dep-method'), site.depositMethods.map((m) => [m.value, m.label]), site.depositMethods[0]?.value || 'vodafone_cash');
  const refInput = inputEl(nextId('dep-ref'), { placeholder: 'رقم عملية التحويل أو رقم المُحوِّل (اختياري)', maxlength: 120 });
  const fileInput = el('input', { id: nextId('dep-file'), type: 'file', class: 'input', accept: site.receiptTypes.join(',') });
  const preview = el('div', {});
  const errBox = el('div', { class: 'form-error', style: 'display:none' });
  const submitBtn = el('button', { class: 'btn btn-gold btn-block', type: 'submit' }, 'إرسال طلب الإيداع للمراجعة');

  const maxMb = Math.round((site.maxReceiptBytes || 2 * 1024 * 1024) / 1024 / 1024);

  fileInput.addEventListener('change', () => {
    preview.replaceChildren();
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      const url = URL.createObjectURL(file);
      preview.append(el('img', { class: 'receipt-preview', src: url, alt: 'معاينة إيصال التحويل' }));
    } else {
      preview.append(el('div', { class: 'small muted' }, `ملف PDF: ${file.name}`));
    }
  });

  const form = el('form', { class: 'form-grid', novalidate: true },
    field('المبلغ المطلوب إيداعه *', amountInput, `أقل مبلغ: ${money(site.minDepositCents)} — أقصى مبلغ: ${money(site.maxDepositCents)}`),
    field('طريقة التحويل *', methodSel),
    field('رقم المرجع / المُحوِّل', refInput),
    field('صورة إيصال التحويل *', fileInput, `JPG أو PNG أو WEBP أو PDF — الحد الأقصى ${maxMb} ميجابايت`),
    preview,
    errBox,
    submitBtn,
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.style.display = 'none';
    const fail = (msg) => {
      errBox.textContent = msg;
      errBox.style.display = 'block';
    };
    const amount = Number(String(amountInput.value || '').trim());
    if (!Number.isFinite(amount) || amount <= 0) return fail('أدخل مبلغاً صحيحاً');
    if (amount * 100 < site.minDepositCents) return fail(`أقل مبلغ إيداع هو ${money(site.minDepositCents)}`);
    if (amount * 100 > site.maxDepositCents) return fail(`أقصى مبلغ إيداع هو ${money(site.maxDepositCents)}`);
    const file = fileInput.files && fileInput.files[0];
    if (!file) return fail('صورة إيصال التحويل مطلوبة');
    if (!site.receiptTypes.includes(file.type)) return fail('نوع الملف غير مدعوم (صورة JPG/PNG/WEBP أو PDF)');
    if (file.size > site.maxReceiptBytes) return fail(`حجم الإيصال يجب أن يكون أقل من ${maxMb} ميجابايت`);
    if (file.size === 0) return fail('ملف الإيصال فارغ');

    submitBtn.disabled = true;
    submitBtn.textContent = 'جارٍ إرسال الطلب…';
    try {
      const dataUrl = await fileToBase64(file);
      const dataBase64 = String(dataUrl).split(',').pop() || '';
      await api('/api/me/deposits', {
        method: 'POST',
        body: {
          amount: amountInput.value.trim(),
          method: methodSel.value,
          reference: refInput.value.trim(),
          receipt: { filename: file.name || 'receipt', contentType: file.type, dataBase64 },
        },
      });
      toast('تم إرسال طلب الإيداع، سيتم مراجعته من الإدارة', 'success');
      navigate('#/account/deposits');
    } catch (err) {
      fail(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = 'إرسال طلب الإيداع للمراجعة';
    }
  });

  const formCard = el('div', { class: 'card' },
    el('h2', { style: 'font-size:1.1rem; margin:0 0 4px' }, 'إيداع يدوي في المحفظة'),
    el('p', { class: 'muted small', style: 'margin:0 0 6px; line-height:1.8' },
      'حوّل المبلغ إلى وسيلة الدفع المناسبة لك: ',
      el('b', {}, 'فودافون كاش'),
      ' على الرقم ',
      el('b', { dir: 'ltr' }, WHATSAPP_DISPLAY),
      '، أو تواصل معنا على واتساب لمعرفة بيانات InstaPay / التحويل البنكي. ثم أدخل المبلغ وارفع صورة إيصال التحويل ليتم مراجعته وإضافة الرصيد إلى محفظتك بعد موافقة الإدارة.',
    ),
    el('div', { class: 'alert' },
      el('strong', {}, 'مهم: '),
      'لا تتم أي إضافة تلقائية للرصيد. يراجع المسؤول الإيصال يدوياً قبل الموافقة على الإيداع.',
    ),
    form,
  );

  const historyWrap = el('div', { class: 'muted small' }, 'جارٍ تحميل طلبات الإيداع…');
  panel.replaceChildren(formCard, el('section', {}, el('h2', { style: 'font-size:1.05rem; margin:0 0 6px' }, 'طلبات الإيداع السابقة'), historyWrap));

  let deposits;
  try {
    const res = await api('/api/me/deposits');
    deposits = res.deposits;
  } catch (err) {
    historyWrap.replaceChildren(errorBox(err, '#/account/deposits'));
    return;
  }
  if (!deposits.length) {
    historyWrap.replaceChildren(el('div', { class: 'empty-state small' }, 'لا توجد طلبات إيداع سابقة.'));
    return;
  }
  historyWrap.replaceChildren(el('div', { class: 'stack' }, deposits.map((d) => el('div', { class: 'list-item' },
    el('div', { class: 'title-row' },
      el('span', { class: 'name' }, `إيداع ${money(d.amountCents)}`),
      depositStatusBadge(d.status),
    ),
    el('div', { class: 'meta-row' },
      el('span', {}, `الطريقة: ${depositMethodLabel(d.method)}`),
      el('span', {}, fmtDate(d.createdAt)),
      d.reference ? el('span', {}, `المرجع: ${d.reference}`) : null,
    ),
    d.adminNote ? el('div', { class: 'small', style: 'color:var(--gold-bright)' }, `ملاحظة الإدارة: ${d.adminNote}`) : null,
    d.receipt ? el('div', { class: 'row wrap' },
      el('a', { class: 'btn btn-outline btn-sm', href: `/api/deposits/${d.id}/receipt`, target: '_blank', rel: 'noopener' }, 'عرض الإيصال'),
    ) : null,
  ))));
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الإيصال'));
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------- Transactions
export async function loadTransactions(panel) {
  panel.replaceChildren(el('div', { class: 'muted small' }, 'جارٍ تحميل المعاملات…'));
  let data;
  try {
    data = await api('/api/me/transactions');
  } catch (err) {
    panel.replaceChildren(errorBox(err, '#/account/transactions'));
    return;
  }
  if (!data.transactions.length) {
    panel.replaceChildren(el('div', { class: 'empty-state' }, 'لا توجد معاملات بعد.'));
    return;
  }
  panel.replaceChildren(el('div', { class: 'stack' }, data.transactions.map(txRow)));
}
