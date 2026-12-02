begin;

alter table public.order_items
  drop constraint if exists order_items_product_id_fkey,
  drop constraint if exists order_items_variant_id_fkey;

alter table public.order_items
  add constraint order_items_product_id_fkey
    foreign key (product_id)
    references public.products(id)
    on delete restrict,
  add constraint order_items_variant_id_fkey
    foreign key (variant_id)
    references public.product_variants(id)
    on delete restrict;

commit;
