import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  canTransitionOrderStatus,
  getAvailableOrderStatuses,
} from '../js/admin/orderTransitions.js';
import { fingerprintOrderRequest } from '../supabase/functions/_shared/orderFingerprint.js';

const migrationPath = new URL('../supabase/migrations/202612020001_phase1_order_integrity.sql', import.meta.url);
const listingMigrationPath = new URL('../supabase/migrations/202612020002_advanced_order_listing.sql', import.meta.url);

test('order transitions preserve the six statuses and prevent unsafe fulfillment reversals', () => {
  assert.deepEqual(getAvailableOrderStatuses({ status: 'pending' }), ['pending', 'confirmed', 'cancelled']);
  assert.deepEqual(getAvailableOrderStatuses({ status: 'processing', fulfillment_method: 'delivery' }), ['processing', 'shipped', 'cancelled']);
  assert.deepEqual(getAvailableOrderStatuses({ status: 'processing', fulfillment_method: 'pickup' }), ['processing', 'delivered', 'cancelled']);
  assert.deepEqual(getAvailableOrderStatuses({ status: 'shipped' }), ['shipped', 'delivered']);
  assert.deepEqual(getAvailableOrderStatuses({ status: 'delivered' }), ['delivered']);
  assert.deepEqual(getAvailableOrderStatuses({ status: 'cancelled' }), ['cancelled', 'pending']);

  assert.equal(canTransitionOrderStatus({ status: 'delivered' }, 'cancelled'), false);
  assert.equal(canTransitionOrderStatus({ status: 'shipped' }, 'cancelled'), false);
  assert.equal(canTransitionOrderStatus({ status: 'processing', fulfillment_method: 'pickup' }, 'shipped'), false);
  assert.equal(canTransitionOrderStatus({ status: 'processing', fulfillment_method: 'delivery' }, 'delivered'), false);
  assert.equal(canTransitionOrderStatus({ status: 'cancelled' }, 'pending'), true);
});

test('checkout fingerprints normalize item order and bind customer and fulfilment details', async () => {
  const base = {
    name: ' Ada Customer ',
    phone: ' 09123456789 ',
    address: ' 12 Market Road ',
    instructions: ' Call on arrival ',
    fulfillmentMethod: 'delivery',
    items: [
      { variantId: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB', quantity: 2 },
      { variantId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', quantity: 1 },
    ],
  };
  const original = await fingerprintOrderRequest(base);
  const reordered = await fingerprintOrderRequest({
    ...base,
    items: [...base.items].reverse().map((item) => ({ ...item, variantId: item.variantId.toLowerCase() })),
  });
  assert.equal(original, reordered);
  assert.match(original, /^[0-9a-f]{64}$/);
  assert.notEqual(original, await fingerprintOrderRequest({ ...base, address: '13 Market Road' }));
  assert.notEqual(original, await fingerprintOrderRequest({ ...base, name: 'Different customer' }));
  assert.notEqual(original, await fingerprintOrderRequest({ ...base, fulfillmentMethod: 'pickup' }));
  assert.notEqual(original, await fingerprintOrderRequest({ ...base, items: [{ ...base.items[0], quantity: 3 }, base.items[1]] }));
});

test('Phase 1 migration declares read-only order tables and checked RPC mutation paths', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /revoke all on table public\.orders, public\.order_items, public\.order_status_history\s+from public, anon, authenticated, service_role/i);
  assert.match(sql, /create policy "Administrators read order history"\s+on public\.order_status_history for select/i);
  assert.match(sql, /create or replace function public\.admin_update_order_status[\s\S]*?security definer[\s\S]*?private\.is_store_admin\(\)/i);
  assert.match(sql, /v_current_status <> p_expected_status/i);
  assert.match(sql, /when 'shipped' then p_next_status = 'delivered'/i);
  assert.match(sql, /when 'cancelled' then p_next_status = 'pending'/i);
  assert.match(sql, /place_customer_order_with_fingerprint/i);
  assert.match(sql, /checkout_requests_request_hash_check/i);
});

test('Phase 2 order listing is authorized, filtered, stable and server-paginated', async () => {
  const sql = await readFile(listingMigrationPath, 'utf8');
  const service = await readFile(new URL('../js/admin/adminService.js', import.meta.url), 'utf8');
  const adminPage = await readFile(new URL('../js/admin/admin.js', import.meta.url), 'utf8');
  assert.match(sql, /security invoker/i);
  assert.match(sql, /private\.is_store_admin\(\)/i);
  assert.match(sql, /order_row\.status = v_status/i);
  assert.match(sql, /order_row\.fulfillment_method = v_fulfillment/i);
  assert.match(sql, /p_from_date::timestamp at time zone 'Africa\/Lagos'/i);
  assert.match(sql, /p_to_date \+ 1\).*?Africa\/Lagos/i);
  assert.match(sql, /strpos\(pg_catalog\.lower\(order_row\.order_number\)/i);
  assert.match(sql, /order by filtered\.created_at desc, filtered\.id desc/i);
  assert.match(sql, /v_page_size < 10 or v_page_size > 100/i);
  assert.match(sql, /grant execute on function public\.admin_list_orders[\s\S]*?to authenticated/i);
  assert.match(service, /rpc\('admin_list_orders'/i);
  assert.match(service, /select\('id, product_name, sku, color, size, unit_price, quantity, line_total, created_at'\)/i);
  assert.match(service, /actorRole: actor\?\.role/i);
  assert.match(adminPage, /data-orders-page=/i);
  assert.match(adminPage, /data-order-status-form/i);
  assert.match(adminPage, /Payment information is not recorded in this system\./i);
  assert.match(adminPage, /confirmAdminOperation\(\{[\s\S]*?Save delivery fee/i);
});
