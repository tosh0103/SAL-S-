import './main.js';
import { clearCart, getCartLines } from './services/cartService.js';
import { placeOrder } from './services/orderService.js';
import { formatCurrency } from './utils/formatCurrency.js';
import { escapeHtml } from './utils/escapeHtml.js';
import { isSupabaseConfigured } from './supabase.js';
import { createWhatsAppUrl, storeWhatsAppNumber } from './storeConfig.js';

const checkoutRoot = document.querySelector('#checkout-content');
const checkoutModeNote = document.querySelector('#checkout-mode-note');
const requestIdStorageKey = 'sals-checkout-request-id-v1';
const requestItemsStorageKey = 'sals-checkout-request-items-v1';
let placedOrder = null;
let submittingOrder = false;
let completedWhatsAppHandoff = {};

function buildWhatsAppMessage(order, customer, items) {
  const productLines = items.map(({ product, variant, quantity }) =>
    `- ${product.name} | ${variant.color}, size ${variant.size} | Qty: ${quantity}`
  );

  return [
    "Hello Sal's, I have placed an order and would like to confirm the fulfilment details.",
    `Order reference: ${order.orderNumber}`,
    `Customer: ${customer.name}`,
    `Phone: ${customer.phone}`,
    `Fulfilment method: ${customer.fulfillmentMethod === 'pickup' ? 'Customer Pickup' : 'Delivery'}`,
    customer.fulfillmentMethod === 'pickup'
      ? 'Pickup arrangements and collection details will be confirmed by the store.'
      : `Delivery address: ${customer.address}`,
    customer.instructions ? `Delivery instructions: ${customer.instructions}` : '',
    'Products:',
    ...productLines,
    `Subtotal: ${formatCurrency(Number(order.subtotal))}`,
    customer.fulfillmentMethod === 'pickup' ? 'Delivery fee: ₦0 (Customer Pickup)' : 'Delivery fee: To be confirmed by the store',
    'Payment: Pending confirmation by the store',
  ].filter(Boolean).join('\n');
}

function reserveWhatsAppTab() {
  if (!storeWhatsAppNumber) return null;
  try {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    return tab;
  } catch {
    return null;
  }
}

if (checkoutModeNote) {
  checkoutModeNote.innerHTML = isSupabaseConfigured
    ? '<span class="preview-dot" aria-hidden="true"></span> Order request checkout - delivery and payment confirmed by the store'
    : '<span class="preview-dot" aria-hidden="true"></span> Checkout preview - nothing is saved or sent';
}

function renderEmptyCheckout() {
  checkoutRoot.innerHTML = `<section class="checkout-empty"><p class="eyebrow">Your edit</p><h2>Your bag is empty.</h2><p>Add a piece before reviewing delivery details.</p><a class="button button-dark" href="./shop.html">Explore the collection <span aria-hidden="true">↗</span></a></section>`;
}

function renderOrderReceipt(order, handoff = completedWhatsAppHandoff) {
  const { whatsappMessage = '', whatsappUrl = '', whatsappOpened = false } = handoff;
  const whatsappStatus = !storeWhatsAppNumber
    ? 'Your order is saved, but the store WhatsApp number is not configured. Copy this message and send it to the store.'
    : whatsappOpened
      ? 'Your order is saved. WhatsApp should be open in a new tab. If it did not appear, use the link or copy the message below.'
      : 'Your order is saved, but WhatsApp did not open automatically. Use the link or copy the message below.';
  const whatsappLink = whatsappUrl
    ? `<a class="button button-dark" href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer">Open WhatsApp <span aria-hidden="true">&rarr;</span></a>`
    : '';
  const whatsappFallback = whatsappMessage
    ? `<section class="whatsapp-handoff" aria-labelledby="whatsapp-handoff-title"><h3 id="whatsapp-handoff-title">Contact the store on WhatsApp</h3><p class="whatsapp-handoff-status" role="status">${whatsappStatus}</p>${whatsappLink}<label for="whatsapp-order-message">Prefilled order message</label><textarea id="whatsapp-order-message" readonly rows="10">${escapeHtml(whatsappMessage)}</textarea><button class="button button-light" type="button" id="copy-whatsapp-message">Copy message</button><p class="checkout-feedback" id="whatsapp-copy-feedback" role="status" aria-live="polite"></p></section>`
    : '';

  const pickup = order.fulfillmentMethod === 'pickup';
  checkoutRoot.innerHTML = `<section class="checkout-empty checkout-receipt" aria-labelledby="order-receipt-title"><p class="eyebrow">Order request received</p><h2 id="order-receipt-title">Thank you.</h2><p>Your reference is <strong>${escapeHtml(order.orderNumber)}</strong>. ${pickup ? 'Customer pickup was selected. The store will confirm collection arrangements and details.' : 'Your delivery order is pending. The store will confirm delivery and payment.'} No payment has been collected.</p><div class="receipt-totals"><p class="summary-row"><span>Items subtotal</span><span>${formatCurrency(Number(order.subtotal))}</span></p><p class="summary-row"><span>Fulfilment</span><span>${pickup ? 'Customer Pickup' : 'Delivery'}</span></p><p class="summary-row"><span>${pickup ? 'Delivery fee' : 'Delivery'}</span><span>${pickup ? formatCurrency(0) : 'To be confirmed'}</span></p></div>${whatsappFallback}<a class="button button-dark" href="./shop.html">Continue shopping <span aria-hidden="true">&rarr;</span></a></section>`;

  const copyButton = document.querySelector('#copy-whatsapp-message');
  const messageField = document.querySelector('#whatsapp-order-message');
  const copyFeedback = document.querySelector('#whatsapp-copy-feedback');
  copyButton?.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(whatsappMessage);
      copyFeedback.textContent = 'WhatsApp message copied.';
    } catch {
      messageField.focus();
      messageField.select();
      copyFeedback.textContent = 'The message is selected. Copy it with your device copy command.';
    }
  });
}

