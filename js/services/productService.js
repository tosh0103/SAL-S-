import { categories as demoCategories, demoProducts } from '../data/demoProducts.js';
import { isSupabaseConfigured, supabase, supabaseConfigurationError } from '../supabase.js';

function assertConfigurationIsValid() {
  if (supabaseConfigurationError) throw new Error(supabaseConfigurationError);
}

function withDemoCategoryName(product) {
  const category = demoCategories.find((item) => item.id === product.category);
  return { ...product, categoryName: category?.name ?? product.category };
}

function mapDatabaseProduct(row) {
  const category = Array.isArray(row.category) ? row.category[0] : row.category;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    category: category?.slug ?? '',
    categoryName: category?.name ?? '',
    categoryId: category?.id ?? null,
    price: Number(row.price),
    description: row.description ?? '',
    details: Array.isArray(row.details) ? row.details : [],
    images: (row.product_images ?? [])
      .sort((first, second) => first.sort_order - second.sort_order)
      .map((image) => image.url),
    featured: Boolean(row.featured),
    newArrival: Boolean(row.new_arrival),
    createdAt: row.created_at,
    variants: (row.product_variants ?? []).map((variant) => ({
      id: variant.id,
      color: variant.color,
      colorHex: variant.color_hex,
      size: variant.size,
      stock: Number(variant.stock),
    })),
  };
}

export async function getCategories() {
  assertConfigurationIsValid();
  if (!isSupabaseConfigured) return [...demoCategories];

  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug, sort_order, image_product_id, category_image_product:products!categories_image_product_id_fkey(id, category_id, is_active, product_images(url, sort_order))')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(`Could not load collections: ${error.message}`);
  return (data ?? []).map((category) => {
    const imageProduct = Array.isArray(category.category_image_product)
      ? category.category_image_product[0]
      : category.category_image_product;
    const image = imageProduct?.is_active && imageProduct.category_id === category.id
      ? [...(imageProduct.product_images ?? [])].sort((first, second) => first.sort_order - second.sort_order)[0]?.url ?? ''
      : '';
    return {
      id: category.slug,
      databaseId: category.id,
      name: category.name,
      image,
    };
  });
}

export async function getProducts(clientOverride = null) {
  assertConfigurationIsValid();
  if (!clientOverride && !isSupabaseConfigured) return demoProducts.map(withDemoCategoryName);
  const client = clientOverride ?? supabase;
  if (!client) throw new Error('Configure Supabase before loading the collection.');

  const { data, error } = await client
    .from('products')
    .select('id, name, slug, description, details, price, featured, new_arrival, created_at, category:categories!products_category_id_fkey!inner(id, name, slug), product_images(id, url, alt_text, sort_order), product_variants(id, color, color_hex, size, stock, is_active)')
    .eq('is_active', true)
    .eq('category.is_active', true)
    .eq('product_variants.is_active', true)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Could not load the collection: ${error.message}`);
  return (data ?? []).map(mapDatabaseProduct);
}

export async function getHomepageNewArrivals() {
  assertConfigurationIsValid();
  if (!isSupabaseConfigured || !supabase) return [];

  const { data, error } = await supabase
    .from('homepage_new_arrivals')
    .select('sort_order, product:products!inner(id, name, slug, description, details, price, featured, new_arrival, created_at, is_active, category:categories!products_category_id_fkey!inner(id, name, slug, is_active), product_images(id, url, alt_text, sort_order), product_variants(id, color, color_hex, size, stock, is_active))')
    .eq('product.is_active', true)
    .eq('product.category.is_active', true)
    .eq('product.product_variants.is_active', true)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(`Could not load New Arrivals: ${error.message}`);

  return (data ?? [])
    .map((row) => mapDatabaseProduct(row.product))
    .filter((product) => product.images.length > 0);
}

export async function getProductById(productId) {
  if (!productId) return null;
  const products = await getProducts();
  return products.find((product) => product.id === productId || product.slug === productId) ?? null;
}

export async function getRelatedProducts(productId, categoryId, limit = 3) {
  const products = await getProducts();
  return products
    .filter((product) => product.id !== productId && product.category === categoryId)
    .slice(0, limit);
}
