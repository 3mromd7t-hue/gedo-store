/** Admin dashboard views: overview, categories, products, customers, deposits, orders, transactions. */

import {
  api,
  state,
  el,
  mount,
  setLoading,
  toast,
  navigate,
  inputEl,
  textareaEl,
  selectEl,
  field,
  checkboxField,
  nextId,
  money,
  fmtNumber,
  fmtDate,
  ORDER_STATUS,
  DEPOSIT_STATUS,
  USER_STATUS,
  TX_TYPES,
  depositMethodLabel,
  pricingLabel,
  pricingUnitLabel,
  priceTag,
  categoryIcon,
  productMedia,
  ensureSite,
  refreshUser,
  loginRequired,
  errorBox,
  openModal,
} from '../core.js';
import { depositStatusBadge, orderStatusBadge } from './public.js';
import { loadOrders as loadCustomerOrders, loadTransactions as loadCustomerTransactions } from './account.js';

const TABS = [
  ['overview', 'نظرة عامة'],
  ['categories', 'الأقسام'],
  ['products', 'المنتجات'],
  ['customers', 'العملاء'],
  ['deposits', 'الإيداعات'],
  ['orders', 'الطلبات'],
  ['transactions', 'المعاملات'],
];

let productCategoryFilter = 'all';
let customerFilter = 'all';
let customerSearch = '';
let depositFilter = 'pending';
let orderFilter = 'open';

export async function renderAdmin(tab = 'overview') {
  setLoading();
  const site = await ensureSite();
  const user = await refreshUser();
  if (!user) {
    mount(loginRequired('هذه الصفحة مخصصة لإدارة المتجر.', '#/admin'));
    return;
  }
  if (user.role !== 'admin') {
    mount(el('div', { class: 'card center', style: 'max-width:460px; margin:20px auto' },
      el('h2', {}, 'غير مصرح'),
      el('p', { class: 'muted small' }, 'هذه الصفحة متاحة لمدير المتجر فقط.'),
      el('a', { class: 'btn btn-gold', href: '#/account' }, 'العودة إلى حسابي'),
    ));
    return;
  }

  const validTab = TABS.some(([k]) => k === tab) ? tab : 'overview';
  const head = el('div', { class: 'page-head' },
    el('div', { class: 'row between wrap' },
      el('div', {},
        el('h1', { style: 'margin:0' }, 'لوحة الإدارة'),
        el('p', { class: 'muted small', style: 'margin:4px 0 0' }, `مرحباً ${user.fullName || user.email} — ${site.siteName || 'Gedo Store'}`),
      ),
      el('div', { class: 'row wrap' },
        el('a', { class: 'btn btn-outline btn-sm', href: '#/account' }, 'حسابي'),
        el('a', { class: 'btn btn-outline btn-sm', href: '#/' }, 'المتجر'),
      ),
    ),
  );
  const tabs = el('div', { class: 'tabs' }, TABS.map(([k, label]) => el('a', { class: `tab ${validTab === k ? 'active' : ''}`, href: `#/admin/${k}` }, label)));
  const panel = el('div', { class: 'stack' });
  mount(el('div', { class: 'page admin-page' }, head, tabs, panel));

  try {
    if (validTab === 'overview') await loadOverview(panel);
    else if (validTab === 'categories') await loadCategories(panel);
    else if (validTab === 'products') await loadProducts(panel);
    else if (validTab === 'customers') await loadCustomers(panel);
    else if (validTab === 'deposits') await loadDeposits(panel);
    else if (validTab === 'orders') await loadOrders(panel);
    else await loadTransactions(panel);
  } catch (err) {
    panel.replaceChildren(errorBox(err, `#/admin/${validTab}`));
  }
}

function statCard(label, value, sub = '') {
  return el('div', { class: 'stat-card' },
    el('div', { class: 'stat-label' }, label),
    el('div', { class: 'stat-value' }, value),
    sub ? el('div', { class: 'stat-label' }, sub) : null,
  );
}

function hardReload() {
  window.location.reload();
}

