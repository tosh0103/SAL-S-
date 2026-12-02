-- Homepage merchandising references existing catalogue images; fulfillment is
-- explicit on new orders while legacy orders remain Delivery by default.

alter table public.categories
  add column if not exists image_product_id uuid;

do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'categories_image_product_id_fkey'
      and conrelid = 'public.categories'::pg_catalog.regclass
  ) then
    alter table public.categories
      add constraint categories_image_product_id_fkey
      foreign key (image_product_id) references public.products(id) on delete set null;
  end if;
end;
$migration$;

create or replace function private.validate_category_image_product()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if new.image_product_id is not null and not exists (
    select 1
    from public.products as product
    where product.id = new.image_product_id
      and product.category_id = new.id
      and product.is_active
      and exists (
        select 1 from public.product_images as image
        where image.product_id = product.id
      )
  ) then
    raise exception using errcode = '22023', message = 'Choose an active product with an uploaded image from this category.';
  end if;
  return new;
end;
$function$;

drop trigger if exists categories_validate_image_product on public.categories;
create trigger categories_validate_image_product
before insert or update of image_product_id on public.categories
for each row execute function private.validate_category_image_product();

revoke all on function private.validate_category_image_product() from public;

create table if not exists public.homepage_new_arrivals (
  product_id uuid primary key references public.products(id) on delete cascade,
  sort_order integer not null check (sort_order >= 0),
  created_at timestamptz not null default now()
);

alter table public.homepage_new_arrivals enable row level security;
revoke all on public.homepage_new_arrivals from public, anon, authenticated;
grant select on public.homepage_new_arrivals to anon, authenticated;
grant insert, update, delete on public.homepage_new_arrivals to authenticated;

drop policy if exists "Active homepage arrivals are visible" on public.homepage_new_arrivals;
create policy "Active homepage arrivals are visible"
on public.homepage_new_arrivals for select to anon, authenticated
using (
  exists (
    select 1
    from public.products as product
    join public.categories as category on category.id = product.category_id
    where product.id = product_id
      and product.is_active
      and category.is_active
      and exists (
        select 1 from public.product_images as image
        where image.product_id = product.id
      )
  )
);

drop policy if exists "Administrators manage homepage arrivals" on public.homepage_new_arrivals;
create policy "Administrators manage homepage arrivals"
on public.homepage_new_arrivals for all to authenticated
using ((select private.is_store_admin()))
with check (
  (select private.is_store_admin())
  and exists (
    select 1
    from public.products as product
    join public.categories as category on category.id = product.category_id
    where product.id = product_id
      and product.is_active
      and category.is_active
      and exists (
        select 1 from public.product_images as image
        where image.product_id = product.id
      )
  )
);

create or replace function public.admin_save_homepage_new_arrivals(p_product_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_product_ids uuid[] := coalesce(p_product_ids, '{}'::uuid[]);
begin
  if not (select private.is_store_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if pg_catalog.cardinality(v_product_ids) > 8 then
    raise exception using errcode = '22023', message = 'Choose no more than eight New Arrivals.';
  end if;
  if exists (
    select selected.product_id
    from pg_catalog.unnest(v_product_ids) as selected(product_id)
    group by selected.product_id
    having pg_catalog.count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'A product can appear only once in New Arrivals.';
  end if;
  if exists (
    select 1
    from pg_catalog.unnest(v_product_ids) as selected(product_id)
    where not exists (
      select 1
      from public.products as product
      join public.categories as category on category.id = product.category_id
      where product.id = selected.product_id
        and product.is_active
        and category.is_active
        and exists (
          select 1 from public.product_images as image
          where image.product_id = product.id
        )
    )
  ) then
    raise exception using errcode = '22023', message = 'New Arrivals must use active products with uploaded images.';
  end if;

  delete from public.homepage_new_arrivals as arrival
  where not (arrival.product_id = any(v_product_ids));

  insert into public.homepage_new_arrivals (product_id, sort_order)
  select selected.product_id, (selected.position - 1)::integer
  from pg_catalog.unnest(v_product_ids) with ordinality as selected(product_id, position)
  on conflict (product_id) do update set sort_order = excluded.sort_order;
end;
$function$;

revoke all on function public.admin_save_homepage_new_arrivals(uuid[]) from public, anon, service_role;
grant execute on function public.admin_save_homepage_new_arrivals(uuid[]) to authenticated;

alter table public.orders
  add column if not exists fulfillment_method text not null default 'delivery';

alter table public.orders alter column delivery_address drop not null;

do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'orders_fulfillment_method_check'
      and conrelid = 'public.orders'::pg_catalog.regclass
  ) then
    alter table public.orders
      add constraint orders_fulfillment_method_check
      check (fulfillment_method in ('delivery', 'pickup'));
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'orders_pickup_delivery_fee_check'
      and conrelid = 'public.orders'::pg_catalog.regclass
  ) then
    alter table public.orders
      add constraint orders_pickup_delivery_fee_check
      check (fulfillment_method <> 'pickup' or delivery_fee = 0);
  end if;
end;
$migration$;

drop function if exists public.place_customer_order(uuid, text, text, text, text, jsonb);

create or replace function public.place_customer_order(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_delivery_instructions text,
  p_items jsonb,
  p_fulfillment_method text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_customer_name text := pg_catalog.btrim(coalesce(p_customer_name, ''));
  v_customer_phone text := pg_catalog.btrim(coalesce(p_customer_phone, ''));
  v_delivery_address text := pg_catalog.btrim(coalesce(p_delivery_address, ''));
  v_delivery_instructions text := pg_catalog.btrim(coalesce(p_delivery_instructions, ''));
  v_fulfillment_method text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_fulfillment_method, '')));
  v_normalized_items jsonb := '[]'::jsonb;
  v_order_lines jsonb := '[]'::jsonb;
  v_item jsonb;
  v_line jsonb;
  v_requested record;
  v_variant record;
  v_existing record;
  v_variant_id uuid;
  v_quantity bigint;
  v_order_id uuid;
  v_order_number text;
  v_subtotal numeric(12, 2) := 0;
  v_delivery_fee numeric(12, 2) := 0;
  v_total numeric(12, 2);
