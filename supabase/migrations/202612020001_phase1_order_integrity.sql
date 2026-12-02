begin;

-- Order role matrix: active owner, admin, and staff accounts retain the same
-- order read, status-transition, and delivery-fee capabilities they have today.
-- All three roles lose direct table writes/deletes. Inactive or non-admin users
-- have no order access. Distinct role privileges require an owner-approved policy.

-- Keep database access read-only for authenticated administrators. Mutations
-- must pass through the validated RPCs below or the server-only checkout RPC.
revoke all on table public.orders, public.order_items, public.order_status_history
  from public, anon, authenticated, service_role;
grant select on table public.orders, public.order_items, public.order_status_history
  to authenticated;
revoke update on table public.product_variants from service_role;

drop policy if exists "Administrators manage orders" on public.orders;
drop policy if exists "Administrators read orders" on public.orders;
create policy "Administrators read orders"
  on public.orders for select to authenticated
  using ((select private.is_store_admin()));

drop policy if exists "Administrators manage order items" on public.order_items;
drop policy if exists "Administrators read order items" on public.order_items;
create policy "Administrators read order items"
  on public.order_items for select to authenticated
  using ((select private.is_store_admin()));

drop policy if exists "Administrators manage order history" on public.order_status_history;
drop policy if exists "Administrators read order history" on public.order_status_history;
create policy "Administrators read order history"
  on public.order_status_history for select to authenticated
  using ((select private.is_store_admin()));

-- Keep the existing checkout implementation as a private core. Its former
-- service-role entry points below remain available as wrappers, while direct
-- callers can no longer execute the table-writing core or mutate its tables.
alter function public.place_customer_order(uuid, text, text, text, text, jsonb, text)
  rename to place_customer_order_core;
alter function public.place_customer_order_core(uuid, text, text, text, text, jsonb, text)
  set schema private;
revoke all on function private.place_customer_order_core(uuid, text, text, text, text, jsonb, text)
  from public, anon, authenticated, service_role;

alter table private.checkout_requests
  add column if not exists request_hash text;

do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'checkout_requests_request_hash_check'
      and conrelid = 'private.checkout_requests'::pg_catalog.regclass
  ) then
    alter table private.checkout_requests
      add constraint checkout_requests_request_hash_check
      check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$');
  end if;
end;
$migration$;

revoke all on table private.checkout_requests from public, anon, authenticated, service_role;

create or replace function public.place_customer_order_with_fingerprint(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_delivery_instructions text,
  p_items jsonb,
  p_fulfillment_method text,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_existing record;
  v_order_result jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Checkout service access is required.';
  end if;
  if p_request_id is null
    or (p_request_hash is not null and p_request_hash !~ '^[0-9a-f]{64}$') then
    raise exception using errcode = '22023', message = 'Checkout request fingerprint is invalid.';
  end if;

  -- Serialize both the fingerprint check and order creation for this request.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 1));
  select request_row.request_hash, order_row.id, order_row.order_number,
         order_row.subtotal, order_row.delivery_fee, order_row.total,
         order_row.status, order_row.delivery_fee_confirmed, order_row.fulfillment_method
  into v_existing
  from private.checkout_requests as request_row
  join public.orders as order_row on order_row.id = request_row.order_id
  where request_row.request_id = p_request_id;

  if found then
    if v_existing.request_hash is not null
      and p_request_hash is not null
      and v_existing.request_hash <> p_request_hash then
      raise exception using errcode = '22023',
        message = 'An order already exists for this checkout request, but its details differ. Contact the store before placing another order.';
    end if;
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

  v_order_result := private.place_customer_order_core(
    p_request_id,
    p_customer_name,
    p_customer_phone,
    p_delivery_address,
    p_delivery_instructions,
    p_items,
    p_fulfillment_method
  );

  update private.checkout_requests
  set request_hash = p_request_hash
  where request_id = p_request_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'Checkout could not record its idempotency fingerprint.';
  end if;

  return v_order_result;
end;
$function$;

revoke all on function public.place_customer_order_with_fingerprint(uuid, text, text, text, text, jsonb, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.place_customer_order_with_fingerprint(uuid, text, text, text, text, jsonb, text, text)
  to service_role;

-- Preserve the existing RPC signatures for an orderly Edge Function rollout.
-- New checkout calls always use the fingerprinted entry point above.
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
language sql
security invoker
set search_path = ''
as $function$
  select public.place_customer_order_with_fingerprint(
    p_request_id, p_customer_name, p_customer_phone, p_delivery_address,
    p_delivery_instructions, p_items, p_fulfillment_method, null
  );
$function$;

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
    p_request_id, p_customer_name, p_customer_phone, p_delivery_address,
    p_delivery_instructions, p_items, 'delivery'
  );
$function$;

revoke all on function public.place_customer_order(uuid, text, text, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, text, text, text, text, jsonb, text)
  to service_role;
revoke all on function public.place_customer_order(uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, text, text, text, text, jsonb)
  to service_role;