// ---------------------------------------------------------------- Overview
async function loadOverview(panel) {
  const s = await api('/api/admin/stats');
  panel.replaceChildren(
    el('div', { class: 'grid grid-4' },
      statCard('العملاء', fmtNumber(s.customers)),
      statCard('حسابات بانتظار الموافقة', fmtNumber(s.pendingCustomers)),
      statCard('إيداعات بانتظار المراجعة', fmtNumber(s.pendingDeposits), money(s.pendingDepositsCents)),
      statCard('طلبات مفتوحة', fmtNumber(s.openOrders), `الإجمالي: ${fmtNumber(s.totalOrders)}`),
      statCard('إجمالي المبيعات', money(s.salesCents)),
      statCard('إجمالي أرصدة المحافظ', money(s.walletsTotalCents)),
      statCard('إجمالي الطلبات', fmtNumber(s.totalOrders)),
      statCard('عملاء بانتظار الموافقة', fmtNumber(s.pendingCustomers)),
    ),
    el('div', { class: 'card' },
      el('h2', { style: 'font-size:1.05rem; margin:0 0 6px' }, 'إجراءات سريعة'),
      el('div', { class: 'row wrap' },
        el('a', { class: 'btn btn-gold btn-sm', href: '#/admin/deposits' }, 'مراجعة الإيداعات'),
        el('a', { class: 'btn btn-outline btn-sm', href: '#/admin/customers' }, 'موافقة العملاء'),
        el('a', { class: 'btn btn-outline btn-sm', href: '#/admin/orders' }, 'إدارة الطلبات'),
        el('a', { class: 'btn btn-outline btn-sm', href: '#/admin/products' }, 'إضافة منتج'),
        el('a', { class: 'btn btn-outline btn-sm', href: '#/admin/categories' }, 'إضافة قسم'),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Categories
async function loadCategories(panel) {
  const data = await api('/api/admin/categories');
  const cats = data.categories;

  const addBtn = el('button', { class: 'btn btn-gold', type: 'button' }, '+ إضافة قسم جديد');
  const list = el('div', { class: 'stack' });

  const drawer = openModal({
    title: 'إضافة قسم جديد',
    actions: [],
    content: (close) => {
      const nameInput = inputEl(nextId('cat-name'), { placeholder: 'مثال: تطبيقات', maxlength: 60 });
      const iconInput = inputEl(nextId('cat-icon'), { placeholder: 'أيقونة (إيموجي أو رمز)', maxlength: 8 });
      const descInput = inputEl(nextId('cat-desc'), { placeholder: 'وصف قصير للقسم (اختياري)', maxlength: 160 });
      const errBox = el('div', { class: 'form-error', style: 'display:none' });
      const form = el('form', { class: 'form-grid', novalidate: true },
        field('اسم القسم *', nameInput),
        field('الأيقونة', iconInput, 'اتركه فارغاً لاستخدام أيقونة افتراضية'),
        field('الوصف', descInput),
        errBox,
        el('div', { class: 'row wrap' },
          el('button', { class: 'btn btn-gold', type: 'submit' }, 'إضافة القسم'),
          el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.style.display = 'none';
        const name = nameInput.value.trim();
        if (name.length < 2) {
          errBox.textContent = 'اسم القسم مطلوب';
          errBox.style.display = 'block';
          return;
        }
        try {
          await api('/api/admin/categories', {
            method: 'POST',
            body: { name, icon: iconInput.value.trim(), description: descInput.value.trim() },
          });
          toast('تمت إضافة القسم بنجاح', 'success');
          hardReload();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.style.display = 'block';
        }
      });
      return form;
    },
  });
  addBtn.addEventListener('click', () => drawer.open());

  if (!cats.length) {
    panel.replaceChildren(
      el('div', { class: 'row between wrap' }, el('div'), addBtn),
      el('div', { class: 'empty-state' }, 'لا توجد أقسام بعد. أضف أول قسم مثل: تطبيقات، ألعاب، متابعي السوشيال ميديا، خدمات أخرى.'),
    );
    return;
  }

  const item = (c) => el('div', { class: 'list-item' },
    el('div', { class: 'title-row' },
      el('span', { class: 'name' }, `${categoryIcon(c.icon)} ${c.name}`),
      el('div', { class: 'row wrap' },
        el('span', { class: `badge ${c.isActive ? 'badge-green' : 'badge-gray'}` }, c.isActive ? 'مفعّل' : 'معطّل'),
        el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => openCategoryEdit(c) }, 'تعديل'),
        el('button', { class: `btn btn-sm ${c.isActive ? 'btn-outline' : 'btn-gold'}`, type: 'button', onclick: () => toggleCategory(c) }, c.isActive ? 'تعطيل' : 'تفعيل'),
        el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => deleteCategory(c) }, 'حذف'),
      ),
    ),
    el('div', { class: 'meta-row' }, el('span', {}, `slug: ${c.slug}`), el('span', {}, `الترتيب: ${c.sortOrder ?? 0}`), c.description ? el('span', {}, c.description) : null),
  );

  function openCategoryEdit(c) {
    const m = openModal({
      title: `تعديل القسم — ${c.name}`,
      actions: [],
      content: (close) => {
        const nameInput = inputEl(nextId('cat-name'), { value: c.name, maxlength: 60 });
        const iconInput = inputEl(nextId('cat-icon'), { value: c.icon || '', maxlength: 8 });
        const descInput = inputEl(nextId('cat-desc'), { value: c.description || '', maxlength: 160 });
        const sortInput = inputEl(nextId('cat-sort'), { type: 'number', value: c.sortOrder ?? 0 });
        const errBox = el('div', { class: 'form-error', style: 'display:none' });
        const form = el('form', { class: 'form-grid', novalidate: true },
          field('اسم القسم *', nameInput),
          field('الأيقونة', iconInput),
          field('الوصف', descInput),
          field('الترتيب', sortInput),
          errBox,
          el('div', { class: 'row wrap' },
            el('button', { class: 'btn btn-gold', type: 'submit' }, 'حفظ التعديلات'),
            el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
          ),
        );
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errBox.style.display = 'none';
          const name = nameInput.value.trim();
          if (name.length < 2) {
            errBox.textContent = 'اسم القسم مطلوب';
            errBox.style.display = 'block';
            return;
          }
          try {
            await api(`/api/admin/categories/${c.id}`, {
              method: 'PATCH',
              body: { name, icon: iconInput.value.trim(), description: descInput.value.trim(), sortOrder: Number(sortInput.value || 0) },
            });
            toast('تم تحديث القسم', 'success');
            hardReload();
          } catch (err) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        });
        return form;
      },
    });
    m.open();
  }

  async function toggleCategory(c) {
    try {
      await api(`/api/admin/categories/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } });
      toast(!c.isActive ? 'تم تفعيل القسم' : 'تم تعطيل القسم', 'success');
      hardReload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function deleteCategory(c) {
    openModal({
      title: 'حذف القسم',
      content: () => el('div', { class: 'stack' },
        el('p', { style: 'margin:0; line-height:1.9' }, `سيتم تعطيل القسم «${c.name}»؟ الأقسام التي تحتوي منتجات لا تُحذف لحماية بيانات المتجر — يمكنك إخفاء القسم بالكامل من المتجر.`),
        el('div', { class: 'row wrap' },
          el('button', { class: 'btn btn-gold', type: 'button', onclick: async () => {
            try {
              const r = await api(`/api/admin/categories/${c.id}`, { method: 'DELETE' });
              toast(r.deleted ? 'تم حذف القسم' : 'تم تعطيل القسم لأنه يحتوي منتجات', 'success');
              hardReload();
            } catch (err) {
              toast(err.message, 'error');
            }
          } }, 'تأكيد'),
          el('a', { class: 'btn btn-ghost', href: '#/admin/categories', onclick: hardReload }, 'إلغاء'),
        ),
      ),
    }).open();
  }

  panel.replaceChildren(
    el('div', { class: 'row between wrap' }, el('p', { class: 'muted small', style: 'margin:0' }, `${fmtNumber(cats.length)} أقسام — تظهر بأيقوناتها في الصفحة الرئيسية بالترتيب المحدد.`), addBtn),
    ...cats.map(item),
  );
}

// ---------------------------------------------------------------- Products
async function loadProducts(panel) {
  const [allCats, catsRes] = await Promise.all([api('/api/admin/categories'), api('/api/admin/products')]);
  const cats = catsRes.categories || allCats.categories;
  const site = state.site;

  let products = catsRes.products;
  if (productCategoryFilter !== 'all') {
    products = products.filter((p) => p.categoryId === productCategoryFilter);
  }

  const filterSel = selectEl(nextId('p-filter'), [['all', 'كل الأقسام'], ...cats.map((c) => [c.id, c.name])], productCategoryFilter);
  filterSel.addEventListener('change', () => {
    productCategoryFilter = filterSel.value;
    loadProducts(panel);
  });
  const addBtn = el('button', { class: 'btn btn-gold', type: 'button' }, '+ إضافة منتج جديد');
  addBtn.addEventListener('click', () => {
    if (!cats.length) {
      toast('أضف قسماً أولاً قبل إضافة المنتجات', 'error');
      navigate('#/admin/categories');
      return;
    }
    openProductModal(null, cats, site);
  });

  const filterRow = el('div', { class: 'row between wrap' },
    el('div', { class: 'row wrap' }, el('label', { class: 'small muted', for: filterSel.id }, 'تصفية بالقسم:'), filterSel),
    addBtn,
  );

  if (!products.length) {
    panel.replaceChildren(filterRow, el('div', { class: 'empty-state' }, 'لا توجد منتجات بعد. اضغط «إضافة منتج جديد» لتظهر منتجات بصور وأسعار وطرق تسعير.'));
    return;
  }

  async function toggleProduct(p) {
    try {
      await api(`/api/admin/products/${p.id}`, { method: 'PATCH', body: { isActive: !p.isActive } });
      toast(!p.isActive ? 'تم تفعيل المنتج' : 'تم تعطيل المنتج', 'success');
      hardReload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function deleteProduct(p) {
    openModal({
      title: 'حذف المنتج',
      content: () => el('div', { class: 'stack' },
        el('p', { style: 'margin:0; line-height:1.9' }, `سيتم تعطيل المنتج «${p.name}»؟ المنتجات التي لها طلبات سابقة لا تُحذف — يمكنك تعطيلها لإخفائها من المتجر.`),
        el('div', { class: 'row wrap' },
          el('button', { class: 'btn btn-gold', type: 'button', onclick: async () => {
            try {
              const r = await api(`/api/admin/products/${p.id}`, { method: 'DELETE' });
              toast(r.deleted ? 'تم حذف المنتج' : 'تم تعطيل المنتج لوجود طلبات مرتبطة به', 'success');
              hardReload();
            } catch (err) {
              toast(err.message, 'error');
            }
          } }, 'تأكيد'),
          el('div', { class: 'row wrap' },
            el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => openModal_Close() }, 'إلغاء'),
          ),
        ),
      ),
    }).open();
  }

  panel.replaceChildren(
    filterRow,
    ...products.map((p) => el('div', { class: 'list-item' },
      el('div', { class: 'row between wrap' },
        el('div', { class: 'row', style: 'gap:10px; align-items:center; min-width:0' },
          el('div', { class: 'thumb-sm' }, productMedia(p)),
          el('div', {},
            el('div', { style: 'font-weight:700' }, p.name),
            el('div', { class: 'small muted' }, `${p.categoryName || cats.find((c) => c.id === p.categoryId)?.name || 'قسم'} — ${priceTag(p)}`),
          ),
        ),
        el('div', { class: 'row wrap' },
          el('span', { class: `badge ${p.isActive ? 'badge-green' : 'badge-gray'}` }, p.isActive ? 'مفعّل' : 'معطّل'),
          el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => openProductModal(p, cats, site) }, 'تعديل'),
          el('button', { class: `btn btn-sm ${p.isActive ? 'btn-outline' : 'btn-gold'}`, type: 'button', onclick: () => toggleProduct(p) }, p.isActive ? 'تعطيل' : 'تفعيل'),
          el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => deleteProduct(p) }, 'حذف'),
        ),
      ),
      el('div', { class: 'meta-row' },
        el('span', {}, pricingLabel(p.pricingMethod) + ' • ' + pricingUnitLabel(p.pricingMethod)),
        el('span', {}, `الحد الأدنى للكمية: ${fmtNumber(p.minQuantity || 1)}`),
        p.requiresAccountLink ? el('span', {}, 'يتطلب رابط حساب العميل') : el('span', {}, 'بدون رابط حساب'),
        p.accountLinkLabel ? el('span', {}, `اسم الحقل: ${p.accountLinkLabel}`) : null,
      ),
    )),
  );
}

function openProductModal(product, cats, site) {
  const isEdit = Boolean(product);
  const m = openModal({
    title: isEdit ? `تعديل المنتج — ${product.name}` : 'إضافة منتج جديد',
    content: (close) => {
      const catSel = selectEl(nextId('p-cat'), cats.map((c) => [c.id, c.name]), product?.categoryId || cats[0]?.id);
      const nameInput = inputEl(nextId('p-name'), { value: product?.name || '', placeholder: 'مثال: متابعين إنستجرام', maxlength: 100 });
      const descInput = textareaEl(nextId('p-desc'), { rows: 3, maxlength: 600, placeholder: 'تفاصيل الخدمة، المدة، ملاحظات التسليم…' });
      descInput.value = product?.description || '';
      const imageInput = inputEl(nextId('p-img'), {
        type: 'url',
        dir: 'ltr',
        placeholder: 'https://example.com/image.jpg',
        value: product?.imageUrl || '',
      });
      const imgFile = el('input', { id: nextId('p-imgfile'), type: 'file', class: 'input', accept: 'image/jpeg,image/png,image/webp,image/gif' });
      const thumb = el('div', { class: 'thumb-preview' }, productMedia(product || { name: nameInput.value }));
      const pricingSel = selectEl(nextId('p-pm'), site.pricingMethods.map((p) => [p.value, p.label]), product?.pricingMethod || 'per_thousand');
      const unitPriceInput = inputEl(nextId('p-price'), { type: 'number', step: '0.01', min: 0, dir: 'ltr', value: product ? (product.unitPriceCents / 100) : '', placeholder: '0.00' });
      const minQtyInput = inputEl(nextId('p-min'), { type: 'number', min: 1, dir: 'ltr', value: product?.minQuantity || 1 });
      const maxQtyInput = inputEl(nextId('p-max'), { type: 'number', min: 1, dir: 'ltr', value: product?.maxQuantity || 100000 });
      const linkLabelInput = inputEl(nextId('p-linklabel'), { value: product?.accountLinkLabel || '', placeholder: 'مثال: رابط الحساب أو اسم المستخدم (ID)' });
      const reqLink = checkboxField(nextId('p-req'), 'يتطلب إدخال العميل لرابط حسابه عند الطلب', product?.requiresAccountLink !== false);
      const activeCheck = checkboxField(nextId('p-active'), 'المنتج مفعّل ويظهر للعملاء', product ? product.isActive : true);
      const errBox = el('div', { class: 'form-error', style: 'display:none' });
      let uploadedImage = '';
      let uploadBusy = false;

      const updateThumb = () => {
        const preview = uploadedImage || imageInput.value.trim() || '';
        thumb.replaceChildren(preview ? el('img', { src: preview, alt: '', onerror: () => { thumb.replaceChildren(categoryIcon('🛍️')); } }) : el('span', {}, categoryIcon('🛍️')));
      };
      imageInput.addEventListener('input', updateThumb);
      imgFile.addEventListener('change', async () => {
        const file = imgFile.files && imgFile.files[0];
        if (!file) return;
        if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
          errBox.textContent = 'نوع الصورة غير مدعوم';
          errBox.style.display = 'block';
          return;
        }
        if (file.size > 1.5 * 1024 * 1024) {
          errBox.textContent = 'حجم الصورة يجب أن يكون أقل من 1.5 ميجابايت';
          errBox.style.display = 'block';
          return;
        }
        errBox.style.display = 'none';
        uploadBusy = true;
        try {
          uploadedImage = await resizeImageFile(file, 700, 0.82);
          imageInput.value = '';
          updateThumb();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.style.display = 'block';
          uploadedImage = '';
        } finally {
          uploadBusy = false;
        }
      });

      const form = el('form', { class: 'form-grid', novalidate: true },
        el('div', { class: 'row', style: 'gap:12px; align-items:center; justify-content:flex-start' },
          el('div', { class: 'thumb-preview', id: 'p-thumb-' + (product?.id || 'new') }, thumb),
          el('div', { class: 'stack', style: 'flex:1; min-width:0' },
            el('div', { class: 'small muted' }, 'صورة المنتج — ارفع صورة من جهازك أو الصق رابط صورة'),
          ),
        ),
        field('اسم المنتج *', nameInput),
        field('القسم *', catSel),
        field('الوصف', descInput),
        el('div', { class: 'grid grid-2', style: 'gap:10px' },
          field('رابط صورة المنتج', imageInput),
          field('أو ارفع صورة (تتم إعادة ضغطها)', imgFile),
        ),
        el('div', { class: 'grid grid-2', style: 'gap:10px' },
          field('طريقة التسعير *', pricingSel),
          field('سعر الوحدة (بالجنيه) *', unitPriceInput, pricingUnitLabel(pricingSel.value)),
        ),
        pricingSel.addEventListener('change', () => {
          const hint = unitPriceInput.closest('.field')?.querySelector('.hint');
          if (hint) hint.textContent = pricingUnitLabel(pricingSel.value);
        }),
        el('div', { class: 'grid grid-2', style: 'gap:10px' },
          field('أقل كمية للطلب', minQtyInput),
          field('أقصى كمية للطلب', maxQtyInput),
        ),
        reqLink.root,
        field('نص حقل رابط الحساب المطلوب', linkLabelInput, 'يظهر للعميل عند الطلب — مثال: رابط الحساب أو الرابط المطلوب تنفيذ الخدمة عليه'),
        activeCheck.root,
        errBox,
        el('div', { class: 'row wrap' },
          el('button', { class: 'btn btn-gold', type: 'submit' }, isEdit ? 'حفظ التعديلات' : 'إضافة المنتج'),
          el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
        ),
      );
      updateThumb();

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.style.display = 'none';
        const fail = (msg) => {
          errBox.textContent = msg;
          errBox.style.display = 'block';
        };
        if (uploadBusy) return fail('انتظر حتى تنتهي معالجة الصورة');
        const name = nameInput.value.trim();
        if (name.length < 2) return fail('اسم المنتج مطلوب');
        if (!unitPriceInput.value || Number(unitPriceInput.value) < 0) return fail('أدخل سعر وحدة صحيحاً');
        const minQ = Number(minQtyInput.value || 1);
        const maxQ = Number(maxQtyInput.value || 100000);
        if (!Number.isInteger(minQ) || minQ < 1) return fail('أقل كمية غير صالحة');
        if (!Number.isInteger(maxQ) || maxQ < minQ) return fail('أقصى كمية يجب أن تكون أكبر من أو تساوي أقل كمية');
        const imageUrl = uploadedImage || imageInput.value.trim();
        if (imageUrl && !uploadedImage && !/^https?:\/\//i.test(imageUrl)) return fail('رابط الصورة يجب أن يبدأ بـ https://');
        const payload = {
          categoryId: catSel.value,
          name,
          description: descInput.value.trim(),
          imageUrl,
          pricingMethod: pricingSel.value,
          unitPrice: unitPriceInput.value.trim(),
          minQuantity: minQ,
          maxQuantity: maxQ,
          requiresAccountLink: reqLink.input.checked,
          accountLinkLabel: linkLabelInput.value.trim() || 'رابط الحساب المطلوب',
          isActive: activeCheck.input.checked,
        };
        try {
          if (isEdit) await api(`/api/admin/products/${product.id}`, { method: 'PATCH', body: payload });
          else await api('/api/admin/products', { method: 'POST', body: payload });
          toast(isEdit ? 'تم حفظ المنتج' : 'تمت إضافة المنتج', 'success');
          hardReload();
        } catch (err) {
          fail(err.message);
        }
      });
      return form;
    },
  });
  m.open();
}

async function resizeImageFile(file, maxSide = 700, quality = 0.82) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('الصورة غير صالحة'));
    image.src = dataUrl;
  });
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const out = canvas.toDataURL('image/jpeg', quality);
  if (!out || out.length > 1_200_000) throw new Error('الصورة كبيرة جداً، اختر صورة أصغر');
  return out;
}

// ---------------------------------------------------------------- Customers
async function loadCustomers(panel) {
  const data = await api('/api/admin/customers');
  const customers = data.customers.filter((u) => u.role === 'customer');

  const filterSel = selectEl(nextId('c-filter'), [['all', 'الكل'], ...Object.entries(USER_STATUS).map(([k, v]) => [k, v.label])], customerFilter);
  filterSel.addEventListener('change', () => {
    customerFilter = filterSel.value;
    loadCustomers(panel);
  });
  const searchInput = inputEl(nextId('c-search'), { type: 'search', placeholder: 'بحث بالاسم أو البريد الإلكتروني', value: customerSearch });
  searchInput.addEventListener('input', () => {
    customerSearch = searchInput.value.trim();
    loadCustomers(panel);
    const again = document.getElementById(searchInput.id);
    if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
  });

  const q = customerSearch.toLowerCase();
  const visible = customers.filter((c) => {
    if (customerFilter !== 'all' && c.status !== customerFilter) return false;
    if (!q) return true;
    return c.email.toLowerCase().includes(q) || (c.fullName || '').toLowerCase().includes(q) || (c.phone || '').includes(q);
  });

  const rows = visible.map((c) => el('div', { class: 'list-item' },
    el('div', { class: 'title-row' },
      el('span', { class: 'name' }, c.fullName || c.email),
      el('div', { class: 'row wrap' },
        el('span', { class: `badge ${c.status === 'active' ? 'badge-green' : c.status === 'pending' ? 'badge-amber' : c.status === 'disabled' ? 'badge-gray' : 'badge-red'}` }, USER_STATUS[c.status]?.label || c.status),
        el('span', { class: 'wallet-mini' }, money(c.balanceCents)),
      ),
    ),
    el('div', { class: 'meta-row' },
      el('span', { dir: 'ltr' }, c.email),
      c.phone ? el('span', { dir: 'ltr' }, c.phone) : null,
      el('span', {}, fmtDate(c.createdAt)),
    ),
    el('div', { class: 'row wrap' },
      c.status === 'pending' ? el('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => setCustomerStatus(c, 'active') }, 'قبول الحساب') : null,
      c.status === 'pending' ? el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => setCustomerStatus(c, 'rejected') }, 'رفض') : null,
      c.status === 'active' ? el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => setCustomerStatus(c, 'disabled') }, 'إيقاف الحساب') : null,
      c.status !== 'active' && c.status !== 'pending' ? el('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => setCustomerStatus(c, 'active') }, 'تفعيل') : null,
      el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => openAdjustModal(c) }, 'تعديل الرصيد يدوياً'),
      el('a', { class: 'btn btn-ghost btn-sm', href: '#/admin/deposits', onclick: () => { depositFilter = 'all'; } }, 'الإيداعات'),
    ),
  ));

  panel.replaceChildren(
    el('div', { class: 'row wrap' },
      el('label', { class: 'small muted', for: filterSel.id }, 'الحالة:'),
      filterSel,
      searchInput,
    ),
    el('p', { class: 'muted small', style: 'margin:0' }, `${fmtNumber(customers.length)} عميل • ${fmtNumber(visible.length)} ظاهر • إجمالي الأرصدة ${money(customers.reduce((s, c) => s + c.balanceCents, 0))}`),
    visible.length ? el('div', { class: 'stack' }, rows) : el('div', { class: 'empty-state' }, 'لا يوجد عملاء مطابقون للبحث أو التصفية.'),
  );

  async function setCustomerStatus(c, status) {
    const actionText = { active: c.status === 'pending' ? 'قبول وتفعيل الحساب' : 'تفعيل الحساب', rejected: 'رفض الحساب', disabled: 'إيقاف الحساب' }[status];
    openModal({
      title: actionText,
      content: () => el('div', { class: 'stack' },
        el('p', { style: 'margin:0; line-height:1.9' }, `هل تريد ${actionText} للعميل ${c.fullName || c.email}؟`),
        el('div', { class: 'row wrap' },
          el('button', { class: 'btn btn-gold', type: 'button', onclick: async () => {
            try {
              await api(`/api/admin/customers/${c.id}`, { method: 'PATCH', body: { status } });
              toast('تم تحديث حالة الحساب', 'success');
              hardReload();
            } catch (err) {
              toast(err.message, 'error');
            }
          } }, 'تأكيد'),
          el('a', { class: 'btn btn-ghost', href: '#/admin/customers', onclick: hardReload }, 'إلغاء'),
        ),
      ),
    }).open();
  }

  function openAdjustModal(c) {
    openModal({
      title: `تعديل رصيد ${c.fullName || c.email}`,
      content: (close) => {
        const amountInput = inputEl(nextId('adj-amt'), { type: 'number', step: '0.01', dir: 'ltr', placeholder: 'المبلغ بالجنيه (لبإضافة) أو بالسالب للخصم' });
        const noteInput = inputEl(nextId('adj-note'), { placeholder: 'سبب التعديل (اختياري)', maxlength: 200 });
        const errBox = el('div', { class: 'form-error', style: 'display:none' });
        const form = el('form', { class: 'form-grid', novalidate: true },
          el('div', { class: 'alert' }, `الرصيد الحالي: ${money(c.balanceCents)} — التعديل اليدوي مسجّل في سجل المعاملات باسمك.`),
          field('المبلغ (بالجنيه) *', amountInput, 'أدخل قيمة موجبة للإضافة أو سالبة للخصم، مثال: 50 أو -25.50'),
          field('ملاحظة', noteInput),
          errBox,
          el('div', { class: 'row wrap' },
            el('button', { class: 'btn btn-gold', type: 'submit' }, 'تنفيذ التعديل'),
            el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
          ),
        );
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errBox.style.display = 'none';
          const raw = String(amountInput.value || '').trim();
          if (!/^-?\d+(\.\d{1,2})?$/.test(raw) || Number(raw) === 0) {
            errBox.textContent = 'أدخل مبلغاً صحيحاً غير صفري';
            errBox.style.display = 'block';
            return;
          }
          try {
            await api(`/api/admin/customers/${c.id}/adjust`, { method: 'POST', body: { amount: raw, note: noteInput.value.trim() } });
            toast('تم تعديل الرصيد بنجاح', 'success');
            hardReload();
          } catch (err) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        });
        return form;
      },
    }).open();
  }
}

// ---------------------------------------------------------------- Deposits
async function loadDeposits(panel) {
  const data = await api('/api/admin/deposits');
  const all = data.deposits;

  const filterSel = selectEl(nextId('d-filter'), [['pending', 'بانتظار المراجعة'], ['all', 'الكل'], ...Object.entries(DEPOSIT_STATUS).map(([k, v]) => [k, v.label])], depositFilter);
  filterSel.addEventListener('change', () => {
    depositFilter = filterSel.value;
    loadDeposits(panel);
  });
  const visible = all.filter((d) => depositFilter === 'all' || d.status === depositFilter);
  const pending = all.filter((d) => d.status === 'pending');

  panel.replaceChildren(
    el('div', { class: 'row wrap' },
      el('label', { class: 'small muted', for: filterSel.id }, 'التصفية:'),
      filterSel,
    ),
    el('p', { class: 'muted small', style: 'margin:0' }, `${fmtNumber(pending.length)} طلب بانتظار المراجعة بقيمة ${money(pending.reduce((s, d) => s + d.amountCents, 0))}`),
    visible.length
      ? el('div', { class: 'stack' }, visible.map((d) => el('div', { class: 'list-item' },
          el('div', { class: 'title-row' },
            el('span', { class: 'name' }, `${d.user?.fullName || d.user?.email || 'عميل'} — ${money(d.amountCents)}`),
            depositStatusBadge(d.status),
          ),
          el('div', { class: 'meta-row' },
            el('span', { dir: 'ltr' }, d.user?.email || ''),
            el('span', {}, depositMethodLabel(d.method)),
            d.reference ? el('span', {}, `المرجع: ${d.reference}`) : null,
            el('span', {}, fmtDate(d.createdAt)),
          ),
          d.adminNote ? el('div', { class: 'small muted' }, `ملاحظة: ${d.adminNote}`) : null,
          el('div', { class: 'row wrap' },
            el('a', { class: 'btn btn-outline btn-sm', href: `/api/deposits/${d.id}/receipt`, target: '_blank', rel: 'noopener' }, 'عرض الإيصال'),
            d.status === 'pending' ? el('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => openReview(d, 'approve') }, 'موافقة وإضافة الرصيد') : null,
            d.status === 'pending' ? el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => openReview(d, 'reject') }, 'رفض الطلب') : null,
          ),
        )))
      : el('div', { class: 'empty-state' }, 'لا توجد طلبات إيداع مطابقة للتصفية.'),
  );

  function openReview(d, action) {
    const approve = action === 'approve';
    openModal({
      title: approve ? 'موافقة على الإيداع' : 'رفض طلب الإيداع',
      content: (close) => {
        const noteInput = inputEl(nextId('rv-note'), { placeholder: approve ? 'ملاحظة اختيارية' : 'سبب الرفض (اختياري)', maxlength: 200 });
        const errBox = el('div', { class: 'form-error', style: 'display:none' });
        const form = el('form', { class: 'form-grid', novalidate: true },
          el('div', { class: 'alert' },
            approve
              ? `سيتم إضافة ${money(d.amountCents)} إلى محفظة ${d.user?.email || 'العميل'} بعد موافقتك.`
              : `سيتم رفض طلب الإيداع بقيمة ${money(d.amountCents)} دون تغيير الرصيد.`),
          el('a', { class: 'btn btn-outline btn-sm', href: `/api/deposits/${d.id}/receipt`, target: '_blank', rel: 'noopener' }, 'تأكد من الإيصال أولاً — عرض الإيصال'),
          field('ملاحظة', noteInput),
          errBox,
          el('div', { class: 'row wrap' },
            el('button', { class: `btn ${approve ? 'btn-gold' : 'btn-outline'}`, type: 'submit' }, approve ? 'موافقة وإضافة الرصيد' : 'تأكيد الرفض'),
            el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
          ),
        );
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errBox.style.display = 'none';
          try {
            await api(`/api/admin/deposits/${d.id}/review`, { method: 'POST', body: { action, note: noteInput.value.trim() } });
            toast(approve ? 'تمت الموافقة وإضافة الرصيد' : 'تم رفض طلب الإيداع', 'success');
            hardReload();
          } catch (err) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        });
        return form;
      },
    }).open();
  }
}

// ---------------------------------------------------------------- Orders
async function loadOrders(panel) {
  const data = await api('/api/admin/orders');
  const all = data.orders;

  const filterSel = selectEl(nextId('o-filter'), [['open', 'المفتوحة'], ['all', 'الكل'], ...Object.entries(ORDER_STATUS).map(([k, v]) => [k, v.label])], orderFilter);
  filterSel.addEventListener('change', () => {
    orderFilter = filterSel.value;
    loadOrders(panel);
  });
  const visible = all.filter((o) => {
    if (orderFilter === 'all') return true;
    if (orderFilter === 'open') return o.status === 'pending' || o.status === 'processing';
    return o.status === orderFilter;
  });

  panel.replaceChildren(
    el('div', { class: 'row wrap' },
      el('label', { class: 'small muted', for: filterSel.id }, 'التصفية:'),
      filterSel,
    ),
    el('p', { class: 'muted small', style: 'margin:0' }, `${fmtNumber(all.filter((o) => o.status === 'pending' || o.status === 'processing').length)} طلب مفتوح من إجمالي ${fmtNumber(all.length)} طلب`),
    visible.length
      ? el('div', { class: 'stack' }, visible.map((o) => el('div', { class: 'list-item' },
          el('div', { class: 'title-row' },
            el('span', { class: 'name' }, `${o.productName} × ${fmtNumber(o.quantity)}`),
            orderStatusBadge(o.status),
          ),
          el('div', { class: 'meta-row' },
            el('span', { dir: 'ltr' }, o.user?.email || ''),
            el('span', {}, `الإجمالي: ${money(o.totalCents)}`),
            el('span', {}, fmtDate(o.createdAt)),
            o.categoryName ? el('span', {}, o.categoryName) : null,
          ),
          el('div', { class: 'account-link-box', dir: 'ltr' }, o.accountLink),
          o.adminNote ? el('div', { class: 'small muted' }, `ملاحظة: ${o.adminNote}`) : null,
          el('div', { class: 'row wrap' },
            o.status !== 'completed' && o.status !== 'cancelled' ? el('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => openStatusModal(o, 'completed') }, 'إكمال الطلب') : null,
            o.status === 'pending' ? el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => openStatusModal(o, 'processing') }, 'بدء التنفيذ') : null,
            o.status !== 'cancelled' && o.status !== 'completed' ? el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => openStatusModal(o, 'cancelled') }, 'إلغاء واسترداد المبلغ') : null,
          ),
        )))
      : el('div', { class: 'empty-state' }, 'لا توجد طلبات مطابقة للتصفية.'),
  );

  function openStatusModal(o, status) {
    const isCancel = status === 'cancelled';
    openModal({
      title: isCancel ? 'إلغاء الطلب واسترداد المبلغ' : status === 'completed' ? 'إكمال الطلب' : 'بدء تنفيذ الطلب',
      content: (close) => {
        const noteInput = inputEl(nextId('os-note'), { placeholder: 'ملاحظة للعميل (اختيارية)', maxlength: 200 });
        const errBox = el('div', { class: 'form-error', style: 'display:none' });
        const form = el('form', { class: 'form-grid', novalidate: true },
          el('div', { class: isCancel ? 'alert danger' : 'alert' },
            isCancel
              ? `سيتم إلغاء الطلب وإعادة ${money(o.totalCents)} إلى محفظة ${o.user?.email || 'العميل'} تلقائياً.`
              : status === 'completed'
                ? 'سيتم وضع علامة «مكتمل» على الطلب. تأكد من تنفيذ الخدمة للعميل أولاً.'
                : 'سيتم إعلام العميل أن الطلب قيد التنفيذ.'),
          el('div', { class: 'small' }, el('b', {}, 'المنتج: '), o.productName, ` — الكمية: ${fmtNumber(o.quantity)} — الإجمالي: ${money(o.totalCents)}`),
          el('div', { class: 'small muted', dir: 'ltr' }, o.accountLink),
          field('ملاحظة', noteInput),
          errBox,
          el('div', { class: 'row wrap' },
            el('button', { class: `btn ${isCancel ? 'btn-outline' : 'btn-gold'}`, type: 'submit' }, isCancel ? 'تأكيد الإلغاء والاسترداد' : 'تأكيد'),
            el('button', { class: 'btn btn-ghost', type: 'button', onclick: close }, 'إلغاء'),
          ),
        );
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errBox.style.display = 'none';
          try {
            await api(`/api/admin/orders/${o.id}/status`, { method: 'POST', body: { status, note: noteInput.value.trim() } });
            toast('تم تحديث حالة الطلب', 'success');
            hardReload();
          } catch (err) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        });
        return form;
      },
    }).open();
  }
}

// ---------------------------------------------------------------- Transactions
async function loadTransactions(panel) {
  const data = await api('/api/admin/transactions');
  const txs = data.transactions;

  panel.replaceChildren(
    el('p', { class: 'muted small', style: 'margin:0' }, `${fmtNumber(txs.length)} معاملة — تشمل الإيداعات المعتمدة، المشتريات، الاستردادات، والتعديلات اليدوية.`),
    txs.length
      ? el('div', { class: 'stack' }, txs.map((tx) => el('div', { class: 'list-item' },
          el('div', { class: 'title-row' },
            el('span', { class: 'name' }, `${TX_TYPES[tx.type] || tx.type} — ${tx.user?.email || '—'}`),
            el('span', { class: `tx-amount ${tx.amountCents >= 0 ? 'positive' : 'negative'}` }, `${tx.amountCents >= 0 ? '+' : ''}${money(tx.amountCents)}`),
          ),
          el('div', { class: 'meta-row' },
            el('span', {}, fmtDate(tx.createdAt)),
            el('span', {}, `الرصيد بعد: ${money(tx.balanceAfterCents)}`),
            tx.note ? el('span', {}, tx.note) : null,
          ),
        )))
      : el('div', { class: 'empty-state' }, 'لا توجد معاملات بعد.'),
  );
}
