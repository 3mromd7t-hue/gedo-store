-- =====================================================================
-- Gedo Store — additive schema migration (safe to run on an existing project)
-- * Only CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE FUNCTION
-- * Never drops or truncates existing tables or data.
-- * Tables are prefixed `gedo_` to avoid collisions with existing tables.
-- * RLS is enabled with NO permissive policies: only the server-side service role
--   (used by the Gedo Store backend) can read or write. The browser never gets these keys.
-- Run in Supabase SQL editor or with `psql "$DATABASE_URL" -f supabase/migrations/0001_gedo_store.sql`.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- users & sessions ----------
create table if not exists public.gedo_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  full_name text not null default '',
  phone text not null default '',
  role text not null default 'customer' check (role in ('customer', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'active', 'rejected', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gedo_wallets (
  user_id uuid primary key references public.gedo_users(id) on delete cascade,
  balance_cents bigint not null default 0 check (balance_cents >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.gedo_sessions (
  token_hash text primary key,
  user_id uuid not null references public.gedo_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists gedo_sessions_user_idx on public.gedo_sessions (user_id);
create index if not exists gedo_sessions_expires_idx on public.gedo_sessions (expires_at);

-- ---------- catalog ----------
create table if not exists public.gedo_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.gedo_products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.gedo_categories(id) on delete restrict,
  name text not null,
  description text not null default '',
  image_url text not null default '',
  pricing_method text not null check (pricing_method in ('per_unit', 'per_thousand', 'per_order')),
  unit_price_cents bigint not null check (unit_price_cents > 0),
  min_quantity bigint not null default 1 check (min_quantity >= 1),
  max_quantity bigint not null default 10000000 check (max_quantity >= 1),
  requires_account_link boolean not null default true,
  account_link_label text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gedo_products_quantity_range check (max_quantity >= min_quantity)
);
create index if not exists gedo_products_category_idx on public.gedo_products (category_id);

-- ---------- deposits (manual with receipt upload) ----------
create table if not exists public.gedo_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.gedo_users(id) on delete restrict,
  amount_cents bigint not null check (amount_cents > 0),
  method text not null default '',
  reference text not null default '',
  receipt_filename text,
  receipt_content_type text,
  receipt_base64 text,
  receipt_size integer,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  reviewed_by uuid references public.gedo_users(id),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists gedo_deposits_user_idx on public.gedo_deposits (user_id, created_at desc);
create index if not exists gedo_deposits_status_idx on public.gedo_deposits (status, created_at desc);

-- ---------- orders ----------
create table if not exists public.gedo_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.gedo_users(id) on delete restrict,
  product_id uuid not null references public.gedo_products(id) on delete restrict,
  product_name text not null,
  category_name text not null default '',
  pricing_method text not null,
  unit_price_cents bigint not null,
  quantity bigint not null check (quantity >= 1),
  total_cents bigint not null check (total_cents > 0),
  account_link text not null default '',
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'cancelled')),
  admin_note text,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gedo_orders_user_idx on public.gedo_orders (user_id, created_at desc);
create index if not exists gedo_orders_status_idx on public.gedo_orders (status, created_at desc);

-- ---------- transaction ledger ----------
create table if not exists public.gedo_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.gedo_users(id) on delete restrict,
  type text not null check (type in ('deposit', 'purchase', 'refund', 'adjustment')),
  amount_cents bigint not null,
  balance_after_cents bigint not null check (balance_after_cents >= 0),
  reference uuid,
  note text not null default '',
  created_by uuid references public.gedo_users(id),
  created_at timestamptz not null default now()
);
create index if not exists gedo_transactions_user_idx on public.gedo_transactions (user_id, created_at desc);

-- ---------- Row Level Security: locked down by default ----------
alter table public.gedo_users enable row level security;
alter table public.gedo_wallets enable row level security;
alter table public.gedo_sessions enable row level security;
alter table public.gedo_categories enable row level security;
alter table public.gedo_products enable row level security;
alter table public.gedo_deposits enable row level security;
alter table public.gedo_orders enable row level security;
alter table public.gedo_transactions enable row level security;
-- No policies are created on purpose: anon/authenticated clients get zero access.
-- The Gedo Store server uses the service_role key, which bypasses RLS.

-- =====================================================================
-- RPC functions — all money changes are atomic and server-authoritative.
-- Each raises exceptions with the prefix GEDO:<code>:<arabic message>.
-- =====================================================================

create or replace function public.gedo_raise(p_code text, p_message text)
returns void language plpgsql as $$
begin
  raise exception 'GEDO:%:%', p_code, p_message using errcode = 'P0001';
end $$;

-- 1) Create customer/admin + wallet atomically
create or replace function public.gedo_create_user(
  p_email text,
  p_password_hash text,
  p_full_name text default '',
  p_phone text default '',
  p_role text default 'customer',
  p_status text default 'pending'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.gedo_users;
begin
  if p_role not in ('customer', 'admin') then
    perform public.gedo_raise('invalid_role', 'نوع الحساب غير صالح');
  end if;
  if p_status not in ('pending', 'active', 'rejected', 'disabled') then
    perform public.gedo_raise('invalid_status', 'حالة الحساب غير صالحة');
  end if;
  if exists (select 1 from public.gedo_users where email = lower(trim(p_email))) then
    perform public.gedo_raise('duplicate_email', 'هذا البريد الإلكتروني مسجل بالفعل');
  end if;
  insert into public.gedo_users (email, password_hash, full_name, phone, role, status)
  values (lower(trim(p_email)), p_password_hash, coalesce(p_full_name, ''), coalesce(p_phone, ''), p_role, p_status)
  returning * into v_user;
  insert into public.gedo_wallets (user_id, balance_cents) values (v_user.id, 0)
  on conflict (user_id) do nothing;
  return to_jsonb(v_user) || jsonb_build_object('balance_cents', 0);
exception
  when unique_violation then
    perform public.gedo_raise('duplicate_email', 'هذا البريد الإلكتروني مسجل بالفعل');
    return null;
end $$;

-- 2) Place an order: checks status, pricing, account link and balance atomically
create or replace function public.gedo_place_order(
  p_user_id uuid,
  p_product_id uuid,
  p_quantity bigint,
  p_account_link text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.gedo_users;
  v_product public.gedo_products;
  v_category public.gedo_categories;
  v_wallet public.gedo_wallets;
  v_total bigint;
  v_order public.gedo_orders;
  v_balance bigint;
begin
  select * into v_user from public.gedo_users where id = p_user_id for update;
  if not found then perform public.gedo_raise('user_not_found', 'الحساب غير موجود'); end if;
  if v_user.status <> 'active' then
    perform public.gedo_raise('account_inactive', 'الحساب غير مفعل، تواصل مع الإدارة');
  end if;

  select * into v_product from public.gedo_products where id = p_product_id;
  if not found then perform public.gedo_raise('product_not_found', 'المنتج غير موجود'); end if;
  select * into v_category from public.gedo_categories where id = v_product.category_id;
  if not v_product.is_active or v_category is null or not v_category.is_active then
    perform public.gedo_raise('product_inactive', 'هذا المنتج غير متاح حالياً');
  end if;

  if p_quantity is null or p_quantity < 1 then
    perform public.gedo_raise('invalid_quantity', 'الكمية يجب أن تكون رقماً صحيحاً أكبر من صفر');
  end if;
  if p_quantity > 10000000 then
    perform public.gedo_raise('quantity_too_large', 'الكمية أكبر من الحد المسموح');
  end if;
  if p_quantity < v_product.min_quantity then
    perform public.gedo_raise('quantity_too_small', 'الكمية أقل من الحد الأدنى لهذا المنتج');
  end if;
  if p_quantity > v_product.max_quantity then
    perform public.gedo_raise('quantity_too_large', 'الكمية أكبر من الحد الأقصى لهذا المنتج');
  end if;

  if v_product.requires_account_link and length(trim(coalesce(p_account_link, ''))) < 3 then
    perform public.gedo_raise('account_link_required', coalesce(nullif(v_product.account_link_label, ''), 'رابط/اسم الحساب') || ' مطلوب');
  end if;

  if v_product.pricing_method = 'per_unit' then
    v_total := v_product.unit_price_cents * p_quantity;
  elsif v_product.pricing_method = 'per_thousand' then
    v_total := round((v_product.unit_price_cents::numeric * p_quantity::numeric) / 1000.0)::bigint;
  elsif v_product.pricing_method = 'per_order' then
    if p_quantity <> 1 then
      perform public.gedo_raise('quantity_must_be_one', 'هذا المنتج يُطلب بكمية 1 فقط (سعر ثابت للطلب)');
    end if;
    v_total := v_product.unit_price_cents;
  else
    perform public.gedo_raise('invalid_pricing_method', 'طريقة التسعير غير مدعومة');
  end if;

  if v_total is null or v_total <= 0 then
    perform public.gedo_raise('invalid_total', 'إجمالي الطلب غير صالح');
  end if;
  if v_total > 100000000_00 then
    perform public.gedo_raise('total_too_large', 'إجمالي الطلب أكبر من الحد المسموح');
  end if;

  select * into v_wallet from public.gedo_wallets where user_id = p_user_id for update;
  if not found then
    insert into public.gedo_wallets (user_id, balance_cents) values (p_user_id, 0)
    on conflict (user_id) do nothing;
    select * into v_wallet from public.gedo_wallets where user_id = p_user_id for update;
  end if;
  if v_wallet.balance_cents < v_total then
    perform public.gedo_raise('insufficient_balance', 'رصيد المحفظة غير كافٍ لإتمام الطلب');
  end if;

  v_balance := v_wallet.balance_cents - v_total;
  update public.gedo_wallets set balance_cents = v_balance, updated_at = now() where user_id = p_user_id;

  insert into public.gedo_orders (
    user_id, product_id, product_name, category_name, pricing_method,
    unit_price_cents, quantity, total_cents, account_link, status
  ) values (
    p_user_id, v_product.id, v_product.name, v_category.name, v_product.pricing_method,
    v_product.unit_price_cents, p_quantity, v_total, coalesce(trim(p_account_link), ''), 'pending'
  ) returning * into v_order;

  insert into public.gedo_transactions (user_id, type, amount_cents, balance_after_cents, reference, note, created_by)
  values (p_user_id, 'purchase', -v_total, v_balance, v_order.id, 'شراء: ' || v_product.name || ' × ' || p_quantity::text, p_user_id);

  return jsonb_build_object('order', to_jsonb(v_order), 'balanceCents', v_balance);
end $$;

-- 3) Review a manual deposit (approve credits the wallet exactly once)
create or replace function public.gedo_review_deposit(
  p_deposit_id uuid,
  p_admin_id uuid,
  p_action text,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_deposit public.gedo_deposits;
  v_wallet public.gedo_wallets;
  v_balance bigint;
begin
  select * into v_deposit from public.gedo_deposits where id = p_deposit_id for update;
  if not found then perform public.gedo_raise('deposit_not_found', 'طلب الإيداع غير موجود'); end if;
  if v_deposit.status <> 'pending' then
    perform public.gedo_raise('deposit_not_pending', 'تمت مراجعة هذا الطلب بالفعل');
  end if;

  select * into v_wallet from public.gedo_wallets where user_id = v_deposit.user_id for update;
  if not found then
    insert into public.gedo_wallets (user_id, balance_cents) values (v_deposit.user_id, 0)
    on conflict (user_id) do nothing;
    select * into v_wallet from public.gedo_wallets where user_id = v_deposit.user_id for update;
  end if;
  v_balance := v_wallet.balance_cents;

  if p_action = 'approve' then
    v_balance := v_balance + v_deposit.amount_cents;
    update public.gedo_wallets set balance_cents = v_balance, updated_at = now() where user_id = v_deposit.user_id;
    insert into public.gedo_transactions (user_id, type, amount_cents, balance_after_cents, reference, note, created_by)
    values (v_deposit.user_id, 'deposit', v_deposit.amount_cents, v_balance, v_deposit.id, coalesce(nullif(trim(p_note), ''), 'إيداع يدوي معتمد'), p_admin_id);
    update public.gedo_deposits
      set status = 'approved', admin_note = nullif(trim(p_note), ''), reviewed_by = p_admin_id, reviewed_at = now()
      where id = v_deposit.id returning * into v_deposit;
  elsif p_action = 'reject' then
    update public.gedo_deposits
      set status = 'rejected', admin_note = nullif(trim(p_note), ''), reviewed_by = p_admin_id, reviewed_at = now()
      where id = v_deposit.id returning * into v_deposit;
  else
    perform public.gedo_raise('invalid_action', 'الإجراء غير مدعوم');
  end if;

  return jsonb_build_object('deposit', to_jsonb(v_deposit), 'balanceCents', v_balance);
end $$;

-- 4) Update order status; cancelling refunds the full total exactly once
create or replace function public.gedo_update_order_status(
  p_order_id uuid,
  p_admin_id uuid,
  p_status text,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.gedo_orders;
  v_wallet public.gedo_wallets;
  v_balance bigint;
begin
  select * into v_order from public.gedo_orders where id = p_order_id for update;
  if not found then perform public.gedo_raise('order_not_found', 'الطلب غير موجود'); end if;
  if p_status not in ('pending', 'processing', 'completed', 'cancelled') then
    perform public.gedo_raise('invalid_status', 'حالة الطلب غير صالحة');
  end if;

  select * into v_wallet from public.gedo_wallets where user_id = v_order.user_id for update;
  if not found then perform public.gedo_raise('user_not_found', 'الحساب غير موجود'); end if;
  v_balance := v_wallet.balance_cents;

  if p_status = 'cancelled' and v_order.refunded_at is null and v_order.status <> 'cancelled' then
    v_balance := v_balance + v_order.total_cents;
    update public.gedo_wallets set balance_cents = v_balance, updated_at = now() where user_id = v_order.user_id;
    insert into public.gedo_transactions (user_id, type, amount_cents, balance_after_cents, reference, note, created_by)
    values (v_order.user_id, 'refund', v_order.total_cents, v_balance, v_order.id, 'استرداد مبلغ طلب ملغي', p_admin_id);
    update public.gedo_orders
      set status = p_status, admin_note = coalesce(nullif(trim(p_note), ''), admin_note), updated_at = now(), refunded_at = now()
      where id = v_order.id returning * into v_order;
  else
    update public.gedo_orders
      set status = p_status, admin_note = coalesce(nullif(trim(p_note), ''), admin_note), updated_at = now()
      where id = v_order.id returning * into v_order;
  end if;

  return jsonb_build_object('order', to_jsonb(v_order), 'balanceCents', v_balance);
end $$;

-- 5) Manual wallet adjustment by an admin (may be negative; balance never below zero)
create or replace function public.gedo_adjust_balance(
  p_user_id uuid,
  p_admin_id uuid,
  p_amount_cents bigint,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_wallet public.gedo_wallets;
  v_balance bigint;
  v_tx public.gedo_transactions;
begin
  if p_amount_cents is null or p_amount_cents = 0 then
    perform public.gedo_raise('invalid_amount', 'المبلغ غير صالح');
  end if;
  select * into v_wallet from public.gedo_wallets where user_id = p_user_id for update;
  if not found then perform public.gedo_raise('user_not_found', 'الحساب غير موجود'); end if;
  v_balance := v_wallet.balance_cents + p_amount_cents;
  if v_balance < 0 then
    perform public.gedo_raise('insufficient_balance', 'لا يمكن أن يصبح الرصيد سالباً');
  end if;
  update public.gedo_wallets set balance_cents = v_balance, updated_at = now() where user_id = p_user_id;
  insert into public.gedo_transactions (user_id, type, amount_cents, balance_after_cents, reference, note, created_by)
  values (p_user_id, 'adjustment', p_amount_cents, v_balance, null, coalesce(nullif(trim(p_note), ''), 'تعديل رصيد يدوي من الإدارة'), p_admin_id)
  returning * into v_tx;
  return jsonb_build_object('balanceCents', v_balance, 'transaction', to_jsonb(v_tx));
end $$;

-- 6) Dashboard stats
create or replace function public.gedo_admin_stats()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'customers', (select count(*) from public.gedo_users where role = 'customer'),
    'pendingCustomers', (select count(*) from public.gedo_users where role = 'customer' and status = 'pending'),
    'pendingDeposits', (select count(*) from public.gedo_deposits where status = 'pending'),
    'pendingDepositsCents', (select coalesce(sum(amount_cents), 0) from public.gedo_deposits where status = 'pending'),
    'openOrders', (select count(*) from public.gedo_orders where status in ('pending', 'processing')),
    'totalOrders', (select count(*) from public.gedo_orders),
    'salesCents', (select coalesce(sum(total_cents), 0) from public.gedo_orders where status <> 'cancelled'),
    'walletsTotalCents', (select coalesce(sum(balance_cents), 0) from public.gedo_wallets)
  ) into v_result;
  return v_result;
