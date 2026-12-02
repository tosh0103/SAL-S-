import { getProducts } from './productService.js';
import { isSupabaseConfigured } from '../supabase.js';

const CART_STORAGE_KEY = isSupabaseConfigured ? 'sals-cart-live-v1' : 'sals-cart-v1';

function readStoredCart() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];

    return parsed.flatMap((entry) => {
      if (typeof entry.productId !== 'string' || typeof entry.variantId !== 'string') return [];
      const quantity = Number.parseInt(entry.quantity, 10);
      if (!Number.isFinite(quantity) || quantity < 1) return [];
      return [{ productId: entry.productId, variantId: entry.variantId, quantity }];
    });
  } catch {
    return [];
  }
}

function emitCartUpdated(cart) {
  window.dispatchEvent(new CustomEvent('sals:cart-updated', {
    detail: { count: cart.reduce((sum, item) => sum + item.quantity, 0) },
  }));
}

function writeCart(cart) {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    emitCartUpdated(cart);
    return true;
  } catch {
    return false;
  }
}

export function getCartCount() {
  return readStoredCart().reduce((sum, item) => sum + item.quantity, 0);
}

export async function getCartLines() {
  const [cart, products] = await Promise.all([Promise.resolve(readStoredCart()), getProducts()]);
  const productById = new Map(products.map((product) => [product.id, product]));
  const reconciledCart = [];
  const lines = [];

  cart.forEach((entry) => {
    const product = productById.get(entry.productId);
    const variant = product?.variants.find((item) => item.id === entry.variantId);
    if (!product || !variant || variant.stock < 1) return;
    const quantity = Math.min(entry.quantity, variant.stock);
    if (quantity < 1) return;
    reconciledCart.push({ productId: entry.productId, variantId: entry.variantId, quantity });
    lines.push({ ...entry, quantity, product, variant, lineTotal: product.price * quantity });
  });

  if (JSON.stringify(reconciledCart) !== JSON.stringify(cart)) writeCart(reconciledCart);
  return lines;
}

export async function addToCart(productId, variantId, requestedQuantity = 1) {
  const quantity = Number.parseInt(requestedQuantity, 10);
  if (!Number.isFinite(quantity) || quantity < 1) return { ok: false, message: 'Choose a valid quantity.' };

  const products = await getProducts();
  const product = products.find((item) => item.id === productId);
  const variant = product?.variants.find((item) => item.id === variantId);
  if (!product || !variant) return { ok: false, message: 'That size and colour are not available.' };
  if (variant.stock < 1) return { ok: false, message: 'That variant is currently out of stock.' };

  const cart = readStoredCart();
  const existing = cart.find((item) => item.productId === productId && item.variantId === variantId);
  const currentQuantity = Math.min(existing?.quantity ?? 0, variant.stock);
  const addedQuantity = Math.min(quantity, variant.stock - currentQuantity);
  if (addedQuantity < 1) return { ok: false, message: 'Your bag already has the available quantity for this variant.' };
  const nextQuantity = currentQuantity + addedQuantity;
  const updated = existing
    ? cart.map((item) => item === existing ? { ...item, quantity: nextQuantity } : item)
    : [...cart, { productId, variantId, quantity: addedQuantity }];

  if (!writeCart(updated)) return { ok: false, message: 'Browser storage is unavailable, so this bag could not be saved.' };
  return { ok: true, addedQuantity, quantity: nextQuantity };
}

export async function setCartQuantity(productId, variantId, requestedQuantity) {
  const quantity = Number.parseInt(requestedQuantity, 10);
  if (!Number.isFinite(quantity) || quantity < 1) return false;
  const products = await getProducts();
  const product = products.find((item) => item.id === productId);
  const variant = product?.variants.find((item) => item.id === variantId);
  if (!variant || variant.stock < 1) return false;

  const cart = readStoredCart();
  const exists = cart.some((item) => item.productId === productId && item.variantId === variantId);
  if (!exists) return false;

  return writeCart(cart.map((item) => item.productId === productId && item.variantId === variantId
    ? { ...item, quantity: Math.min(quantity, variant.stock) }
    : item));
}

export function removeFromCart(productId, variantId) {
  const updated = readStoredCart().filter((item) => !(item.productId === productId && item.variantId === variantId));
  return writeCart(updated);
}

export function clearCart() {
  return writeCart([]);
}
