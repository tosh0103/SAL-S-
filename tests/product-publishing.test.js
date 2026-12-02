import assert from 'node:assert/strict';
import test from 'node:test';
import './order-management.test.js';
import {
  bulkChangeProductsCategory,
  bulkDeleteProducts,
  bulkSetProductsActive,
  saveProduct,
  updateInventory,
} from '../js/admin/adminService.js';
import {
  colorSelectionFromName,
  colorSelectionFromPicker,
  detectColorHex,
  initialColorSelection,
} from '../js/admin/colorDetection.js';
import {
  generateVariantSku,
  isGeneratedVariantSku,
  uniqueVariantSku,
} from '../js/admin/skuGenerator.js';
import { getProducts } from '../js/services/productService.js';
import {
  filterInventoryByStockStatus,
  prepareInventoryAdjustment,
  summarizeInventory,
  summarizeInventoryMovements,
} from '../js/admin/inventoryLogic.js';
import {
  clearProductSelection,
  getVisibleProductSelection,
  setProductSelected,
  setVisibleProductsSelected,
} from '../js/admin/productSelection.js';

class MemoryQuery {
  constructor(database, table) {
    this.database = database;
    this.table = table;
    this.action = 'select';
    this.filters = [];
  }

  select() {
    if (this.action === 'select') this.action = 'select';
    return this;
  }

  insert(payload) {
    this.action = 'insert';
    this.payload = payload;
    return this;
  }

  update(payload) {
    this.action = 'update';
    this.payload = payload;
    return this;
  }

  upsert(payload) {
    this.action = 'upsert';
    this.payload = payload;
    return this;
  }

  eq(column, value) {
    this.filters.push([column, value]);
    return this;
  }

  order() {
    return this;
  }

