-- Secure guest checkout and transactional order/inventory handling.
-- The browser can only call the place-order Edge Function. The underlying
-- SECURITY DEFINER functions are executable by service_role only, except for
-- the administrator status function, which verifies the active admin row.

alter table public.orders
  add column if not exists delivery_fee_confirmed boolean not null default false;

create table if not exists private.checkout_requests (
  request_id uuid primary key,
  order_id uuid not null unique references public.orders(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists private.checkout_rate_limits (
  actor_hash text primary key check (actor_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0)
);
create index if not exists checkout_rate_limits_window_idx on private.checkout_rate_limits (window_started_at);

revoke all on private.checkout_requests, private.checkout_rate_limits from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert on private.checkout_requests to service_role;
grant select, insert, update, delete on private.checkout_rate_limits to service_role;
grant select on public.categories, public.products, public.product_variants to service_role;
grant select, insert, update on public.orders to service_role;
grant select, insert on public.order_items, public.order_status_history to service_role;
grant update on public.product_variants to service_role;

create or replace function public.consume_checkout_rate_limit(p_actor_hash text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_request_count integer;
begin
  if p_actor_hash is null or p_actor_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid checkout request.';
  end if;

  delete from private.checkout_rate_limits
  where window_started_at < pg_catalog.now() - interval '1 day';

  insert into private.checkout_rate_limits as current_limit (actor_hash, window_started_at, request_count)
  values (p_actor_hash, pg_catalog.now(), 1)
  on conflict (actor_hash) do update
  set window_started_at = case
        when current_limit.window_started_at <= pg_catalog.now() - interval '15 minutes' then pg_catalog.now()
        else current_limit.window_started_at
      end,
      request_count = case
        when current_limit.window_started_at <= pg_catalog.now() - interval '15 minutes' then 1
        else current_limit.request_count + 1
      end
  returning request_count into v_request_count;

  return v_request_count <= 8;
end;
$function$;

revoke all on function public.consume_checkout_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_checkout_rate_limit(text) to service_role;

create or replace function public.place_customer_order(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_delivery_instructions text,
  p_items jsonb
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
    or pg_catalog.char_length(v_delivery_address) < 8
    or pg_catalog.char_length(v_delivery_address) > 500
    or pg_catalog.char_length(v_delivery_instructions) > 500
  then
    raise exception using errcode = '22023', message = 'Check the delivery details and try again.';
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

  -- Serialize retries that use the same idempotency key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  select order_row.id, order_row.order_number, order_row.subtotal, order_row.delivery_fee,
         order_row.total, order_row.status, order_row.delivery_fee_confirmed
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
      'deliveryFeeConfirmed', v_existing.delivery_fee_confirmed
    );
  end if;

  -- Lock inventory and catalogue rows in a stable order to prevent overselling.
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

    if not found then
      raise exception using errcode = 'P0001', message = 'Some items are no longer available in the requested quantity. Refresh your bag and try again.';
    end if;
    if v_variant.stock < v_requested.quantity then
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

  v_total := v_subtotal + v_delivery_fee;
  v_order_number := 'SAL-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12));

  insert into public.orders (
    order_number, customer_name, customer_phone, delivery_address,
    delivery_instructions, status, currency, subtotal, delivery_fee,
    delivery_fee_confirmed, total
  ) values (
    v_order_number, v_customer_name, v_customer_phone, v_delivery_address,
    v_delivery_instructions, 'pending', 'NGN', v_subtotal, v_delivery_fee,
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
  values (v_order_id, null, 'pending', 'Order received; delivery fee and payment are pending confirmation.');

  insert into private.checkout_requests (request_id, order_id)
  values (p_request_id, v_order_id);

  return pg_catalog.jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'subtotal', v_subtotal,
    'deliveryFee', v_delivery_fee,
    'total', v_total,
    'status', 'pending',
    'deliveryFeeConfirmed', false
  );
end;
$function$;

revoke all on function public.place_customer_order(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, text, text, text, text, jsonb) to service_role;

create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_next_status text,
  p_note text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_current_status text;
  v_reservation record;
  v_stock integer;
begin
  if not private.is_store_admin() then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_next_status is null
    or p_next_status not in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')
    or pg_catalog.char_length(coalesce(p_note, '')) > 500
  then
    raise exception using errcode = '22023', message = 'Choose a valid order status and note.';
  end if;

  select order_row.status into v_current_status
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found.';
  end if;
  if v_current_status = p_next_status then
    return;
  end if;

  if v_current_status <> 'cancelled' and p_next_status = 'cancelled' then
    for v_reservation in
      select item.variant_id, pg_catalog.sum(item.quantity)::bigint as quantity
      from public.order_items as item
      where item.order_id = p_order_id and item.variant_id is not null
      group by item.variant_id
      order by item.variant_id
    loop
      update public.product_variants
      set stock = stock + v_reservation.quantity::integer
      where id = v_reservation.variant_id;
    end loop;
  elsif v_current_status = 'cancelled' and p_next_status <> 'cancelled' then
    if exists (
      select 1 from public.order_items as item
      where item.order_id = p_order_id and item.variant_id is null
    ) then
      raise exception using errcode = 'P0001', message = 'Some order variants no longer exist, so this order cannot be reopened.';
    end if;
    for v_reservation in
      select item.variant_id, pg_catalog.sum(item.quantity)::bigint as quantity
      from public.order_items as item
      where item.order_id = p_order_id
      group by item.variant_id
      order by item.variant_id
    loop
      select variant.stock into v_stock
      from public.product_variants as variant
      where variant.id = v_reservation.variant_id
      for update;
      if not found then
        raise exception using errcode = 'P0001', message = 'Some order variants no longer exist, so this order cannot be reopened.';
      end if;
      if v_stock < v_reservation.quantity then
        raise exception using errcode = 'P0001', message = 'There is not enough stock to reopen this order.';
      end if;
      update public.product_variants
      set stock = stock - v_reservation.quantity::integer
      where id = v_reservation.variant_id;
    end loop;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;
  insert into public.order_status_history (order_id, old_status, new_status, note, changed_by)
  values (p_order_id, v_current_status, p_next_status, pg_catalog.btrim(coalesce(p_note, '')), auth.uid());
end;
$function$;

revoke all on function public.admin_update_order_status(uuid, text, text) from public, anon;
grant execute on function public.admin_update_order_status(uuid, text, text) to authenticated;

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
begin
  if not private.is_store_admin() then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_delivery_fee is null or p_delivery_fee < 0
    or pg_catalog.char_length(coalesce(p_note, '')) > 500
  then
    raise exception using errcode = '22023', message = 'Enter a valid delivery fee and note.';
  end if;

  select order_row.status into v_status
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found.';
  end if;
  if v_status = 'cancelled' then
    raise exception using errcode = 'P0001', message = 'A cancelled order cannot receive a delivery quote.';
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
