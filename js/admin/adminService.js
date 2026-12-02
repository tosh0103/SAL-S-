import { supabase, isSupabaseConfigured, supabaseConfigurationError } from '../supabase.js';
import {
  generateVariantSku,
  isGeneratedVariantSku,
  normalizeSkuForComparison,
  uniqueVariantSku,
} from './skuGenerator.js';
import { prepareInventoryAdjustment } from './inventoryLogic.js';
import { canTransitionOrderStatus, ORDER_STATUSES } from './orderTransitions.js';

export { ORDER_STATUSES };
const IMAGE_BUCKET = 'product-images';
const INVENTORY_THRESHOLD_SETTING = 'inventory.low_stock_threshold';

function requireClient() {
  if (supabaseConfigurationError) throw new Error(supabaseConfigurationError);
  if (!isSupabaseConfigured || !supabase) throw new Error('Configure Supabase before using store administration.');
}

function unwrap({ data, error }, context) {
  if (error) throw new Error(`${context}: ${error.message}`);
  return data;
}

function publicImagePath(url) {
  const marker = `/storage/v1/object/public/${IMAGE_BUCKET}/`;
  const markerIndex = String(url).indexOf(marker);
  return markerIndex < 0 ? null : decodeURIComponent(url.slice(markerIndex + marker.length));
}

export async function getDashboardSummary() {
  requireClient();
  const [categories, products, orders, soldOut, lowStockThreshold] = await Promise.all([
    supabase.from('categories').select('id', { count: 'exact', head: true }),
    supabase.from('products').select('id', { count: 'exact', head: true }),
    supabase.from('orders').select('id', { count: 'exact', head: true }),
    supabase.from('product_variants').select('id', { count: 'exact', head: true }).eq('stock', 0).eq('is_active', true),
    getInventoryLowStockThreshold(),
  ]);
  [categories, products, orders, soldOut].forEach((result, index) => unwrap(result, ['Could not count categories', 'Could not count products', 'Could not count orders', 'Could not count out-of-stock variants'][index]));
  let lowStockCount = null;
  if (lowStockThreshold !== null) {
    const result = await supabase.from('product_variants')
      .select('id', { count: 'exact', head: true })
      .gt('stock', 0)
      .lte('stock', lowStockThreshold)
      .eq('is_active', true);
    unwrap(result, 'Could not count low-stock variants');
    lowStockCount = result.count ?? 0;
  }
  return {
    categories: categories.count ?? 0,
    products: products.count ?? 0,
    orders: orders.count ?? 0,
    soldOutVariants: soldOut.count ?? 0,
    lowStockVariants: lowStockCount,
  };
}

export async function listRecentOrders(limit = 8) {
  requireClient();
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, customer_name, fulfillment_method, status, subtotal, delivery_fee, delivery_fee_confirmed, total, currency, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  return unwrap({ data, error }, 'Could not load recent orders') ?? [];
}

export async function listCategories() {
  requireClient();
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug, description, sort_order, is_active, image_product_id, category_image_product:products!categories_image_product_id_fkey(id, category_id, name, is_active, product_images(id, url, sort_order))')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });
  return unwrap({ data, error }, 'Could not load categories') ?? [];
}

export async function saveCategory(category) {
  requireClient();
  const payload = {
    name: category.name.trim(),
    slug: category.slug.trim().toLowerCase(),
    description: category.description.trim(),
    sort_order: Number.parseInt(category.sortOrder, 10) || 0,
    is_active: Boolean(category.isActive),
    image_product_id: category.imageProductId || null,
  };
  const query = category.id
    ? supabase.from('categories').update(payload).eq('id', category.id)
    : supabase.from('categories').insert(payload);
  const { data, error } = await query.select('id, name, slug').single();
  return unwrap({ data, error }, 'Could not save category');
}

export async function deleteCategory(categoryId) {
  requireClient();
  const { count, error: countError } = await supabase
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('category_id', categoryId);
  if (countError) throw new Error(`Could not check category products: ${countError.message}`);
  if (count) throw new Error('This category still has products. Move or delete those products before removing the category.');

  const { error } = await supabase.from('categories').delete().eq('id', categoryId);
  if (error) throw new Error(`Could not delete category: ${error.message}`);
}