  range() {
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  in(column, values) {
    this.filters.push([`in:${column}`, values]);
    return this;
  }

  single() {
    return Promise.resolve(this.execute(true));
  }

  then(resolve, reject) {
    return Promise.resolve(this.execute()).then(resolve, reject);
  }

  execute(single = false) {
    const { database, table, action, filters } = this;
    const matches = (row) => filters.every(([column, value]) => {
      if (column.startsWith('in:')) return value.includes(row[column.slice(3)]);
      return row[column] === value;
    });
    if (table === 'products' && action === 'insert') {
      const id = `product-${database.products.length + 1}`;
      const record = {
        ...this.payload,
        id,
        created_at: '2026-11-19T00:00:00.000Z',
      };
      database.products.push(record);
      return { data: single ? { id } : [record], error: null };
    }
    if (table === 'products' && action === 'update') {
      const row = database.products.find(matches);
      if (row && database.failProductUpdates.has(row.id)) return { data: null, error: { message: 'product update failed' } };
      if (row) Object.assign(row, this.payload);
      return { data: single && row ? { id: row.id } : row ? [row] : [], error: null };
    }
    if (table === 'products' && action === 'delete') {
      const rows = database.products.filter(matches);
      if (rows.some((row) => database.orderItems.some((item) => item.product_id === row.id
        || database.variants.some((variant) => variant.product_id === row.id && item.variant_id === variant.id)))) {
        return { data: null, error: { code: '23503', message: 'order item reference prevents deletion' } };
      }
      const removedIds = new Set(rows.map((row) => row.id));
      database.products = database.products.filter((row) => !removedIds.has(row.id));
      database.variants = database.variants.filter((row) => !removedIds.has(row.product_id));
      database.productImages = database.productImages.filter((row) => !removedIds.has(row.product_id));
      return { data: rows.map((row) => ({ id: row.id })), error: null };
    }
    if (table === 'product_variants' && action === 'upsert') {
      if (database.failVariantWrites) return { data: null, error: { message: 'variant write failed' } };
      for (const variant of this.payload) {
        database.variants.push({ ...variant, id: `variant-${database.variants.length + 1}` });
      }
      return { data: null, error: null };
    }
    if (table === 'product_variants' && action === 'update') {
      const row = database.variants.find((item) => filters.every(([column, value]) => item[column] === value));
      if (row) Object.assign(row, this.payload);
      return { data: single && row ? { id: row.id } : row ? [row] : [], error: null };
    }
    if (table === 'product_variants' && action === 'delete') {
      const ids = filters.find(([column]) => column === 'in:id')?.[1] ?? [];
      database.variants = database.variants.filter((item) => !ids.includes(item.id));
      return { data: null, error: null };
    }
    if (table === 'product_variants' && action === 'select') {
      return { data: database.variants.filter(matches), error: null };
    }
    if (table === 'categories' && action === 'select') {
      return { data: database.categories.filter(matches), error: null };
    }
    if (table === 'order_items' && action === 'select') {
      return {
        data: database.orderItems.filter(matches).map((item) => ({
          ...item,
          order: { order_number: item.order_number ?? item.order?.order_number },
        })),
        error: null,
      };
    }
    if (table === 'product_images' && action === 'select') {
      return { data: database.productImages.filter(matches), error: null };
    }
    if (table === 'inventory_movements' && action === 'select') {
      return { data: database.inventoryMovements.filter(matches), error: null };
    }
    if (table === 'products' && action === 'select') {
      const rows = database.products.filter((product) => filters.every(([column, value]) => {
        if (column === 'is_active') return product.is_active === value;
        if (column === 'category.is_active') return database.category.is_active === value;
        return true;
      })).map((product) => ({
        ...product,
        category: database.category,
        product_images: [],
        product_variants: database.variants.filter((variant) => variant.product_id === product.id && variant.is_active),
      }));
      return { data: rows, error: null };
    }
    return { data: [], error: null };
  }
}

function createMemorySupabase() {
  const database = {
    category: { id: 'category-1', name: 'Ready to Wear', slug: 'ready-to-wear', is_active: true },
    products: [],
    variants: [],
    categories: [{ id: 'category-1', is_active: true }, { id: 'category-2', is_active: true }, { id: 'category-hidden', is_active: false }],
    productImages: [],
    orderItems: [],
    inventoryMovements: [],
    failProductUpdates: new Set(),
    failVariantWrites: false,
    storage: { from() { return { remove: async () => ({ error: null }) }; } },
    from(table) { return new MemoryQuery(this, table); },
  };
  return database;
}

function productInput({ name, slug, isActive, variants }) {
  return {
    categoryId: 'category-1',
    name,
    slug,
    price: '12500',
    compareAtPrice: '',
    description: 'A test product.',
    details: '',
    featured: false,
    newArrival: false,
    isActive,
    variants,
    imageFiles: [],
    removeImageIds: [],
  };
}

test('admin publish writes Active and Draft states that the storefront query respects', async () => {
  const database = createMemorySupabase();
  const variants = [{
    color: 'Black',
    colorHex: '#000000',
    size: 'M',
    sku: '',
    skuMode: 'automatic',
    stock: '4',
    isActive: true,
  }];

  await saveProduct(productInput({ name: 'Published Piece', slug: 'published-piece', isActive: true, variants }), null, database);
  assert.equal(database.products[0].is_active, true);

  await saveProduct(productInput({ name: 'Unfinished Piece', slug: 'unfinished-piece', isActive: false, variants: [] }), null, database);
  assert.equal(database.products[1].is_active, false);

  const storefrontProducts = await getProducts(database);
  assert.deepEqual(storefrontProducts.map((product) => product.slug), ['published-piece']);
  assert.equal(storefrontProducts[0].variants[0].stock, 4);

  await saveProduct(
    productInput({ name: 'Unfinished Piece', slug: 'unfinished-piece', isActive: true, variants }),
    { id: 'product-2', product_images: [] },
    database,
  );
  assert.equal(database.products[1].is_active, true);
  const afterPublishingDraft = await getProducts(database);
  assert.deepEqual(afterPublishingDraft.map((product) => product.slug), ['published-piece', 'unfinished-piece']);

  const failedPublishDatabase = createMemorySupabase();
  failedPublishDatabase.failVariantWrites = true;
  await assert.rejects(
    saveProduct(productInput({ name: 'Partial Piece', slug: 'partial-piece', isActive: true, variants }), null, failedPublishDatabase),
    /variants could not be saved/,
  );
  assert.equal(failedPublishDatabase.products[0].is_active, false);
});

test('named colour detection handles requested names, aliases and spacing', () => {
  assert.equal(detectColorHex('Black'), '#000000');
  assert.equal(detectColorHex('  nAvY   BlUe  '), '#000080');
  assert.equal(detectColorHex('Grey'), '#808080');
  assert.equal(detectColorHex('Gray'), '#808080');
  assert.equal(detectColorHex('Wine'), '#800020');
  assert.equal(detectColorHex('Burgundy'), '#800020');
});

test('unrecognized names keep the current swatch and manual selection resumes detection on a name change', () => {
  const initial = colorSelectionFromName('Black', '#d9d0c4', 'unselected');
  assert.equal(initial.hex, '#000000');
  assert.equal(initial.mode, 'automatic');

  const manual = colorSelectionFromPicker('#12ab89');
  assert.equal(manual.hex, '#12ab89');
  assert.equal(manual.mode, 'manual');

  const unrecognized = colorSelectionFromName('Chartreuse-ish', manual.hex, manual.mode);
  assert.equal(unrecognized.hex, '#12ab89');
  assert.equal(unrecognized.mode, 'manual');
  assert.match(unrecognized.message, /manual swatch retained/);

  const changedName = colorSelectionFromName('Navy Blue', unrecognized.hex, unrecognized.mode);
  assert.equal(changedName.hex, '#000080');
  assert.equal(changedName.mode, 'automatic');
});

test('saved variant colour name and swatch survive saving and reopening a product', async () => {
  const database = createMemorySupabase();
  const variant = {
    color: 'Custom Plum',
    colorHex: '#583A72',
    size: 'M',
    sku: 'PLUM-M',
    stock: '3',
    isActive: true,
  };

  await saveProduct(productInput({
    name: 'Plum Piece',
    slug: 'plum-piece',
    isActive: true,
    variants: [variant],
  }), null, database);

  const savedVariant = database.variants[0];
  assert.equal(savedVariant.color, 'Custom Plum');
  assert.equal(savedVariant.color_hex, '#583A72');
  assert.deepEqual(initialColorSelection(savedVariant), {
    hex: '#583A72',
    mode: 'saved',
    message: 'Saved swatch: #583A72',
  });
});

test('SKU generation creates readable product, colour and size codes', () => {
  assert.equal(generateVariantSku('Nike Air Force 1', 'Black', '42'), 'NK-AF1-BLK-42');
  assert.equal(generateVariantSku('Nike Air Force 1', 'White', '40'), 'NK-AF1-WHT-40');
  assert.equal(generateVariantSku('Nike Air Force 1', 'Navy Blue', 'One Size'), 'NK-AF1-NVY-BLU-OS');
  assert.equal(generateVariantSku('Sal’s Luxury Dress', 'Olive Green', 'Adjustable'), 'SL-SLD-OLV-GRN-ADJ');
  assert.equal(isGeneratedVariantSku('NK-AF1-BLK-42-2', 'Nike Air Force 1', 'Black', '42'), true);
  assert.equal(uniqueVariantSku('NK-AF1-BLK-42', ['NK-AF1-BLK-42', 'NK-AF1-BLK-42-2']), 'NK-AF1-BLK-42-3');
});

test('multiple automatic variants save once, remain distinct, and preserve IDs and custom SKUs when edited', async () => {
  const database = createMemorySupabase();
  const productId = await saveProduct(productInput({
    name: 'Nike Air Force 1',
    slug: 'nike-air-force-1',
    isActive: true,
    variants: [
      { color: 'Black', colorHex: '#000000', size: '42', sku: '', skuMode: 'automatic', stock: '5', isActive: true },
      { color: 'White', colorHex: '#FFFFFF', size: '40', sku: '', skuMode: 'automatic', stock: '4', isActive: true },
    ],
  }), null, database);

  assert.equal(database.products.length, 1);
  assert.equal(database.variants.length, 2);
  assert.deepEqual(database.variants.map((variant) => variant.sku), ['NK-AF1-BLK-42', 'NK-AF1-WHT-40']);
  assert.notEqual(database.variants[0].sku, database.variants[1].sku);

  const [black, white] = database.variants;
  await saveProduct(productInput({
    name: 'Nike Air Force 1',
    slug: 'nike-air-force-1',
    isActive: true,
    variants: [
      { ...black, id: black.id, colorHex: black.color_hex, isActive: true, skuMode: 'automatic' },
      { ...white, id: white.id, colorHex: white.color_hex, isActive: true, skuMode: 'automatic' },
    ],
  }), { id: productId, product_images: [] }, database);
  assert.equal(database.products.length, 1);
  assert.equal(database.variants[0].sku, 'NK-AF1-BLK-42');

  await saveProduct(productInput({
    name: 'Nike Air Force 2',
    slug: 'nike-air-force-2',
    isActive: true,
    variants: [
      { ...database.variants[0], id: black.id, color: 'Red', size: '44', colorHex: database.variants[0].color_hex, sku: 'CUSTOM-RED-44', isActive: true, skuMode: 'manual' },
      { ...database.variants[1], id: white.id, colorHex: database.variants[1].color_hex, isActive: true, skuMode: 'automatic' },
    ],
  }), { id: productId, product_images: [] }, database);

  assert.equal(database.products.length, 1);
  assert.equal(database.variants.find((variant) => variant.id === black.id).sku, 'CUSTOM-RED-44');
  assert.equal(database.variants.find((variant) => variant.id === black.id).color, 'Red');
  assert.equal(database.variants.find((variant) => variant.id === white.id).sku, 'NK-AF2-WHT-40');

  await saveProduct(productInput({
    name: 'Nike Air Force 2',
    slug: 'nike-air-force-2',
    isActive: true,
    variants: [
      { ...database.variants[0], id: black.id, colorHex: database.variants[0].color_hex, sku: '', isActive: true, skuMode: 'automatic' },
      { ...database.variants[1], id: white.id, colorHex: database.variants[1].color_hex, isActive: true, skuMode: 'automatic' },
    ],
  }), { id: productId, product_images: [] }, database);
  assert.equal(database.variants.find((variant) => variant.id === black.id).sku, 'NK-AF2-RED-44');
});

test('generated SKUs take a numeric suffix and duplicate manual SKUs are rejected before saving', async () => {
  const database = createMemorySupabase();
  const firstProductId = await saveProduct(productInput({
    name: 'Nike Air Force 1',
    slug: 'nike-air-force-1',
    isActive: true,
    variants: [{ color: 'Black', colorHex: '#000000', size: '42', sku: '', skuMode: 'automatic', stock: '2', isActive: true }],
  }), null, database);
  assert.equal(firstProductId, 'product-1');

  await saveProduct(productInput({
    name: 'Nike Air Force 1',
    slug: 'nike-air-force-1-second',
    isActive: true,
    variants: [{ color: 'Black', colorHex: '#000000', size: '42', sku: '', skuMode: 'automatic', stock: '1', isActive: true }],
  }), null, database);
  assert.equal(database.variants[1].sku, 'NK-AF1-BLK-42-2');

  const productsBeforeDuplicate = database.products.length;
  await assert.rejects(saveProduct(productInput({
    name: 'Another Piece',
    slug: 'another-piece',
    isActive: true,
    variants: [
      { color: 'Blue', colorHex: '#0000FF', size: 'M', sku: 'CUSTOM-DUP', skuMode: 'manual', stock: '1', isActive: true },
      { color: 'Green', colorHex: '#008000', size: 'L', sku: 'CUSTOM-DUP', skuMode: 'manual', stock: '1', isActive: true },
    ],
  }), null, database), /already assigned to another variant/);
  assert.equal(database.products.length, productsBeforeDuplicate);

  await assert.rejects(saveProduct(productInput({
    name: 'Another Piece',
    slug: 'another-piece',
    isActive: true,
    variants: [{ color: 'Purple', colorHex: '#800080', size: 'S', sku: 'NK-AF1-BLK-42', skuMode: 'manual', stock: '1', isActive: true }],
  }), null, database), /already assigned to another variant/);
  assert.equal(database.products.length, productsBeforeDuplicate);
});

test('product selection supports individual choices, visible select all and clearing', () => {
  const selected = new Set();
  setProductSelected(selected, 'p1', true);
  assert.deepEqual([...selected], ['p1']);
  setProductSelected(selected, 'p2', true);
  assert.deepEqual([...selected], ['p1', 'p2']);

  setVisibleProductsSelected(selected, ['p1', 'p2', 'p3'], true);
  assert.deepEqual(getVisibleProductSelection(selected, ['p1', 'p2', 'p3']), {
    selectedCount: 3,
    allVisibleSelected: true,
    someVisibleSelected: false,
  });
  setVisibleProductsSelected(selected, ['p1', 'p2', 'p3'], false);
  assert.deepEqual([...selected], []);

  setVisibleProductsSelected(selected, ['hidden-product', 'visible-product'], true);
  setVisibleProductsSelected(selected, ['visible-product'], false);
  assert.deepEqual([...selected], ['hidden-product']);
  clearProductSelection(selected);
  assert.equal(selected.size, 0);
});

test('bulk activation and deactivation update storefront visibility and report partial failures', async () => {
  const database = createMemorySupabase();
  database.products = [
    { id: 'p1', category_id: 'category-1', name: 'First piece', slug: 'first-piece', is_active: false, created_at: '2026-11-20' },
    { id: 'p2', category_id: 'category-1', name: 'Second piece', slug: 'second-piece', is_active: false, created_at: '2026-11-19' },
    { id: 'p3', category_id: 'category-1', name: 'No variants', slug: 'no-variants', is_active: false, created_at: '2026-11-18' },
  ];
  database.variants = [
    { id: 'v1', product_id: 'p1', is_active: true, stock: 2 },
    { id: 'v2', product_id: 'p2', is_active: true, stock: 3 },
  ];

  const activated = await bulkSetProductsActive(['p1', 'p2', 'p3'], true, database);
  assert.deepEqual(activated.succeededIds, ['p1', 'p2']);
  assert.deepEqual(activated.failed, [{ id: 'p3', reason: 'Add an active variant before activating this product.' }]);
  assert.deepEqual((await getProducts(database)).map((product) => product.id), ['p1', 'p2']);

  database.failProductUpdates.add('p2');
  const deactivated = await bulkSetProductsActive(['p1', 'p2'], false, database);
  assert.deepEqual(deactivated.succeededIds, ['p1']);
  assert.deepEqual(deactivated.failed, [{ id: 'p2', reason: 'product update failed' }]);
  assert.deepEqual((await getProducts(database)).map((product) => product.id), ['p2']);
});

test('bulk category changes require an active category and report per-product failures', async () => {
  const database = createMemorySupabase();
  database.products = [
    { id: 'p1', category_id: 'category-1' },
    { id: 'p2', category_id: 'category-1' },
  ];
  database.failProductUpdates.add('p2');

  await assert.rejects(bulkChangeProductsCategory(['p1', 'p2'], 'category-hidden', database), /active category/);
  const result = await bulkChangeProductsCategory(['p1', 'p2'], 'category-2', database);
  assert.deepEqual(result.succeededIds, ['p1']);
  assert.deepEqual(result.failed, [{ id: 'p2', reason: 'product update failed' }]);
  assert.equal(database.products.find((product) => product.id === 'p1').category_id, 'category-2');
  assert.equal(database.products.find((product) => product.id === 'p2').category_id, 'category-1');
});

test('bulk deletion preserves order-referenced products and deletes eligible products', async () => {
  const database = createMemorySupabase();
  database.products = ['p1', 'p2', 'p3'].map((id) => ({ id, category_id: 'category-1' }));
  database.variants = [
    { id: 'v1', product_id: 'p1' },
    { id: 'v2', product_id: 'p2' },
    { id: 'v3', product_id: 'p3' },
  ];
  database.orderItems = [
    { product_id: 'p1', variant_id: 'v1', order_id: 'o1', order_number: 'SAL-ORDER-1' },
    { product_id: null, variant_id: 'v2', order_id: 'o2', order_number: 'SAL-ORDER-2' },
  ];

  const result = await bulkDeleteProducts(['p1', 'p2', 'p3'], database);
  assert.deepEqual(result.succeededIds, ['p3']);
  assert.deepEqual(result.failed.map(({ id }) => id), ['p1', 'p2']);
  assert.match(result.failed[0].reason, /SAL-ORDER-1.*Deactivate/);
  assert.match(result.failed[1].reason, /SAL-ORDER-2.*Deactivate/);
  assert.deepEqual(database.products.map((product) => product.id), ['p1', 'p2']);
  assert.deepEqual(database.variants.map((variant) => variant.product_id), ['p1', 'p2']);
  assert.equal(database.orderItems.length, 2);

  database.products.push({ id: 'p4', category_id: 'category-1' });
  database.variants.push({ id: 'v4', product_id: 'p4' });
  database.inventoryMovements.push({ id: 'movement-4', product_id: 'p4', variant_id: 'v4' });
  const inventoryProtected = await bulkDeleteProducts(['p4'], database);
  assert.deepEqual(inventoryProtected.succeededIds, []);
  assert.match(inventoryProtected.failed[0].reason, /inventory movement history/);
  assert.ok(database.products.some((product) => product.id === 'p4'));
  assert.equal(database.inventoryMovements.length, 1);

  database.products.push({ id: 'p5', category_id: 'category-1' });
  database.variants.push({ id: 'v5', product_id: 'p5', stock: 2 });
  const stockProtected = await bulkDeleteProducts(['p5'], database);
  assert.match(stockProtected.failed[0].reason, /stock on hand/);
  assert.ok(database.products.some((product) => product.id === 'p5'));
});

function createInventoryRpcClient({ authorized = true, failMovementWrite = false } = {}) {
  const database = {
    stock: 5,
    movements: [],
    calls: 0,
    async rpc(name, args) {
      this.calls += 1;
      assert.equal(name, 'admin_adjust_inventory');
      if (!authorized) return { data: null, error: { code: '42501', message: 'Administrator access is required.' } };
      if (args.p_expected_quantity !== this.stock) {
        return { data: null, error: { code: '40001', message: 'Stock changed after this page loaded.' } };
      }
      const delta = args.p_mode === 'increase' ? args.p_quantity
        : args.p_mode === 'decrease' ? -args.p_quantity
          : args.p_quantity - this.stock;
      const movement = {
        previous_quantity: this.stock,
        quantity_changed: delta,
        new_quantity: this.stock + delta,
        movement_type: args.p_movement_type,
        reason: args.p_reason,
        admin_user_id: 'admin-uuid',
      };
      if (failMovementWrite) return { data: null, error: { code: 'XX000', message: 'movement insert failed' } };
      this.stock = movement.new_quantity;
      this.movements.push(movement);
      return { data: movement, error: null };
    },
  };
  return database;
}

test('inventory increases, decreases and exact corrections update stock with movement history', async () => {
  const database = createInventoryRpcClient();
  const restock = await updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'restock', quantity: '4', reason: 'Supplier delivery received',
  }, database);
  assert.deepEqual(restock, {
    previous_quantity: 5,
    quantity_changed: 4,
    new_quantity: 9,
    movement_type: 'restock',
    reason: 'Supplier delivery received',
    admin_user_id: 'admin-uuid',
  });