create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_expected_status text,
  p_next_status text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_current_status text;
  v_fulfillment_method text;
  v_order_number text;
  v_transition_allowed boolean := false;
  v_reservation record;
  v_stock integer;
begin
  if auth.uid() is null or not (select private.is_store_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_order_id is null
    or p_expected_status is null
    or p_next_status is null
    or p_next_status not in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')
    or pg_catalog.char_length(coalesce(p_note, '')) > 500 then
    raise exception using errcode = '22023', message = 'Choose a valid order status and note.';
  end if;

  select order_row.status, order_row.fulfillment_method, order_row.order_number
  into v_current_status, v_fulfillment_method, v_order_number
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found.';
  end if;
  if v_current_status <> p_expected_status then
    raise exception using errcode = '40001', message = 'The order changed since it was loaded. Refresh and review its current status.';
  end if;
  if v_current_status = p_next_status then
    return;
  end if;

  v_transition_allowed := case v_current_status
    when 'pending' then p_next_status in ('confirmed', 'cancelled')
    when 'confirmed' then p_next_status in ('processing', 'cancelled')
    when 'processing' then
      case v_fulfillment_method
        when 'pickup' then p_next_status in ('delivered', 'cancelled')
        else p_next_status in ('shipped', 'cancelled')
      end
    when 'shipped' then p_next_status = 'delivered'
    when 'cancelled' then p_next_status = 'pending'
    else false
  end;
  if not v_transition_allowed then
    raise exception using errcode = 'P0001', message = 'That order status transition is not allowed. Refresh and choose an available next status.';
  end if;

  if p_next_status = 'cancelled' then
    if exists (
      select 1 from public.order_items as item
      where item.order_id = p_order_id and item.variant_id is null
    ) then
      raise exception using errcode = 'P0001',
        message = 'This historical order has an unlinked variant. Cancellation is blocked so its inventory can be reconciled safely.';
    end if;

    perform pg_catalog.set_config('sal.inventory_movement_type', 'increase', true);
    perform pg_catalog.set_config(
      'sal.inventory_movement_reason',
      'Stock restored when order ' || v_order_number || ' was cancelled.',
      true
    );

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
        raise exception using errcode = 'P0001',
          message = 'An order variant no longer exists. Cancellation is blocked so inventory can be reconciled safely.';
      end if;
      if v_reservation.quantity > 2147483647::bigint - v_stock::bigint then
        raise exception using errcode = '22003', message = 'Restoring this order would exceed the supported stock quantity.';
      end if;
      update public.product_variants
      set stock = v_stock + v_reservation.quantity::integer
      where id = v_reservation.variant_id;
    end loop;
  elsif v_current_status = 'cancelled' then
    if exists (
      select 1 from public.order_items as item
      where item.order_id = p_order_id and item.variant_id is null
    ) then
      raise exception using errcode = 'P0001',
        message = 'Some order variants no longer exist, so this order cannot be reopened.';
    end if;
    perform pg_catalog.set_config('sal.inventory_movement_type', 'decrease', true);
    perform pg_catalog.set_config(
      'sal.inventory_movement_reason',
      'Stock re-reserved when order ' || v_order_number || ' was reopened.',
      true
    );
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
      set stock = v_stock - v_reservation.quantity::integer
      where id = v_reservation.variant_id;
    end loop;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;
  insert into public.order_status_history (order_id, old_status, new_status, note, changed_by)
  values (p_order_id, v_current_status, p_next_status, pg_catalog.btrim(coalesce(p_note, '')), auth.uid());
end;
$function$;

-- Keep the existing three-argument RPC working during frontend rollout. The
-- row lock is held while its current status is passed as the expected status.
create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_next_status text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_current_status text;
begin
  if auth.uid() is null or not (select private.is_store_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  select order_row.status into v_current_status
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found.';
  end if;
  perform public.admin_update_order_status(p_order_id, v_current_status, p_next_status, p_note);
end;
$function$;

revoke all on function public.admin_update_order_status(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.admin_update_order_status(uuid, text, text, text)
  to authenticated;
revoke all on function public.admin_update_order_status(uuid, text, text)
  from public, anon, service_role;
grant execute on function public.admin_update_order_status(uuid, text, text)
  to authenticated;

create or replace function public.admin_set_order_delivery_fee(
  p_order_id uuid,
  p_delivery_fee numeric,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
  v_fulfillment_method text;
begin
  if auth.uid() is null or not (select private.is_store_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_delivery_fee is null or p_delivery_fee < 0
    or pg_catalog.char_length(coalesce(p_note, '')) > 500 then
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
    p_order_id,
    v_status,
    v_status,
    coalesce(nullif(pg_catalog.btrim(p_note), ''), 'Delivery fee confirmed: NGN ' || p_delivery_fee::text),
    auth.uid()
  );
end;
$function$;

revoke all on function public.admin_set_order_delivery_fee(uuid, numeric, text)
  from public, anon, service_role;
grant execute on function public.admin_set_order_delivery_fee(uuid, numeric, text)
  to authenticated;

commit;