end $$;

-- Only the service role may execute these SECURITY DEFINER functions.
revoke all on function public.gedo_raise(text, text) from public, anon, authenticated;
revoke all on function public.gedo_create_user(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.gedo_place_order(uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.gedo_review_deposit(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.gedo_update_order_status(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.gedo_adjust_balance(uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.gedo_admin_stats() from public, anon, authenticated;

grant execute on function public.gedo_raise(text, text) to service_role;
grant execute on function public.gedo_create_user(text, text, text, text, text, text) to service_role;
grant execute on function public.gedo_place_order(uuid, uuid, bigint, text) to service_role;
grant execute on function public.gedo_review_deposit(uuid, uuid, text, text) to service_role;
grant execute on function public.gedo_update_order_status(uuid, uuid, text, text) to service_role;
grant execute on function public.gedo_adjust_balance(uuid, uuid, bigint, text) to service_role;
grant execute on function public.gedo_admin_stats() to service_role;

grant select, insert, update, delete on public.gedo_users, public.gedo_wallets, public.gedo_sessions,
  public.gedo_categories, public.gedo_products, public.gedo_deposits, public.gedo_orders, public.gedo_transactions
  to service_role;

-- =====================================================================
-- Seed the four store categories (additive: existing rows are untouched)
-- =====================================================================
insert into public.gedo_categories (name, slug, description, sort_order, is_active) values
  ('تطبيقات', 'apps', 'اشتراكات وتطبيقات مميزة', 1, true),
  ('ألعاب', 'games', 'شدات وصناديق وعروض ألعاب', 2, true),
  ('متابعين السوشيال ميديا', 'social-media', 'متابعين، إعجابات، ومشاهدات', 3, true),
  ('خدمات أخرى', 'other-services', 'خدمات رقمية متنوعة', 4, true)
on conflict (slug) do nothing;