  const damaged = await updateInventory('variant-1', {
    expectedQuantity: 9, adjustment: 'damaged', quantity: '3', reason: 'Three pieces were damaged',
  }, database);
  assert.equal(damaged.previous_quantity, 9);
  assert.equal(damaged.quantity_changed, -3);
  assert.equal(damaged.new_quantity, 6);

  const correction = await updateInventory('variant-1', {
    expectedQuantity: 6, adjustment: 'correction', quantity: '2', reason: 'Physical count correction',
  }, database);
  assert.equal(correction.previous_quantity, 6);
  assert.equal(correction.quantity_changed, -4);
  assert.equal(correction.new_quantity, 2);
  assert.equal(database.stock, 2);
  assert.deepEqual(database.movements.map((movement) => movement.movement_type), ['restock', 'damaged', 'correction']);
  assert.equal(database.movements.length, 3);
});

test('inventory validation prevents negative, empty-reason and no-op adjustments', async () => {
  const database = createInventoryRpcClient();
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'decrease', quantity: '6', reason: 'Too many units',
  }, database), /negative/);
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'increase', quantity: '0', reason: 'No change',
  }, database), /greater than zero/);
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'increase', quantity: '1', reason: '  ',
  }, database), /reason/);
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'correction', quantity: '', reason: 'Blank quantity',
  }, database), /whole number/);
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'correction', quantity: '5', reason: 'Same quantity',
  }, database), /matches current stock/);
  assert.equal(database.calls, 0);
  assert.equal(database.stock, 5);
  assert.equal(database.movements.length, 0);
});

