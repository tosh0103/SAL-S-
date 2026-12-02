# Sal's luxury fashion store

Sal's is being built in phases as a single-brand fashion storefront. Phase 1 established the responsive editorial homepage. Phase 2 added a browsable catalogue, product details, a browser-persisted bag, and a checkout preview. Phase 3 added the Supabase schema and security policies, reusable client and auth modules, and database-backed catalogue reads. Phase 4 adds the protected admin dashboard. Phase 5 connects checkout to secure order requests and inventory reservation; delivery and payment are confirmed by the store after the request is placed.

## Requirements

- Node.js 20.19+ or 22.12+
- npm

## Run locally

In VS Code, open a terminal with `SAL'S` as its current folder. Install dependencies once with `npm install`, then start Vite with `npm run dev`. Open the local URL printed in the terminal, usually `http://localhost:5173/`.

Do not open `index.html` directly as a `file://` URL. Browser JavaScript modules need the Vite web server. From PowerShell:

    Set-Location "C:\Users\DELL\Desktop\Projects\SAL'S"
    npm run dev

Run `npm run build` to create the static production site in `dist/`. Run `npm run preview` to serve that build locally.

## Current contents

- `index.html`, `css/style.css`, and `js/main.js`: the responsive homepage, sticky header, accessible mobile navigation, product search, contact links, and dynamic collection/New Arrivals sections.
- `vite.config.js`: explicit HTML entry points for customer and admin pages.
- `shop.html`, `product.html`, `cart.html`, and `checkout.html`: catalogue, product details, local bag, and a checkout that creates pending order requests when Supabase is configured.
- `js/data/demoProducts.js`: fictional sample catalogue shown while Supabase is not configured.
- `js/services/` and `js/utils/`: Supabase-aware catalogue reads, browser bag logic, and shared display helpers.
- `js/supabase.js` and `js/auth.js`: publishable-key client setup and reusable administrator authentication helpers.
- `supabase/migrations/`: catalogue/admin schema, secure checkout, homepage merchandising, category image references, and fulfillment support.
- `supabase/functions/place-order/`: rate-limited Edge Function that validates checkout requests before invoking the private database order flow.
- `admin/*.html`, `css/admin.css`, and `js/admin/`: protected admin pages, shared responsive layout, login, and Supabase-backed administration.

When Supabase is not configured, the shop catalogue uses fictional preview data and checkout remains a non-persistent preview. Homepage New Arrivals never use preview merchandise: administrators select active, imaged catalogue products in the Homepage admin page. With Supabase configured, checkout sends variant IDs, quantities, and the selected fulfillment method to the Edge Function; the database rechecks active status, current prices, and stock, then creates a pending order and reserves stock in one transaction. Delivery is the default and its fee is confirmed by the store. Pickup requires no address and has a zero delivery fee. No online payment is collected. Cancelling an order restores its reserved stock; reopening it checks and reserves stock again.

## Configure Supabase

1. Create a Supabase project, then copy `.env.example` to `.env.local`.
2. Add the project URL and **publishable** key to `.env.local`. Leave both blank to stay in preview mode. If only one value is present, the catalogue reports a configuration error instead of mixing live and sample data. Restart Vite after changing environment values.
3. In the Supabase SQL Editor, run `supabase/migrations/202611170001_initial_store_schema.sql`. It creates the tables, indexes, row-level security policies, and public-read `product-images` bucket with admin-only uploads.
4. Add the real categories, products, images, and variants in the database. The migration does not seed sample catalogue data.
5. Create the first administrator in Supabase Authentication. Then run this in the SQL Editor using that user's Auth UUID:

   ```sql
   insert into public.admin_users (user_id, role, is_active)
   values ('AUTH_USER_UUID', 'owner', true)
   on conflict (user_id) do update set role = excluded.role, is_active = true;
   ```

After creating the first Auth user, add their UUID to `public.admin_users` with the bootstrap statement above. The admin sign-in checks that row, and all admin reads and writes remain subject to the database's RLS policies. The admin pages do not use or include a service-role key. Never add an administrator password or secret key to browser code, and do not commit `.env.local`.

## Enable secure checkout

1. After the initial schema migration, run `supabase/migrations/202611190001_secure_checkout.sql` in the SQL Editor. It adds the delivery-fee confirmation flag and restricted checkout/admin functions without changing existing RLS policies.
2. Deploy `supabase/functions/place-order/` as an Edge Function named `place-order`. `supabase/config.toml` disables JWT verification because guest checkout has no customer account; the function applies an IP-based rate limit and uses the project secret key only on the server. Supabase Edge Functions provide `SUPABASE_URL` and secret-key environment values at runtime. Never copy a secret key into `.env.local` or browser code.
3. In the admin dashboard, set a delivery fee on each pending order after contacting the customer. Cancelling an order restores reserved stock. No online payment is taken in this phase.

## Homepage merchandising, fulfillment, and contact details

After the initial schema and secure checkout migrations, run `supabase/migrations/202611200001_homepage_and_fulfillment.sql` in the Supabase SQL Editor. This adds a protected, ordered New Arrivals selection; a category image reference to a product in that category; and `orders.fulfillment_method`. Existing orders are marked `delivery` by the default, and their delivery addresses remain readable. The migration also makes delivery addresses nullable for future pickup orders and enforces a zero delivery fee for pickup. Deploy the updated `supabase/functions/place-order/` Edge Function after applying the migration. The migration keeps the earlier Delivery-only RPC signature available during deployment.

Use the public Vite settings in `.env.local` for the store phone, WhatsApp number, and Instagram profile URL. `VITE_STORE_WHATSAPP_NUMBER` uses international digits (`2349128114775`); `VITE_STORE_CONTACT_PHONE` is the displayed local number (`09128114775`). Leave `VITE_STORE_INSTAGRAM_URL` blank until the owner confirms the actual profile URL; the site displays the “Sal's Luxury” label and a configuration prompt in the meantime. Restart Vite after editing these settings.

In the protected admin dashboard, use **Homepage** to choose up to eight active products with uploaded images and change their order. Use **Categories → Edit** to select, preview, replace, or clear a category image from an active product in that category. If a featured or category image product is deactivated, it is hidden on the storefront; deleted products clear their category reference and are removed from New Arrivals.

## Configure WhatsApp order handoff

Add `VITE_STORE_WHATSAPP_NUMBER` to `.env.local` using the store's public WhatsApp number in international digits, with the country code and no `+`, spaces, or local leading zero (for example, enter a Nigerian destination beginning with `234`). Restart Vite after changing it and rebuild/redeploy the storefront for production. The number is public storefront configuration, not a secret. After the database confirms an order, checkout opens a prefilled WhatsApp message when the browser allows it and always provides the order reference, manual WhatsApp link, and copyable message as a fallback. Retrying the handoff does not submit another order.

The homepage still uses temporary editorial Unsplash photography and draft brand copy. Replace these with owner-approved materials before launch. Configure the real Instagram profile URL and add the final product data and brand assets before launch.
