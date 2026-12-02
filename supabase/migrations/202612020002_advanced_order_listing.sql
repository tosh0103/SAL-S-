begin;

-- Read-only, server-filtered order listing for authenticated active admins.
-- All values are bound function parameters; search treats wildcard characters
-- literally and date boundaries use the store's Africa/Lagos calendar day.
create or replace function public.admin_list_orders(
  p_search text default null,
  p_status text default null,
  p_fulfillment_method text default null,
  p_from_date date default null,
  p_to_date date default null,
  p_page integer default 1,
  p_page_size integer default 25
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_search text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_search, '')));
  v_status text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_status, ''))), '');
  v_fulfillment text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_fulfillment_method, ''))), '');
  v_page integer := coalesce(p_page, 1);
  v_page_size integer := coalesce(p_page_size, 25);
  v_offset bigint;
  v_result jsonb;
begin
  if not coalesce(private.is_store_admin(), false) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if v_status is not null
    and v_status not in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled') then
    raise exception using errcode = '22023', message = 'The order status filter is invalid.';
  end if;
  if v_fulfillment is not null and v_fulfillment not in ('delivery', 'pickup') then
    raise exception using errcode = '22023', message = 'The fulfilment filter is invalid.';
  end if;
  if p_from_date is not null and p_to_date is not null and p_from_date > p_to_date then
    raise exception using errcode = '22023', message = 'The start date must be on or before the end date.';
  end if;
  if v_page < 1 or v_page_size < 10 or v_page_size > 100 then
    raise exception using errcode = '22023', message = 'The order page or page size is invalid.';
  end if;
  if pg_catalog.char_length(v_search) > 200 then
    raise exception using errcode = '22023', message = 'Order search is limited to 200 characters.';
  end if;

  v_offset := (v_page::bigint - 1) * v_page_size;
  with filtered as materialized (
    select
      order_row.id,
      order_row.order_number,
      order_row.customer_name,
      order_row.customer_phone,
      order_row.fulfillment_method,
      order_row.status,
      order_row.currency,
      order_row.subtotal,
      order_row.delivery_fee,
      order_row.delivery_fee_confirmed,
      order_row.total,
      order_row.created_at
    from public.orders as order_row
    where (v_status is null or order_row.status = v_status)
      and (v_fulfillment is null or order_row.fulfillment_method = v_fulfillment)
      and (p_from_date is null or order_row.created_at >= (p_from_date::timestamp at time zone 'Africa/Lagos'))
      and (p_to_date is null or order_row.created_at < ((p_to_date + 1)::timestamp at time zone 'Africa/Lagos'))
      and (
        v_search = ''
        or pg_catalog.strpos(pg_catalog.lower(order_row.order_number), v_search) > 0
        or pg_catalog.strpos(pg_catalog.lower(order_row.customer_name), v_search) > 0
        or pg_catalog.strpos(pg_catalog.lower(order_row.customer_phone), v_search) > 0
      )
  ), page_rows as (
    select filtered.*
    from filtered
    order by filtered.created_at desc, filtered.id desc
    offset v_offset
    limit v_page_size
  ), page_json as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page_rows)
      order by page_rows.created_at desc, page_rows.id desc), '[]'::jsonb) as orders
    from page_rows
  )
  select pg_catalog.jsonb_build_object(
    'orders', page_json.orders,
    'total', (select pg_catalog.count(*) from filtered),
    'page', v_page,
    'pageSize', v_page_size
  )
  into v_result
  from page_json;

  return v_result;
end;
$function$;

revoke all on function public.admin_list_orders(text, text, text, date, date, integer, integer)
  from public, anon;
grant execute on function public.admin_list_orders(text, text, text, date, date, integer, integer)
  to authenticated;

commit;