export async function listProducts() {
  requireClient();
  const { data, error } = await supabase
    .from('products')
    .select('id, category_id, name, slug, description, details, price, compare_at_price, featured, new_arrival, is_active, created_at, category:categories!products_category_id_fkey(name, is_active), product_images(id, url, alt_text, sort_order), product_variants(id, sku, color, color_hex, size, stock, is_active)')
    .order('created_at', { ascending: false });
  return unwrap({ data, error }, 'Could not load products') ?? [];
}

function resolveAdminClient(client) {
  if (client === supabase) requireClient();
  else if (!client) throw new Error('Configure Supabase before using store administration.');
  return client;
}

function normalizeProductIds(productIds) {
  if (!Array.isArray(productIds)) throw new Error('Select at least one product.');
  const ids = [...new Set(productIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new Error('Select at least one product.');
  return ids;
}

async function updateProductsIndividually(productIds, payload, client) {
  const result = { succeededIds: [], failed: [] };
  for (const id of productIds) {
    const { data, error } = await client.from('products')
      .update(payload)
      .eq('id', id)
      .select('id');
    if (error) {
      result.failed.push({ id, reason: error.message });
    } else if (!data?.some((row) => row.id === id)) {
      result.failed.push({ id, reason: 'Product was not updated. It may have been removed or your admin access may have changed.' });
    } else {
      result.succeededIds.push(id);
    }
  }
  return result;
}

export async function bulkSetProductsActive(productIds, isActive, client = supabase) {
  client = resolveAdminClient(client);
  const ids = normalizeProductIds(productIds);
  if (typeof isActive !== 'boolean') throw new Error('Choose whether selected products should be active.');

  const result = { succeededIds: [], failed: [] };
  let eligibleIds = ids;
  if (isActive) {
    const { data: variants, error } = await client.from('product_variants')
      .select('product_id')
      .in('product_id', ids)
      .eq('is_active', true);
    if (error) throw new Error(`Could not validate product variants: ${error.message}`);
    const productsWithActiveVariants = new Set((variants ?? []).map((variant) => variant.product_id));
    eligibleIds = ids.filter((id) => {
      if (productsWithActiveVariants.has(id)) return true;
      result.failed.push({ id, reason: 'Add an active variant before activating this product.' });
      return false;
    });
  }

  if (eligibleIds.length) {
    const updates = await updateProductsIndividually(eligibleIds, { is_active: isActive }, client);
    result.succeededIds.push(...updates.succeededIds);
    result.failed.push(...updates.failed);
  }
  return result;
}

export async function bulkChangeProductsCategory(productIds, categoryId, client = supabase) {
  client = resolveAdminClient(client);
  const ids = normalizeProductIds(productIds);
  const cleanCategoryId = String(categoryId ?? '').trim();
  if (!cleanCategoryId) throw new Error('Choose an active category.');

  const { data: categories, error } = await client.from('categories')
    .select('id, is_active')
    .eq('id', cleanCategoryId);
  if (error) throw new Error(`Could not validate the selected category: ${error.message}`);
  if (!categories?.some((category) => category.id === cleanCategoryId && category.is_active)) {
    throw new Error('Choose an available active category.');
  }

  return updateProductsIndividually(ids, { category_id: cleanCategoryId }, client);
}

function getOrderNumber(item) {
  const order = Array.isArray(item.order) ? item.order[0] : item.order;
  return order?.order_number ?? null;
}

async function findProductOrderReferences(productIds, client) {
  const { data: variants, error: variantsError } = await client.from('product_variants')
    .select('id, product_id')
    .in('product_id', productIds);
  if (variantsError) throw new Error(`Could not check product variants for order history: ${variantsError.message}`);

  const productForVariant = new Map((variants ?? []).map((variant) => [variant.id, variant.product_id]));
  const orderNumbersByProduct = new Map(productIds.map((id) => [id, new Set()]));
  const orderColumns = 'product_id, variant_id, order_id, order:orders!order_items_order_id_fkey(order_number)';

  const { data: productItems, error: productItemsError } = await client.from('order_items')
    .select(orderColumns)
    .in('product_id', productIds);
  if (productItemsError) throw new Error(`Could not check historical orders: ${productItemsError.message}`);

  const variantIds = [...productForVariant.keys()];
  let variantItems = [];
  if (variantIds.length) {
    const { data, error } = await client.from('order_items')
      .select(orderColumns)
      .in('variant_id', variantIds);
    if (error) throw new Error(`Could not check historical order variants: ${error.message}`);
    variantItems = data ?? [];
  }

  for (const item of [...(productItems ?? []), ...variantItems]) {
    const referencedProductIds = new Set([
      item.product_id,
      productForVariant.get(item.variant_id),
    ].filter(Boolean));
    for (const productId of referencedProductIds) {
      const orderNumbers = orderNumbersByProduct.get(productId);
      if (orderNumbers) orderNumbers.add(getOrderNumber(item) ?? `order ${item.order_id}`);
    }
  }
  return orderNumbersByProduct;
}

function orderReferenceMessage(orderNumbers) {
  const references = [...(orderNumbers ?? [])];
  const orderText = references.length ? ` (${references.join(', ')})` : '';
  return `Referenced by historical order${references.length === 1 ? '' : 's'}${orderText}. Deactivate it instead of deleting it.`;
}

async function findProductInventoryHistory(productIds, client) {
  const { data: variants, error: variantsError } = await client.from('product_variants')
    .select('id, product_id')
    .in('product_id', productIds);
  if (variantsError) throw new Error(`Could not check inventory history references: ${variantsError.message}`);
  const productForVariant = new Map((variants ?? []).map((variant) => [variant.id, variant.product_id]));
  const movementsByProduct = new Map(productIds.map((id) => [id, new Set()]));
  const { data: directMovements, error: directError } = await client.from('inventory_movements')
    .select('id, product_id, variant_id')
    .in('product_id', productIds);
  if (directError) throw new Error(`Could not check inventory movement history: ${directError.message}`);

  let variantMovements = [];
  const variantIds = [...productForVariant.keys()];
  if (variantIds.length) {
    const { data, error } = await client.from('inventory_movements')
      .select('id, product_id, variant_id')
      .in('variant_id', variantIds);
    if (error) throw new Error(`Could not check variant movement history: ${error.message}`);
    variantMovements = data ?? [];
  }

  for (const movement of [...(directMovements ?? []), ...variantMovements]) {
    const referencedProductIds = new Set([
      movement.product_id,
      productForVariant.get(movement.variant_id),
    ].filter(Boolean));
    for (const productId of referencedProductIds) movementsByProduct.get(productId)?.add(movement.id);
  }
  return movementsByProduct;
}

function inventoryHistoryMessage() {
  return 'This product has inventory movement history. Deactivate it instead of deleting it to preserve that history.';
}

async function findProductsWithRemainingStock(productIds, client) {
  const { data, error } = await client.from('product_variants')
    .select('product_id, stock')
    .in('product_id', productIds);
  if (error) throw new Error(`Could not check remaining product stock: ${error.message}`);
  const variantsByProduct = new Map(productIds.map((id) => [id, new Set()]));
  for (const variant of data ?? []) {
    if (Number(variant.stock) > 0) variantsByProduct.get(variant.product_id)?.add(variant.product_id);
  }
  return variantsByProduct;
}

function remainingStockMessage() {
  return 'This product still has stock on hand. Adjust the quantity to zero before deleting it.';
}

export async function listHomepageNewArrivals() {
  requireClient();
  const { data, error } = await supabase
    .from('homepage_new_arrivals')
    .select('product_id, sort_order')
    .order('sort_order', { ascending: true });
  return unwrap({ data, error }, 'Could not load homepage New Arrivals') ?? [];
}

export async function saveHomepageNewArrivals(productIds) {
  requireClient();
  if (!Array.isArray(productIds) || productIds.length > 8 || new Set(productIds).size !== productIds.length) {
    throw new Error('Choose up to eight different products for New Arrivals.');
  }
  const { error } = await supabase.rpc('admin_save_homepage_new_arrivals', { p_product_ids: productIds });
  if (error) throw new Error(`Could not save homepage New Arrivals: ${error.message}`);
}

export async function getProduct(productId) {
  requireClient();
  const { data, error } = await supabase
    .from('products')
    .select('id, category_id, name, slug, description, details, price, compare_at_price, featured, new_arrival, is_active, product_images(id, url, alt_text, sort_order), product_variants(id, sku, color, color_hex, size, stock, is_active)')
    .eq('id', productId)
    .single();
  return unwrap({ data, error }, 'Could not load this product');
}

function validateImage(file) {
  const acceptedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
  if (!acceptedTypes.includes(file.type)) throw new Error(`${file.name} is not a supported image. Use JPEG, PNG, WebP, or AVIF.`);
  if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than the 10 MB upload limit.`);
}

async function uploadProductImages(productId, files, client = supabase) {
  const uploaded = [];
  try {
    for (const file of files) {
      validateImage(file);
      const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') || 'img';
      const path = `${productId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await client.storage.from(IMAGE_BUCKET).upload(path, file, {
        cacheControl: '3600',
        contentType: file.type,
        upsert: false,
      });
      if (error) throw new Error(`Could not upload ${file.name}: ${error.message}`);
      uploaded.push({ path, url: client.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl, alt_text: file.name.replace(/\.[^.]+$/, '') });
    }
    return uploaded;
  } catch (error) {
    if (uploaded.length) await client.storage.from(IMAGE_BUCKET).remove(uploaded.map((image) => image.path));
    throw error;
  }
}

async function listExistingVariants(client) {
  const pageSize = 1000;
  const variants = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from('product_variants')
      .select('id, product_id, color, size, sku')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Could not check existing SKUs: ${error.message}`);
    variants.push(...(data ?? []));
    if ((data ?? []).length < pageSize) return variants;
  }
}

function duplicateSkuMessage(sku) {
  return `SKU "${sku}" is already assigned to another variant. Choose a different SKU.`;
}

function prepareVariantSkus(productName, variants, existingVariants, existingProductId) {
  const variantsForProduct = existingProductId
    ? existingVariants.filter((item) => item.product_id === existingProductId)
    : [];
  const rowsWithCurrent = variants.map((variant) => {
    const current = variant.id
      ? variantsForProduct.find((item) => item.id === variant.id)
      : variantsForProduct.find((item) => item.color === variant.color.trim() && item.size === variant.size.trim());
    const enteredSku = String(variant.sku ?? '').trim();
    const skuMode = variant.skuMode
      ?? (enteredSku && !isGeneratedVariantSku(enteredSku, productName, variant.color, variant.size) ? 'manual' : 'automatic');
    return { variant, current, enteredSku, skuMode };
  });

  const manualSkuCounts = new Map();
  for (const row of rowsWithCurrent) {
    if (row.skuMode !== 'manual' || !row.enteredSku) continue;
    const key = normalizeSkuForComparison(row.enteredSku);
    manualSkuCounts.set(key, (manualSkuCounts.get(key) ?? 0) + 1);
  }
  const duplicatedManualSku = [...manualSkuCounts].find(([, count]) => count > 1)?.[0];
  if (duplicatedManualSku) throw new Error(duplicateSkuMessage(duplicatedManualSku));

  const assigned = new Set();
  const existingSkus = existingVariants
    .map((item) => normalizeSkuForComparison(item.sku))
    .filter(Boolean);
  const manualSkus = [...manualSkuCounts.keys()];

  return rowsWithCurrent.map(({ variant, current, enteredSku, skuMode }) => {
    const currentId = current?.id ?? null;
    const currentSkuKey = normalizeSkuForComparison(current?.sku);
    if (skuMode === 'manual') {
      if (enteredSku.length > 80) throw new Error('SKU cannot be longer than 80 characters.');
      const key = normalizeSkuForComparison(enteredSku);
      if (!key) throw new Error('Every variant needs an SKU. Enter a value or clear the field to generate one.');
      if (key) {
        const existsElsewhere = existingVariants.some((item) =>
          normalizeSkuForComparison(item.sku) === key && item.id !== currentId,
        );
        if (existsElsewhere || assigned.has(key)) throw new Error(duplicateSkuMessage(enteredSku));
        assigned.add(key);
      }
      return { ...variant, sku: enteredSku || null, skuMode };
    }

    const baseSku = generateVariantSku(productName, variant.color, variant.size);
    if (!baseSku) return { ...variant, sku: null, skuMode };

    const currentStillMatches = current?.sku
      && isGeneratedVariantSku(current.sku, productName, variant.color, variant.size)
      && !existingVariants.some((item) => item.id !== currentId
        && normalizeSkuForComparison(item.sku) === currentSkuKey)
      && !manualSkus.includes(currentSkuKey)
      && !assigned.has(currentSkuKey);
    let sku;
    if (currentStillMatches) {
      sku = String(current.sku).trim();
    } else {
      const occupied = new Set([...existingSkus, ...manualSkus, ...assigned]);
      sku = uniqueVariantSku(baseSku, occupied);
    }
    const key = normalizeSkuForComparison(sku);
    if (assigned.has(key)) throw new Error(duplicateSkuMessage(sku));
    assigned.add(key);
    return { ...variant, sku, skuMode };
  });
}

export async function saveProduct(product, existingProduct = null, client = supabase) {
  if (client === supabase) requireClient();
  else if (!client) throw new Error('Configure Supabase before using store administration.');
  (product.imageFiles ?? []).forEach(validateImage);
  const price = Number(product.price);
  const compareAtPrice = product.compareAtPrice === '' ? null : Number(product.compareAtPrice);
  const publishActive = product.isActive === true || product.isActive === 'true';
  if (!Number.isFinite(price) || price < 0) throw new Error('Enter a valid product price.');
  if (compareAtPrice !== null && (!Number.isFinite(compareAtPrice) || compareAtPrice < price)) {
    throw new Error('The compare-at price must be greater than or equal to the product price.');
  }
  if (!product.variants.length && publishActive) {
    throw new Error('Add at least one colour and size variant before publishing this product.');
  }

  const existingVariants = product.variants.length || existingProduct
    ? await listExistingVariants(client)
    : [];
  const preparedVariants = prepareVariantSkus(
    product.name,
    product.variants,
    existingVariants,
    existingProduct?.id ?? null,
  );

  const basePayload = {
    category_id: product.categoryId,
    name: product.name.trim(),
    slug: product.slug.trim().toLowerCase(),
    description: product.description.trim(),
    details: product.details.split('\n').map((line) => line.trim()).filter(Boolean),
    price,
    compare_at_price: compareAtPrice,
    featured: Boolean(product.featured),
    new_arrival: Boolean(product.newArrival),
    is_active: false,
  };
  const productQuery = existingProduct
    ? client.from('products').update(basePayload).eq('id', existingProduct.id)
    : client.from('products').insert(basePayload);
  const { data: savedProduct, error: productError } = await productQuery.select('id').single();
  if (productError) throw new Error(`Could not save product: ${productError.message}`);

  const desiredVariants = preparedVariants.map((variant) => ({
    ...(variant.id ? { id: variant.id } : {}),
    product_id: savedProduct.id,
    sku: variant.sku,
    color: variant.color.trim(),
    color_hex: variant.colorHex.trim(),
    size: variant.size.trim(),
    stock: Number.parseInt(variant.stock, 10) || 0,
    is_active: Boolean(variant.isActive),
  }));
  const existingProductVariants = existingVariants.filter((variant) => variant.product_id === savedProduct.id);
  const variantsToUpdate = desiredVariants.filter((variant) => variant.id);
  for (const variant of variantsToUpdate) {
    const { id, product_id, ...payload } = variant;
    const { data, error } = await client
      .from('product_variants')
      .update(payload)
      .eq('id', id)
      .eq('product_id', product_id)
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') throw new Error(duplicateSkuMessage(variant.sku));
      throw new Error(`Product saved, but variant ${variant.sku} could not be updated: ${error.message}`);
    }
    if (!data) throw new Error(`Variant ${variant.sku} no longer exists. Refresh the product and try again.`);
  }

  const variantsToInsert = desiredVariants.filter((variant) => !variant.id).map(({ id, ...variant }) => variant);
  if (variantsToInsert.length) {
    const { error } = await client
      .from('product_variants')
      .upsert(variantsToInsert, { onConflict: 'product_id,color,size' });
    if (error) {
      if (error.code === '23505') throw new Error('An SKU or colour and size combination is already assigned. Refresh the form and check the variants.');
      throw new Error(`Product saved, but variants could not be saved: ${error.message}`);
    }
  }

  const desiredIds = new Set(variantsToUpdate.map((variant) => variant.id));
  const desiredKeys = new Set(desiredVariants.map((variant) => `${variant.color}\u0000${variant.size}`));
  const obsoleteVariantIds = existingProductVariants
    .filter((variant) => !desiredIds.has(variant.id) && !desiredKeys.has(`${variant.color}\u0000${variant.size}`))
    .map((variant) => variant.id);
  if (obsoleteVariantIds.length) {
    const { error } = await client.from('product_variants').delete().in('id', obsoleteVariantIds);
    if (error) throw new Error(`Product and new variants saved, but removed variants could not be deleted: ${error.message}`);
  }

  const removeIds = product.removeImageIds ?? [];
  if (removeIds.length) {
    const { data: imagesToRemove, error: imageLookupError } = await client
      .from('product_images')
      .select('id, url')
      .eq('product_id', savedProduct.id)
      .in('id', removeIds);
    if (imageLookupError) throw new Error(`Product saved, but image removals could not be checked: ${imageLookupError.message}`);
    const { error: deleteImageError } = await client
      .from('product_images')
      .delete()
      .eq('product_id', savedProduct.id)
      .in('id', removeIds);
    if (deleteImageError) throw new Error(`Product saved, but selected images could not be removed: ${deleteImageError.message}`);
    const storagePaths = (imagesToRemove ?? []).map((image) => publicImagePath(image.url)).filter(Boolean);
    if (storagePaths.length) {
      const { error } = await client.storage.from(IMAGE_BUCKET).remove(storagePaths);
      if (error) throw new Error(`Product and image records saved, but old files could not be removed: ${error.message}`);
    }
  }

  const uploadedImages = await uploadProductImages(savedProduct.id, product.imageFiles, client);
  if (uploadedImages.length) {
    const { error } = await client.from('product_images').insert(uploadedImages.map((image, index) => ({
      product_id: savedProduct.id,
      url: image.url,
      alt_text: basePayload.name,
      sort_order: (existingProduct?.product_images?.length ?? 0) + index,
    })));
    if (error) {
      await client.storage.from(IMAGE_BUCKET).remove(uploadedImages.map((image) => image.path));
      throw new Error(`Product saved and images uploaded, but image records could not be saved: ${error.message}`);
    }
  }

  if (publishActive) {
    const { error: publishError } = await client
      .from('products')
      .update({ is_active: true })
      .eq('id', savedProduct.id);
    if (publishError) throw new Error(`Product was saved as a Draft, but could not be published: ${publishError.message}`);
  }

  return savedProduct.id;
}

async function deleteProductRecord(productId, client, { referencesChecked = false } = {}) {
  if (!referencesChecked) {
    const references = await findProductOrderReferences([productId], client);
    const orderNumbers = references.get(productId);
    if (orderNumbers?.size) throw new Error(orderReferenceMessage(orderNumbers));
    const inventoryHistory = await findProductInventoryHistory([productId], client);
    if (inventoryHistory.get(productId)?.size) throw new Error(inventoryHistoryMessage());
    const remainingStock = await findProductsWithRemainingStock([productId], client);
    if (remainingStock.get(productId)?.size) throw new Error(remainingStockMessage());
  }

  const { data: images, error: imageError } = await client
    .from('product_images')
    .select('url')
    .eq('product_id', productId);
  if (imageError) throw new Error(`Could not check product images: ${imageError.message}`);

  const { data: deletedProducts, error } = await client.from('products')
    .delete()
    .eq('id', productId)
    .select('id');
  if (error?.code === '23503') {
    throw new Error('This product is referenced by order or inventory history. Deactivate it instead of deleting it.');
  }
  if (error) throw new Error(`Could not delete product: ${error.message}`);
  if (!deletedProducts?.some((product) => product.id === productId)) {
    throw new Error('Product was not deleted. It may have been removed or your admin access may have changed.');
  }

  const paths = (images ?? []).map((image) => publicImagePath(image.url)).filter(Boolean);
  let warning = '';
  if (paths.length) {
    const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove(paths);
    if (storageError) warning = `Product was deleted, but some image files remain in Storage: ${storageError.message}`;
  }
  return { warning };
}

export async function deleteProduct(productId, client = supabase) {
  client = resolveAdminClient(client);
  const cleanId = String(productId ?? '').trim();
  if (!cleanId) throw new Error('Choose a product to delete.');
  return deleteProductRecord(cleanId, client);
}

export async function bulkDeleteProducts(productIds, client = supabase) {
  client = resolveAdminClient(client);
  const ids = normalizeProductIds(productIds);
  const [references, inventoryHistory, remainingStock] = await Promise.all([
    findProductOrderReferences(ids, client),
    findProductInventoryHistory(ids, client),
    findProductsWithRemainingStock(ids, client),
  ]);
  const result = { succeededIds: [], failed: [], warnings: [] };

  for (const id of ids) {
    const orderNumbers = references.get(id);
    if (orderNumbers?.size) {
      result.failed.push({ id, reason: orderReferenceMessage(orderNumbers) });
      continue;
    }
    if (inventoryHistory.get(id)?.size) {
      result.failed.push({ id, reason: inventoryHistoryMessage() });
      continue;
    }
    if (remainingStock.get(id)?.size) {
      result.failed.push({ id, reason: remainingStockMessage() });
      continue;
    }
    try {
      const { warning } = await deleteProductRecord(id, client, { referencesChecked: true });
      result.succeededIds.push(id);
      if (warning) result.warnings.push({ id, message: warning });
    } catch (error) {
      result.failed.push({ id, reason: error.message });
    }
  }
  return result;
}

function normalizeLowStockThreshold(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) {
    throw new Error('The saved low-stock threshold is invalid. Enter a whole number greater than or equal to zero.');
  }
  const threshold = Number(value);
  if (!Number.isInteger(threshold) || threshold < 0) {
    throw new Error('The saved low-stock threshold is invalid. Enter a whole number greater than or equal to zero.');
  }
  return threshold;
}

export async function getInventoryLowStockThreshold(client = supabase) {
  client = resolveAdminClient(client);
  const { data, error } = await client.from('store_settings')
    .select('value')
    .eq('key', INVENTORY_THRESHOLD_SETTING);
  if (error) throw new Error(`Could not load the low-stock threshold: ${error.message}`);
  return normalizeLowStockThreshold(data?.[0]?.value);
}

export async function saveInventoryLowStockThreshold(value, client = supabase) {
  client = resolveAdminClient(client);
  const threshold = normalizeLowStockThreshold(value);
  if (threshold === null) throw new Error('Enter a whole-number low-stock threshold.');
  const { error } = await client.from('store_settings').upsert({
    key: INVENTORY_THRESHOLD_SETTING,
    value: threshold,
  });
  if (error) throw new Error(`Could not save the low-stock threshold: ${error.message}`);
  return threshold;
}

export async function listInventory(client = supabase) {
  client = resolveAdminClient(client);
  const { data, error } = await client
    .from('product_variants')
    .select('id, product_id, sku, color, color_hex, size, stock, is_active, product:products!inner(id, name, slug, is_active, category_id, category:categories!products_category_id_fkey(id, name))')
    .order('color', { ascending: true });
  return unwrap({ data, error }, 'Could not load inventory') ?? [];
}

export async function countInventoryProducts(client = supabase) {
  client = resolveAdminClient(client);
  const { count, error } = await client.from('products').select('id', { count: 'exact', head: true });
  if (error) throw new Error(`Could not count inventory products: ${error.message}`);
  return count ?? 0;
}

function inventoryDateBoundary(value, exclusiveEnd = false) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Choose a valid report date.');
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.valueOf())) throw new Error('Choose a valid report date.');
  if (exclusiveEnd) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

export async function listInventoryMovements(filters = {}, client = supabase) {
  client = resolveAdminClient(client);
  const from = inventoryDateBoundary(filters.fromDate);
  const to = inventoryDateBoundary(filters.toDate, true);
  if (from && to && new Date(from) >= new Date(to)) throw new Error('The report start date must be on or before its end date.');

  const pageSize = 1000;
  const movements = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = client.from('inventory_movements')
      .select('id, product_id, variant_id, previous_quantity, quantity_changed, new_quantity, movement_type, reason, admin_user_id, created_at, product:products!inventory_movements_product_id_fkey(id, name, slug, category_id, category:categories!products_category_id_fkey(id, name)), variant:product_variants!inventory_movements_variant_id_fkey(sku, color, size)')
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (from) query = query.gte('created_at', from);
    if (to) query = query.lt('created_at', to);
    if (filters.productId) query = query.eq('product_id', filters.productId);
    if (filters.movementType) query = query.eq('movement_type', filters.movementType);
    const { data, error } = await query;
    if (error) throw new Error(`Could not load inventory movements: ${error.message}`);
    movements.push(...(data ?? []));
    if ((data ?? []).length < pageSize) return movements;
  }
}

export async function updateInventory(variantId, adjustment, client = supabase) {
  client = resolveAdminClient(client);
  const prepared = prepareInventoryAdjustment({
    currentStock: adjustment?.expectedQuantity,
    adjustment: adjustment?.adjustment,
    quantity: adjustment?.quantity,
    reason: adjustment?.reason,
  });
  const { data, error } = await client.rpc('admin_adjust_inventory', {
    p_variant_id: variantId,
    p_expected_quantity: prepared.previousQuantity,
    p_mode: prepared.mode,
    p_quantity: prepared.quantity,
    p_movement_type: prepared.movementType,
    p_reason: prepared.reason,
  });
  if (error) throw new Error(`Could not adjust stock: ${error.message}`);
  return data;
}

export async function listOrders(filters = {}) {
  requireClient();
  const { data, error } = await supabase.rpc('admin_list_orders', {
    p_search: filters.search?.trim() || null,
    p_status: filters.status || null,
    p_fulfillment_method: filters.fulfillmentMethod || null,
    p_from_date: filters.fromDate || null,
    p_to_date: filters.toDate || null,
    p_page: filters.page ?? 1,
    p_page_size: filters.pageSize ?? 25,
  });
  return unwrap({ data, error }, 'Could not load orders') ?? { orders: [], total: 0, page: 1, pageSize: 25 };
}

export async function getOrderDetails(orderId) {
  requireClient();
  const orderResult = await supabase.from('orders')
    .select('id, order_number, customer_name, customer_phone, delivery_address, delivery_instructions, fulfillment_method, status, currency, subtotal, delivery_fee, delivery_fee_confirmed, total, created_at, updated_at')
    .eq('id', orderId)
    .single();
  const order = unwrap(orderResult, 'Could not load order details');
  const [itemsResult, historyResult] = await Promise.all([
    supabase.from('order_items')
      .select('id, product_name, sku, color, size, unit_price, quantity, line_total, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
    supabase.from('order_status_history')
      .select('id, old_status, new_status, note, changed_by, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
  ]);
  const items = unwrap(itemsResult, 'Could not load order items') ?? [];
  const history = unwrap(historyResult, 'Could not load order history') ?? [];
  const actorIds = [...new Set(history.map((entry) => entry.changed_by).filter(Boolean))];
  let actors = [];
  if (actorIds.length) {
    const actorResult = await supabase.from('admin_users').select('user_id, role').in('user_id', actorIds);
    actors = unwrap(actorResult, 'Could not identify order administrators') ?? [];
  }
  const actorById = new Map(actors.map((actor) => [actor.user_id, actor]));
  return {
    ...order,
    order_items: items,
    order_status_history: history.map((entry) => {
      const actor = entry.changed_by ? actorById.get(entry.changed_by) : null;
      return {
        ...entry,
        actorRole: actor?.role ?? (entry.changed_by ? 'administrator' : 'system'),
        actorIdSuffix: entry.changed_by ? entry.changed_by.slice(-6) : null,
      };
    }),
  };
}

export async function updateOrderStatus(order, nextStatus, note = '') {
  requireClient();
  if (!canTransitionOrderStatus(order, nextStatus)) {
    throw new Error(`Cannot move an order from ${order?.status ?? 'its current status'} to ${nextStatus}. Refresh the order and choose an available next status.`);
  }
  if (order.status === nextStatus) return;
  const { error } = await supabase.rpc('admin_update_order_status', {
    p_order_id: order.id,
    p_expected_status: order.status,
    p_next_status: nextStatus,
    p_note: note.trim(),
  });
  if (error) throw new Error(`Could not update the order: ${error.message}`);
}

export async function setOrderDeliveryFee(orderId, value, note = '') {
  requireClient();
  const deliveryFee = Number(value);
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0) throw new Error('Enter a valid delivery fee.');
  if (note.length > 500) throw new Error('The delivery note is too long.');
  const { error } = await supabase.rpc('admin_set_order_delivery_fee', {
    p_order_id: orderId,
    p_delivery_fee: deliveryFee,
    p_note: note.trim(),
  });
  if (error) throw new Error(`Could not save the delivery fee: ${error.message}`);
}

export async function listAnalyticsOrders() {
  requireClient();
  const { data, error } = await supabase.from('orders').select('id, total, status, created_at').order('created_at', { ascending: true });
  return unwrap({ data, error }, 'Could not load order analytics') ?? [];
}

export async function listSettings() {
  requireClient();
  const { data, error } = await supabase.from('store_settings').select('key, value, updated_at').order('key', { ascending: true });
  return unwrap({ data, error }, 'Could not load store settings') ?? [];
}

export async function saveSetting(key, value) {
  requireClient();
  const cleanKey = key.trim();
  if (!cleanKey) throw new Error('A setting key is required.');
  let parsedValue;
  try {
    parsedValue = JSON.parse(value);
  } catch {
    parsedValue = value;
  }
  const { error } = await supabase.from('store_settings').upsert({ key: cleanKey, value: parsedValue });
  if (error) throw new Error(`Could not save setting: ${error.message}`);
}

export async function deleteSetting(key) {
  requireClient();
  const { error } = await supabase.from('store_settings').delete().eq('key', key);
  if (error) throw new Error(`Could not delete setting: ${error.message}`);
}
