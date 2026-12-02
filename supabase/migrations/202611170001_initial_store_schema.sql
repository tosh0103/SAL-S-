-- Sal's initial storefront schema. Apply in the Supabase SQL Editor.
-- Browser clients use only the project's publishable key. Never expose service_role.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;
grant usage on schema public to anon, authenticated;
revoke create on schema public from public, anon, authenticated;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.set_updated_at() from public;

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete restrict,
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text not null default '',
  details text[] not null default '{}',
  price numeric(12, 2) not null check (price >= 0),
  compare_at_price numeric(12, 2) check (compare_at_price is null or compare_at_price >= price),
  featured boolean not null default false,
  new_arrival boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  url text not null,
  alt_text text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  sku text unique,
  color text not null,
  color_hex text not null default '#d9d0c4' check (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  size text not null,
  stock integer not null default 0 check (stock >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, color, size)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  customer_name text not null,
  customer_phone text not null,
  delivery_address text not null,
  delivery_instructions text not null default '',
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  currency char(3) not null default 'NGN',
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  delivery_fee numeric(12, 2) not null default 0 check (delivery_fee >= 0),
  total numeric(12, 2) not null check (total = subtotal + delivery_fee),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name text not null,
  sku text,
  color text not null,
  size text not null,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total = unit_price * quantity),
  created_at timestamptz not null default now()
);

create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  old_status text check (old_status is null or old_status in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  new_status text not null check (new_status in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  note text not null default '',
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('owner', 'admin', 'staff')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.store_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text unique,
  description text not null default '',
  discount_type text not null check (discount_type in ('percent', 'fixed')),
  discount_value numeric(12, 2) not null check (discount_value > 0),
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (discount_type <> 'percent' or discount_value <= 100)
);

create table if not exists public.admin_activity_logs (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists products_category_active_idx on public.products (category_id, is_active);
create index if not exists products_created_at_idx on public.products (created_at desc);
create index if not exists product_images_product_sort_idx on public.product_images (product_id, sort_order);
create index if not exists product_variants_product_active_idx on public.product_variants (product_id, is_active);
create index if not exists product_variants_stock_idx on public.product_variants (stock) where is_active;
create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_status_created_at_idx on public.orders (status, created_at desc);
create index if not exists order_items_order_id_idx on public.order_items (order_id);
create index if not exists order_status_history_order_id_idx on public.order_status_history (order_id, created_at desc);
create index if not exists admin_activity_logs_created_at_idx on public.admin_activity_logs (created_at desc);
create index if not exists promotions_active_dates_idx on public.promotions (is_active, starts_at, ends_at);

create or replace function private.is_store_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_users as admin
    where admin.user_id = (select auth.uid())
      and admin.is_active
  );
$$;

revoke all on function private.is_store_admin() from public;
grant execute on function private.is_store_admin() to anon, authenticated;

drop trigger if exists categories_set_updated_at on public.categories;
create trigger categories_set_updated_at before update on public.categories for each row execute function private.set_updated_at();
drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at before update on public.products for each row execute function private.set_updated_at();
drop trigger if exists product_variants_set_updated_at on public.product_variants;
create trigger product_variants_set_updated_at before update on public.product_variants for each row execute function private.set_updated_at();
drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at before update on public.orders for each row execute function private.set_updated_at();
drop trigger if exists store_settings_set_updated_at on public.store_settings;
create trigger store_settings_set_updated_at before update on public.store_settings for each row execute function private.set_updated_at();
drop trigger if exists promotions_set_updated_at on public.promotions;
create trigger promotions_set_updated_at before update on public.promotions for each row execute function private.set_updated_at();

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_images enable row level security;
alter table public.product_variants enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.admin_users enable row level security;
alter table public.store_settings enable row level security;
alter table public.promotions enable row level security;
alter table public.admin_activity_logs enable row level security;

revoke all on public.categories, public.products, public.product_images, public.product_variants,
  public.orders, public.order_items, public.order_status_history, public.admin_users,
  public.store_settings, public.promotions, public.admin_activity_logs from public, anon, authenticated;

grant select on public.categories, public.products, public.product_images, public.product_variants, public.promotions to anon, authenticated;
grant select, insert, update, delete on public.categories, public.products, public.product_images,
  public.product_variants, public.orders, public.order_items, public.order_status_history,
  public.admin_users, public.store_settings, public.promotions to authenticated;
grant select, insert on public.admin_activity_logs to authenticated;

drop policy if exists "Active categories are visible" on public.categories;
create policy "Active categories are visible" on public.categories for select to anon, authenticated using (is_active or (select private.is_store_admin()));
drop policy if exists "Administrators manage categories" on public.categories;
create policy "Administrators manage categories" on public.categories for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Active products are visible" on public.products;
create policy "Active products are visible" on public.products for select to anon, authenticated using (
  (is_active and exists (select 1 from public.categories as category where category.id = category_id and category.is_active))
  or (select private.is_store_admin())
);
drop policy if exists "Administrators manage products" on public.products;
create policy "Administrators manage products" on public.products for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Images for active products are visible" on public.product_images;
create policy "Images for active products are visible" on public.product_images for select to anon, authenticated using (
  exists (select 1 from public.products as product join public.categories as category on category.id = product.category_id
    where product.id = product_id and product.is_active and category.is_active)
  or (select private.is_store_admin())
);
drop policy if exists "Administrators manage product images" on public.product_images;
create policy "Administrators manage product images" on public.product_images for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Variants for active products are visible" on public.product_variants;
create policy "Variants for active products are visible" on public.product_variants for select to anon, authenticated using (
  (is_active and exists (select 1 from public.products as product join public.categories as category on category.id = product.category_id
    where product.id = product_id and product.is_active and category.is_active))
  or (select private.is_store_admin())
);
drop policy if exists "Administrators manage product variants" on public.product_variants;
create policy "Administrators manage product variants" on public.product_variants for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Administrators manage orders" on public.orders;
create policy "Administrators manage orders" on public.orders for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));
drop policy if exists "Administrators manage order items" on public.order_items;
create policy "Administrators manage order items" on public.order_items for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));
drop policy if exists "Administrators manage order history" on public.order_status_history;
create policy "Administrators manage order history" on public.order_status_history for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Administrators can read admin records" on public.admin_users;
create policy "Administrators can read admin records" on public.admin_users for select to authenticated using (user_id = (select auth.uid()) or (select private.is_store_admin()));
drop policy if exists "Administrators manage admin records" on public.admin_users;
create policy "Administrators manage admin records" on public.admin_users for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Administrators manage store settings" on public.store_settings;
create policy "Administrators manage store settings" on public.store_settings for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Active promotions are visible" on public.promotions;
create policy "Active promotions are visible" on public.promotions for select to anon, authenticated using (
  (is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()))
  or (select private.is_store_admin())
);
drop policy if exists "Administrators manage promotions" on public.promotions;
create policy "Administrators manage promotions" on public.promotions for all to authenticated using ((select private.is_store_admin())) with check ((select private.is_store_admin()));

