begin;

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  variant_id uuid not null references public.product_variants(id) on delete restrict,
  previous_quantity integer not null check (previous_quantity >= 0),
  quantity_changed integer not null check (quantity_changed <> 0),
  new_quantity integer not null check (new_quantity >= 0),
  movement_type text not null check (movement_type in (
    'initial_stock', 'increase', 'decrease', 'correction', 'restock', 'damaged', 'lost', 'other'
  )),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  admin_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_movements_quantity_reconciles
    check (new_quantity = previous_quantity + quantity_changed)
);

create index if not exists inventory_movements_created_at_idx
  on public.inventory_movements (created_at desc);
create index if not exists inventory_movements_product_created_idx
  on public.inventory_movements (product_id, created_at desc);
create index if not exists inventory_movements_variant_created_idx
  on public.inventory_movements (variant_id, created_at desc);

-- Establish an auditable opening balance for stock that already exists when
-- movement tracking is enabled. This does not invent pre-migration history.
insert into public.inventory_movements (
  product_id, variant_id, previous_quantity, quantity_changed,
  new_quantity, movement_type, reason
)
select
  variant.product_id,
  variant.id,
  0,
  variant.stock,
  variant.stock,
  'initial_stock',
  'Opening stock balance recorded when inventory tracking was enabled.'
from public.product_variants as variant
where variant.stock > 0
  and not exists (
    select 1
    from public.inventory_movements as movement
    where movement.variant_id = variant.id
      and movement.movement_type = 'initial_stock'
  );

alter table public.inventory_movements enable row level security;
revoke all on public.inventory_movements from public, anon, authenticated, service_role;
grant select on public.inventory_movements to authenticated;

drop policy if exists "Administrators read inventory movements" on public.inventory_movements;
create policy "Administrators read inventory movements"
  on public.inventory_movements for select to authenticated
  using ((select private.is_store_admin()));

create or replace function private.record_inventory_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_previous integer;
  v_delta integer;
  v_type text;
  v_reason text;
begin
  if tg_op = 'INSERT' then
    v_previous := 0;
    v_delta := new.stock;
    v_type := 'initial_stock';
    v_reason := 'Initial stock added when the variant was created.';
  else
    v_previous := old.stock;
    v_delta := new.stock - old.stock;
    if v_delta = 0 then
      return new;
    end if;

    v_type := nullif(pg_catalog.current_setting('sal.inventory_movement_type', true), '');
    v_reason := nullif(pg_catalog.current_setting('sal.inventory_movement_reason', true), '');
    if v_type is null or v_type not in ('increase', 'decrease', 'correction', 'restock', 'damaged', 'lost', 'other') then
      v_type := case when v_delta > 0 then 'increase' else 'decrease' end;
    end if;
    if v_reason is null then
      if auth.role() = 'service_role' then
        v_reason := 'Stock changed during order processing.';
      else
        v_reason := 'Stock changed through product administration.';
      end if;
    end if;
  end if;

  if v_delta <> 0 then
    insert into public.inventory_movements (
      product_id, variant_id, previous_quantity, quantity_changed,
      new_quantity, movement_type, reason, admin_user_id
    ) values (
      new.product_id, new.id, v_previous, v_delta,
      new.stock, v_type, v_reason, auth.uid()
    );
  end if;
  return new;
end;
$function$;
revoke all on function private.record_inventory_movement() from public, anon, authenticated, service_role;

drop trigger if exists product_variants_record_inventory_movement on public.product_variants;
create trigger product_variants_record_inventory_movement
  after insert or update of stock on public.product_variants
  for each row execute function private.record_inventory_movement();

create or replace function public.admin_adjust_inventory(
  p_variant_id uuid,
  p_expected_quantity integer,
  p_mode text,
  p_quantity integer,
  p_movement_type text,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_previous integer;
  v_delta integer;
  v_new integer;
  v_mode text := pg_catalog.lower(pg_catalog.btrim(p_mode));
  v_type text := pg_catalog.lower(pg_catalog.btrim(p_movement_type));
  v_reason text := pg_catalog.btrim(p_reason);
begin
  if auth.uid() is null or not (select private.is_store_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_variant_id is null or p_expected_quantity is null or p_quantity is null then
    raise exception using errcode = '22023', message = 'Variant and quantity values are required.';
  end if;
  if v_mode not in ('increase', 'decrease', 'set') then
    raise exception using errcode = '22023', message = 'Choose a valid stock adjustment mode.';
  end if;
  if v_type not in ('increase', 'decrease', 'correction', 'restock', 'damaged', 'lost', 'other') then
    raise exception using errcode = '22023', message = 'Choose a valid stock movement type.';
  end if;
  if pg_catalog.char_length(v_reason) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'Enter a reason of no more than 500 characters.';
  end if;
  if v_mode in ('increase', 'decrease') and p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Enter a quantity greater than zero.';
  end if;
  if v_mode = 'set' and p_quantity < 0 then
    raise exception using errcode = '22023', message = 'Stock cannot be negative.';
  end if;
  if v_mode = 'increase' and v_type not in ('increase', 'restock', 'other')
    or v_mode = 'decrease' and v_type not in ('decrease', 'damaged', 'lost', 'other')
    or v_mode = 'set' and v_type not in ('correction', 'other') then
    raise exception using errcode = '22023', message = 'Movement type does not match the adjustment.';
  end if;

  select variant.stock into v_previous
  from public.product_variants as variant
  where variant.id = p_variant_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'This product variant no longer exists.';
  end if;
  if v_previous <> p_expected_quantity then
    raise exception using errcode = '40001', message = 'Stock changed after this page loaded. Refresh inventory and review the new quantity.';
  end if;

  v_delta := case
    when v_mode = 'increase' then p_quantity
    when v_mode = 'decrease' then -p_quantity
    else p_quantity - v_previous
  end;
  v_new := v_previous + v_delta;
  if v_new < 0 then
    raise exception using errcode = '22003', message = 'This adjustment would make stock negative.';
  end if;
  if v_delta = 0 then
    raise exception using errcode = '22023', message = 'The new quantity matches the current stock; no movement was recorded.';
  end if;

  perform pg_catalog.set_config('sal.inventory_movement_type', v_type, true);
  perform pg_catalog.set_config('sal.inventory_movement_reason', v_reason, true);
  update public.product_variants
  set stock = v_new
  where id = p_variant_id;

  return pg_catalog.jsonb_build_object(
    'variant_id', p_variant_id,
    'previous_quantity', v_previous,
    'quantity_changed', v_delta,
    'new_quantity', v_new,
    'movement_type', v_type,
    'reason', v_reason
  );
end;
$function$;
revoke all on function public.admin_adjust_inventory(uuid, integer, text, integer, text, text) from public, anon, service_role;
grant execute on function public.admin_adjust_inventory(uuid, integer, text, integer, text, text) to authenticated;

commit;