test('inventory RPC authorization, stale quantities and movement failures do not partially change stock', async () => {
  const unauthorized = createInventoryRpcClient({ authorized: false });
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'increase', quantity: '2', reason: 'Restock',
  }, unauthorized), /Administrator access is required/);
  assert.equal(unauthorized.stock, 5);
  assert.equal(unauthorized.movements.length, 0);

  const stale = createInventoryRpcClient();
  stale.stock = 7;
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'increase', quantity: '2', reason: 'Restock',
  }, stale), /Stock changed/);
  assert.equal(stale.stock, 7);
  assert.equal(stale.movements.length, 0);

  const movementFailure = createInventoryRpcClient({ failMovementWrite: true });
  await assert.rejects(updateInventory('variant-1', {
    expectedQuantity: 5, adjustment: 'increase', quantity: '2', reason: 'Restock',
  }, movementFailure), /movement insert failed/);
  assert.equal(movementFailure.stock, 5);
  assert.equal(movementFailure.movements.length, 0);
});

test('low-stock, out-of-stock and movement-period summaries use recorded values only', () => {
  const inventory = [
    { product_id: 'p1', stock: 0 },
    { product_id: 'p1', stock: 2 },
    { product_id: 'p2', stock: 3 },
    { product_id: 'p2', stock: 7 },
  ];
  assert.deepEqual(summarizeInventory(inventory, 3), {
    totalUnits: 12,
    productCount: 2,
    variantCount: 4,
    lowStockCount: 2,
    outOfStockCount: 1,
    inventoryValuation: null,
  });
  assert.deepEqual(filterInventoryByStockStatus(inventory, 3, 'low-stock').map((variant) => variant.stock), [2, 3]);
  assert.deepEqual(filterInventoryByStockStatus(inventory, 3, 'out-of-stock').map((variant) => variant.stock), [0]);
  assert.equal(summarizeInventory(inventory, null).lowStockCount, null);

  const summary = summarizeInventoryMovements([
    { quantity_changed: 5, movement_type: 'restock' },
    { quantity_changed: -2, movement_type: 'damaged' },
    { quantity_changed: 1, movement_type: 'increase' },
  ]);
  assert.deepEqual(summary, { movementCount: 3, unitsAdded: 6, unitsRemoved: 2, netChange: 4, restockCount: 1 });
});

test('inventory adjustment preparation resolves each supported movement and rejects invalid input', () => {
  const exact = prepareInventoryAdjustment({ currentStock: 8, adjustment: 'correction', quantity: '3', reason: 'Cycle count' });
  assert.deepEqual(exact, {
    previousQuantity: 8,
    changedQuantity: -5,
    newQuantity: 3,
    mode: 'set',
    movementType: 'correction',
    reason: 'Cycle count',
    quantity: 3,
  });
  assert.throws(
    () => prepareInventoryAdjustment({ currentStock: 0, adjustment: 'lost', quantity: '1', reason: 'Lost item' }),
    /negative/,
  );
});