drop policy if exists "Administrators read activity logs" on public.admin_activity_logs;
create policy "Administrators read activity logs" on public.admin_activity_logs for select to authenticated using ((select private.is_store_admin()));
drop policy if exists "Administrators add activity logs" on public.admin_activity_logs;
create policy "Administrators add activity logs" on public.admin_activity_logs for insert to authenticated with check ((select private.is_store_admin()) and admin_user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read product images" on storage.objects;
create policy "Public can read product images" on storage.objects for select to anon, authenticated using (bucket_id = 'product-images');
drop policy if exists "Administrators upload product images" on storage.objects;
create policy "Administrators upload product images" on storage.objects for insert to authenticated with check (bucket_id = 'product-images' and (select private.is_store_admin()));
drop policy if exists "Administrators update product images" on storage.objects;
create policy "Administrators update product images" on storage.objects for update to authenticated using (bucket_id = 'product-images' and (select private.is_store_admin())) with check (bucket_id = 'product-images' and (select private.is_store_admin()));
drop policy if exists "Administrators delete product images" on storage.objects;
create policy "Administrators delete product images" on storage.objects for delete to authenticated using (bucket_id = 'product-images' and (select private.is_store_admin()));

-- Bootstrap after creating an Auth user: insert that user's UUID into admin_users
-- from the SQL Editor. Do not put an admin password or service key in this file.