begin
  if p_request_id is null
    or pg_catalog.char_length(v_customer_name) < 2
    or pg_catalog.char_length(v_customer_name) > 100
    or v_customer_phone !~ '^[0-9+() -]{8,20}$'
    or pg_catalog.char_length(pg_catalog.regexp_replace(v_customer_phone, '[^0-9]', '', 'g')) < 8
    or v_fulfillment_method not in ('delivery', 'pickup')
    or (v_fulfillment_method = 'delivery' and pg_catalog.char_length(v_delivery_address) < 8)
    or pg_catalog.char_length(v_delivery_address) > 500
    or pg_catalog.char_length(v_delivery_instructions) > 500
  then
    raise exception using errcode = '22023', message = 'Check the delivery or pickup details and try again.';
  end if;

  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'Your bag could not be checked. Refresh it and try again.';
  end if;
  if pg_catalog.jsonb_array_length(p_items) < 1 or pg_catalog.jsonb_array_length(p_items) > 20 then
    raise exception using errcode = '22023', message = 'Your bag could not be checked. Refresh it and try again.';
  end if;

  for v_item in select entry.value from pg_catalog.jsonb_array_elements(p_items) as entry(value)
  loop
    if pg_catalog.jsonb_typeof(v_item) is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_item -> 'variantId') is distinct from 'string'
      or pg_catalog.jsonb_typeof(v_item -> 'quantity') is distinct from 'number'
      or (v_item ->> 'quantity') !~ '^[0-9]{1,10}$'
    then
      raise exception using errcode = '22023', message = 'Your bag could not be checked. Refresh it and try again.';
    end if;

    begin
      v_variant_id := (v_item ->> 'variantId')::uuid;
      v_quantity := (v_item ->> 'quantity')::bigint;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception using errcode = '22023', message = 'Your bag could not be checked. Refresh it and try again.';
    end;

    if v_quantity < 1 or v_quantity > 2147483647 then
      raise exception using errcode = '22023', message = 'Your bag could not be checked. Refresh it and try again.';
    end if;

    v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('variantId', v_variant_id, 'quantity', v_quantity)
    );
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  select order_row.id, order_row.order_number, order_row.subtotal, order_row.delivery_fee,
         order_row.total, order_row.status, order_row.delivery_fee_confirmed, order_row.fulfillment_method
  into v_existing
  from private.checkout_requests as request_row
  join public.orders as order_row on order_row.id = request_row.order_id
  where request_row.request_id = p_request_id;

  if found then
    return pg_catalog.jsonb_build_object(
      'orderId', v_existing.id,
      'orderNumber', v_existing.order_number,
      'subtotal', v_existing.subtotal,
      'deliveryFee', v_existing.delivery_fee,
      'total', v_existing.total,
      'status', v_existing.status,
      'fulfillmentMethod', v_existing.fulfillment_method,
      'deliveryFeeConfirmed', v_existing.delivery_fee_confirmed
    );
  end if;

  for v_requested in
    select (entry.value ->> 'variantId')::uuid as variant_id,
           pg_catalog.sum((entry.value ->> 'quantity')::bigint) as quantity
    from pg_catalog.jsonb_array_elements(v_normalized_items) as entry(value)
    group by (entry.value ->> 'variantId')::uuid
    order by (entry.value ->> 'variantId')::uuid
  loop
    select variant.id, variant.product_id, variant.sku, variant.color, variant.size,
           variant.stock, product.name as product_name, product.price
    into v_variant
    from public.product_variants as variant
    join public.products as product on product.id = variant.product_id
    join public.categories as category on category.id = product.category_id
    where variant.id = v_requested.variant_id
      and variant.is_active
      and product.is_active
      and category.is_active
    for update of variant, product, category;

    if not found or v_variant.stock < v_requested.quantity then
      raise exception using errcode = 'P0001', message = 'Some items are no longer available in the requested quantity. Refresh your bag and try again.';
    end if;

    v_subtotal := v_subtotal + (v_variant.price * v_requested.quantity);
    if v_subtotal > 9999999999.99 then
      raise exception using errcode = '22003', message = 'The order total is too large.';
    end if;

    v_order_lines := v_order_lines || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'productId', v_variant.product_id,
        'variantId', v_variant.id,
        'productName', v_variant.product_name,
        'sku', v_variant.sku,
        'color', v_variant.color,
        'size', v_variant.size,
        'unitPrice', v_variant.price,
        'quantity', v_requested.quantity,
        'lineTotal', v_variant.price * v_requested.quantity
      )
    );
  end loop;

  if v_fulfillment_method = 'pickup' then
    v_delivery_fee := 0;
  end if;
  v_total := v_subtotal + v_delivery_fee;
  v_order_number := 'SAL-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12));

  insert into public.orders (
    order_number, customer_name, customer_phone, delivery_address,
    delivery_instructions, fulfillment_method, status, currency, subtotal, delivery_fee,
    delivery_fee_confirmed, total
  ) values (
    v_order_number, v_customer_name, v_customer_phone,
    case when v_fulfillment_method = 'delivery' then v_delivery_address else null end,
    v_delivery_instructions, v_fulfillment_method, 'pending', 'NGN', v_subtotal, v_delivery_fee,
    false, v_total
  ) returning id into v_order_id;

  for v_line in select entry.value from pg_catalog.jsonb_array_elements(v_order_lines) as entry(value)
  loop
    insert into public.order_items (
      order_id, product_id, variant_id, product_name, sku, color, size,
      unit_price, quantity, line_total
    ) values (
      v_order_id,
      (v_line ->> 'productId')::uuid,
      (v_line ->> 'variantId')::uuid,
      v_line ->> 'productName',
      v_line ->> 'sku',
      v_line ->> 'color',
      v_line ->> 'size',
      (v_line ->> 'unitPrice')::numeric,
      (v_line ->> 'quantity')::integer,
      (v_line ->> 'lineTotal')::numeric
    );

    update public.product_variants
    set stock = stock - (v_line ->> 'quantity')::integer
    where id = (v_line ->> 'variantId')::uuid;
  end loop;

  insert into public.order_status_history (order_id, old_status, new_status, note)
  values (
    v_order_id, null, 'pending',
    case when v_fulfillment_method = 'pickup'
      then 'Customer pickup requested; collection details are pending confirmation.'
      else 'Order received; delivery fee and payment are pending confirmation.'
    end
  );

  insert into private.checkout_requests (request_id, order_id)
  values (p_request_id, v_order_id);

  return pg_catalog.jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'subtotal', v_subtotal,
    'deliveryFee', v_delivery_fee,
    'total', v_total,
    'status', 'pending',
    'fulfillmentMethod', v_fulfillment_method,
    'deliveryFeeConfirmed', false
  );
