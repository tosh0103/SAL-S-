import './main.js';
import { getCartLines, removeFromCart, setCartQuantity } from './services/cartService.js';
import { isSupabaseConfigured } from './supabase.js';
import { formatCurrency } from './utils/formatCurrency.js';
import { escapeHtml } from './utils/escapeHtml.js';

const cartRoot = document.querySelector('#cart-content');

function renderEmptyCart() {
  cartRoot.innerHTML = `<section class="empty-cart"><span class="empty-cart-mark" aria-hidden="true">S.</span><h2>Your bag is waiting.</h2><p>When you find a piece that feels like you, it will be here. This bag stays in this browser.</p><a class="button button-dark" href="./shop.html">Continue shopping <span aria-hidden="true">↗</span></a></section>`;
}

function showCartError(error) {
  cartRoot.innerHTML = `<p class="page-loading" role="alert">${escapeHtml(error.message || 'Your bag could not be loaded. Please try again.')}</p>`;
}

async function renderCart() {
  const items = await getCartLines();
  if (!items.length) {
    renderEmptyCart();
    return;
  }

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const lineMarkup = items.map(({ product, variant, quantity, lineTotal }) => `<article class="cart-line">
    <a class="cart-line-image" href="./product.html?id=${encodeURIComponent(product.id)}" aria-label="View ${escapeHtml(product.name)}"><img src="${escapeHtml(product.images[0] ?? '')}" alt="${escapeHtml(product.name)}" loading="lazy" /></a>
    <div class="cart-line-info"><h2><a href="./product.html?id=${encodeURIComponent(product.id)}">${escapeHtml(product.name)}</a></h2><p>${escapeHtml(variant.color)} · Size ${escapeHtml(variant.size)}</p><p>${formatCurrency(product.price)} each</p>
      <div class="cart-line-actions"><div class="cart-quantity" aria-label="Quantity for ${escapeHtml(product.name)}"><button type="button" data-cart-action="decrease" data-product-id="${escapeHtml(product.id)}" data-variant-id="${escapeHtml(variant.id)}" aria-label="Decrease quantity"${quantity <= 1 ? ' disabled' : ''}>−</button><span>${quantity}</span><button type="button" data-cart-action="increase" data-product-id="${escapeHtml(product.id)}" data-variant-id="${escapeHtml(variant.id)}" aria-label="Increase quantity"${quantity >= variant.stock ? ' disabled' : ''}>+</button></div><button class="remove-item" type="button" data-cart-action="remove" data-product-id="${escapeHtml(product.id)}" data-variant-id="${escapeHtml(variant.id)}">Remove</button></div>
    </div>
    <div class="cart-line-price"><strong>${formatCurrency(lineTotal)}</strong><span>${Math.max(0, variant.stock - quantity)} available</span></div>
  </article>`).join('');

  const summaryNote = isSupabaseConfigured
    ? 'Your bag is stored in this browser. Stock is checked and reserved when you place an order; delivery and payment are confirmed by the store.'
    : 'Prices and stock are sample data. No payment or order is created by continuing.';

  cartRoot.innerHTML = `<div class="cart-layout">
    <section class="cart-list" aria-label="Items in your bag">${lineMarkup}<p class="checkout-feedback" id="cart-feedback" role="status" aria-live="polite"></p></section>
    <aside class="cart-summary" aria-labelledby="cart-summary-title"><h2 id="cart-summary-title">Your summary</h2><p class="summary-row"><span>Subtotal</span><span>${formatCurrency(subtotal)}</span></p><p class="summary-row"><span>Delivery</span><span>Not calculated yet</span></p><p class="summary-row summary-total"><span>Bag total</span><span>${formatCurrency(subtotal)}</span></p><p class="summary-note">${summaryNote}</p><a class="button button-dark" href="./checkout.html">Continue to checkout <span aria-hidden="true">↗</span></a><a class="text-link" href="./shop.html">Continue shopping <span aria-hidden="true">↗</span></a></aside>
  </div>`;
}

cartRoot.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-cart-action]');
  if (!button) return;

  const { cartAction, productId, variantId } = button.dataset;
  if (cartAction === 'remove') {
    removeFromCart(productId, variantId);
    renderCart().catch(showCartError);
    return;
  }

  try {
    const item = (await getCartLines()).find((line) => line.product.id === productId && line.variant.id === variantId);
    if (!item) return;
    const nextQuantity = item.quantity + (cartAction === 'increase' ? 1 : -1);
    if (await setCartQuantity(productId, variantId, nextQuantity)) renderCart().catch(showCartError);
  } catch (error) {
    showCartError(error);
  }
});

window.addEventListener('sals:cart-updated', () => renderCart().catch(showCartError));
window.addEventListener('storage', (event) => { if (event.key?.startsWith('sals-cart-')) renderCart().catch(showCartError); });
renderCart().catch(showCartError);