function getRequestId(items) {
  const fingerprint = JSON.stringify(items.map(({ variant, quantity }) => ({ variantId: variant.id, quantity })));
  try {
    let requestId = sessionStorage.getItem(requestIdStorageKey);
    if (!requestId || sessionStorage.getItem(requestItemsStorageKey) !== fingerprint) {
      requestId = crypto.randomUUID();
      sessionStorage.setItem(requestIdStorageKey, requestId);
      sessionStorage.setItem(requestItemsStorageKey, fingerprint);
    }
    return requestId;
  } catch {
    return crypto.randomUUID();
  }
}

async function renderCheckout() {
  if (placedOrder) {
    renderOrderReceipt(placedOrder);
    return;
  }

  const items = await getCartLines();
  if (!items.length) {
    renderEmptyCheckout();
    return;
  }

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const summary = items.map(({ product, variant, quantity, lineTotal }) => `<li class="checkout-summary-line"><img src="${escapeHtml(product.images[0] ?? '')}" alt="" loading="lazy" /><p>${escapeHtml(product.name)} <span>${escapeHtml(variant.color)} · Size ${escapeHtml(variant.size)} · Qty ${quantity}</span></p><strong>${formatCurrency(lineTotal)}</strong></li>`).join('');
  const previewNotice = isSupabaseConfigured
    ? 'Your order will be saved securely. Delivery and payment will be confirmed by the store; this page does not collect payment.'
    : 'Preview only: these details are validated in your browser, then discarded. They are not saved or sent.';
  const totalLabel = isSupabaseConfigured ? 'Items subtotal' : 'Preview total';
  const deliveryLabel = isSupabaseConfigured ? 'To be confirmed' : 'Not calculated in preview';
  const orderAction = isSupabaseConfigured ? 'Place order' : 'Review details';

  checkoutRoot.innerHTML = `<div class="checkout-layout">
    <section class="checkout-form-panel" aria-labelledby="delivery-title"><h2 id="delivery-title">Fulfilment details</h2><p class="checkout-notice">${previewNotice}</p>
      <form class="checkout-form" id="checkout-form">
        <div class="form-field"><label for="customer-name">Full name</label><input id="customer-name" name="name" type="text" autocomplete="name" minlength="2" maxlength="100" required /></div>
        <div class="form-field"><label for="customer-phone">Phone number</label><input id="customer-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" pattern="[0-9+() -]{8,20}" minlength="8" maxlength="20" aria-describedby="phone-help" required /><p class="field-help" id="phone-help">Enter at least 8 digits, including your area code.</p></div>
        <fieldset class="fulfillment-fieldset"><legend>How would you like to receive your order?</legend><label class="fulfillment-option"><input type="radio" name="fulfillmentMethod" value="delivery" checked /><span><strong>Delivery</strong><small>Delivery fee to be confirmed by the store</small></span></label><label class="fulfillment-option"><input type="radio" name="fulfillmentMethod" value="pickup" /><span><strong>Customer Pickup</strong><small>Collection details will be confirmed by the store</small></span></label></fieldset>
        <div class="form-field" id="delivery-address-field"><label for="delivery-address">Delivery address</label><textarea id="delivery-address" name="address" autocomplete="street-address" minlength="8" maxlength="500" required></textarea></div>
        <div class="form-field"><label for="delivery-instructions">Delivery instructions <span class="optional-label">(optional)</span></label><textarea id="delivery-instructions" name="instructions" maxlength="500"></textarea></div>
        <button class="button button-dark" type="submit">${orderAction} <span aria-hidden="true">↗</span></button>
        <p class="checkout-feedback" id="checkout-feedback" role="status" aria-live="polite"></p>
      </form>
    </section>
    <aside class="checkout-summary" aria-labelledby="checkout-summary-title"><h2 id="checkout-summary-title">${isSupabaseConfigured ? 'Order summary' : 'Order preview'}</h2><ul class="checkout-summary-list">${summary}</ul><p class="summary-row"><span>Items subtotal</span><span>${formatCurrency(subtotal)}</span></p><p class="summary-row"><span>Delivery</span><span id="checkout-delivery-label">${deliveryLabel}</span></p><p class="summary-row summary-total"><span>${totalLabel}</span><span>${formatCurrency(subtotal)}</span></p><p class="summary-note">${isSupabaseConfigured ? 'Stock and prices are checked again when you place the order. No online payment is collected.' : 'Final delivery cost and stock will be confirmed only after the secure ordering flow is connected.'}</p></aside>
  </div>`;

  const form = document.querySelector('#checkout-form');
  const phoneInput = document.querySelector('#customer-phone');
  const addressField = document.querySelector('#delivery-address-field');
  const addressInput = document.querySelector('#delivery-address');
  const feedback = document.querySelector('#checkout-feedback');
  const submitButton = form.querySelector('button[type="submit"]');
  form.querySelectorAll('input[name="fulfillmentMethod"]').forEach((input) => input.addEventListener('change', () => {
    const pickup = form.elements.namedItem('fulfillmentMethod').value === 'pickup';
    addressField.hidden = pickup;
    addressInput.required = !pickup;
    addressInput.disabled = pickup;
    document.querySelector('#checkout-delivery-label').textContent = pickup ? `${formatCurrency(0)} · Customer Pickup` : deliveryLabel;
    feedback.textContent = '';
  }));
  phoneInput.addEventListener('input', () => { phoneInput.setCustomValidity(''); feedback.textContent = ''; });
  form.addEventListener('input', () => { feedback.textContent = ''; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submittingOrder || placedOrder) return;
    const digitCount = phoneInput.value.replace(/\D/g, '').length;
    if (digitCount < 8) {
      phoneInput.setCustomValidity('Enter at least 8 digits in the phone number.');
      phoneInput.reportValidity();
      return;
    }
    phoneInput.setCustomValidity('');
    if (!isSupabaseConfigured) {
      feedback.textContent = 'Your details passed preview validation. Nothing was saved or sent, and no order was created.';
      return;
    }

    const fields = new FormData(form);
    const fulfillmentMethod = String(fields.get('fulfillmentMethod') ?? 'delivery');
    const customer = {
      name: String(fields.get('name') ?? '').trim(),
      phone: String(fields.get('phone') ?? '').trim(),
      address: fulfillmentMethod === 'delivery' ? String(fields.get('address') ?? '').trim() : '',
      instructions: String(fields.get('instructions') ?? '').trim(),
      fulfillmentMethod,
    };
    // Reserve a blank tab during the submit gesture. Navigate to WhatsApp only after the RPC succeeds.
    const whatsappTab = reserveWhatsAppTab();
    submittingOrder = true;
    submitButton.disabled = true;
    feedback.textContent = 'Checking stock and placing your order...';
    feedback.classList.remove('is-error');

    try {
      placedOrder = await placeOrder({
        requestId: getRequestId(items),
        name: customer.name,
        phone: customer.phone,
        address: customer.address,
        instructions: customer.instructions,
        fulfillmentMethod,
        items: items.map(({ variant, quantity }) => ({ variantId: variant.id, quantity })),
      });
    } catch (error) {
      try { whatsappTab?.close(); } catch { /* Keep the checkout error visible. */ }
      feedback.textContent = error.message;
      feedback.classList.add('is-error');
      submittingOrder = false;
      submitButton.disabled = false;
      return;
    }

    const order = placedOrder;
    const whatsappMessage = buildWhatsAppMessage(order, customer, items);
    const whatsappUrl = createWhatsAppUrl(whatsappMessage);
    let whatsappOpened = false;
    if (whatsappUrl && whatsappTab) {
      try {
        whatsappTab.location.replace(whatsappUrl);
        whatsappOpened = true;
      } catch {
        try { whatsappTab.close(); } catch { /* The manual link remains available. */ }
      }
    } else {
      try { whatsappTab?.close(); } catch { /* Keep the successful order confirmation visible. */ }
    }
    completedWhatsAppHandoff = { whatsappMessage, whatsappUrl, whatsappOpened };
    try { clearCart(); } catch { /* Keep the successful order confirmation visible. */ }
    try {
      sessionStorage.removeItem(requestIdStorageKey);
      sessionStorage.removeItem(requestItemsStorageKey);
    } catch { /* The database has already confirmed the order. */ }
    renderOrderReceipt(order, completedWhatsAppHandoff);
  });
}

function showCheckoutError(error) {
  checkoutRoot.innerHTML = `<p class="page-loading" role="alert">${escapeHtml(error.message || 'Checkout could not be loaded. Please try again.')}</p>`;
}

window.addEventListener('sals:cart-updated', () => renderCheckout().catch(showCheckoutError));
window.addEventListener('storage', (event) => { if (event.key?.startsWith('sals-cart-')) renderCheckout().catch(showCheckoutError); });
renderCheckout().catch(showCheckoutError);