end;
$function$;

revoke all on function public.place_customer_order(uuid, text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, text, text, text, text, jsonb, text) to service_role;

-- Keep an already-deployed checkout function working during the SQL/Edge rollout.
-- Older callers continue to place Delivery orders through the same validation and stock checks.
create or replace function public.place_customer_order(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_delivery_instructions text,
  p_items jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select public.place_customer_order(
    p_request_id,
    p_customer_name,
    p_customer_phone,
    p_delivery_address,
    p_delivery_instructions,
    p_items,
    'delivery'
  );
$function$;

revoke all on function public.place_customer_order(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, text, text, text, text, jsonb) to service_role;

create or replace function public.admin_set_order_delivery_fee(
  p_order_id uuid,
  p_delivery_fee numeric,
  p_note text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_status text;
  v_fulfillment_method text;
begin
  if not private.is_store_admin() then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_delivery_fee is null or p_delivery_fee < 0
    or pg_catalog.char_length(coalesce(p_note, '')) > 500
  then
    raise exception using errcode = '22023', message = 'Enter a valid delivery fee and note.';
  end if;

  select order_row.status, order_row.fulfillment_method
  into v_status, v_fulfillment_method
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found.';
  end if;
  if v_status = 'cancelled' then
    raise exception using errcode = 'P0001', message = 'A cancelled order cannot receive a delivery quote.';
  end if;
  if v_fulfillment_method = 'pickup' then
    raise exception using errcode = '22023', message = 'Pickup orders cannot have a delivery fee.';
  end if;

  update public.orders
  set delivery_fee = p_delivery_fee,
      total = subtotal + p_delivery_fee,
      delivery_fee_confirmed = true
  where id = p_order_id;

  insert into public.order_status_history (order_id, old_status, new_status, note, changed_by)
  values (
    p_order_id, v_status, v_status,
    coalesce(nullif(pg_catalog.btrim(p_note), ''), 'Delivery fee confirmed: NGN ' || p_delivery_fee::text),
    auth.uid()
  );
end;
$function$;

revoke all on function public.admin_set_order_delivery_fee(uuid, numeric, text) from public, anon;
grant execute on function public.admin_set_order_delivery_fee(uuid, numeric, text) to authenticated;
