# Advanced Order Management: Phase 2

## What changed

- The Orders page calls `public.admin_list_orders` for server-side search, filters, counts, and stable pagination. Search covers the order reference, customer name, and phone.
- Status and fulfilment filters and inclusive date filters are applied in PostgreSQL. Date boundaries use the `Africa/Lagos` calendar day.
- Order items and status history load only when an administrator opens an order.
- The detail view preserves the saved item snapshots, shows delivery or pickup details, subtotal, fee and total, and explicitly says that payment information is not recorded.
- The history shows timestamps, notes, administrator role and a short user ID suffix where available. It does not expose administrator email addresses.
- Status changes and delivery fee changes use the existing protected RPCs and custom confirmation dialog. The interface continues to use only the six existing order statuses.

## Security and rollout

`202612020002_advanced_order_listing.sql` adds a read-only `SECURITY INVOKER` function. It requires the existing active-admin helper, is executable by authenticated users only, and remains subject to the order table's RLS policy. It does not add or update order data.

Apply migrations in order: first `202612020001_phase1_order_integrity.sql`, then `202612020002_advanced_order_listing.sql`. The Phase 1 migration contains the protected status and delivery-fee RPC behavior used by this interface. Deploy the frontend only after both migrations are applied. No payment provider or payment status is introduced.

## Verification limits

Automated tests check the migration's authorization, filter, date, and pagination definitions and the frontend wiring. They do not execute SQL against the live Supabase project. After deployment, verify the listing and filter behavior with an active admin account and verify that an ordinary authenticated account cannot execute the RPC or read order rows.
