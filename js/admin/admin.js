import { requireAdmin, signOutAdmin } from '../auth.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import {
  colorSelectionFromName,
  colorSelectionFromPicker,
  initialColorSelection,
} from './colorDetection.js';
import {
  generateVariantSku,
  isGeneratedVariantSku,
  normalizeSkuForComparison,
  uniqueVariantSku,
} from './skuGenerator.js';
import {
  clearProductSelection,
  getVisibleProductSelection,
  setProductSelected,
  setVisibleProductsSelected,
} from './productSelection.js';
import { renderInventoryPage } from './inventoryPage.js';
import { getAvailableOrderStatuses } from './orderTransitions.js';
import {
  bulkChangeProductsCategory,
  bulkDeleteProducts,
  bulkSetProductsActive,
  deleteCategory,
  deleteProduct,
  deleteSetting,
  getOrderDetails,
  getDashboardSummary,
  getInventoryLowStockThreshold,
  getProduct,
  listAnalyticsOrders,
  listCategories,
  listOrders,
  listProducts,
  listHomepageNewArrivals,
  listRecentOrders,
  listSettings,
  saveCategory,
  saveHomepageNewArrivals,
  setOrderDeliveryFee,
  saveProduct,
  saveSetting,
  updateOrderStatus,
} from './adminService.js';

const root = document.querySelector('#admin-root');
const pageName = document.body.dataset.adminPage;
const selectedProductIds = new Set();
const orderListState = { search: '', status: '', fulfillmentMethod: '', fromDate: '', toDate: '', page: 1, pageSize: 25, notice: '' };
const pageInfo = {
  dashboard: ['Store overview', 'A clear view of the store, catalogue and recent orders.'],
  homepage: ['Homepage', 'Choose the active products and order shown in New Arrivals.'],
  products: ['Products', 'Create and maintain the pieces in your collection.'],
  inventory: ['Inventory', 'Review stock levels, adjustments and movement history.'],
  categories: ['Categories', 'Organize the collection into clear edits.'],
  orders: ['Orders', 'Review customer requests, confirm delivery fees, and update status.'],
  analytics: ['Analytics', 'A summary of order activity recorded in the store.'],
  settings: ['Store settings', 'Manage store values stored in the database.'],
};
const navItems = [
  ['homepage', 'Homepage', 'home', 'homepage.html'],
  ['dashboard', 'Overview', 'dashboard', 'dashboard.html'],
  ['products', 'Products', 'package', 'products.html'],
  ['categories', 'Categories', 'tag', 'categories.html'],
  ['inventory', 'Inventory', 'boxes', 'inventory.html'],
  ['orders', 'Orders', 'receipt', 'orders.html'],
  ['analytics', 'Analytics', 'chart', 'analytics.html'],
  ['settings', 'Settings', 'sliders', 'settings.html'],
];
const navIconMarkup = {
  home: '<path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9M9 21v-7h6v7"/>',
  dashboard: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="5" rx="1"/><rect x="13" y="10" width="8" height="11" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/>',
  package: '<path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z"/><path d="m12 12 8.5-4.5M12 12v9M12 12 3.5 7.5"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V4h9l8.6 6.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="8.5" r="1"/>',
  boxes: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4.3 7.4 7.7 4.4 7.7-4.4M12 12v9"/>',
  receipt: '<path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21V3Z"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 16v-5M13 16V7M18 16v-8"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M2 14h4M10 8h4M18 16h4"/>',
};

function renderNavIcon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" focusable="false">${navIconMarkup[name] ?? ''}</svg>`;
}

function dateLabel(value, options = { dateStyle: 'medium' }) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('en-NG', options).format(date);
}

function statusClass(status) {
  return String(status).toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

function confirmAdminOperation({ title, description, confirmLabel, onConfirm }) {
  let dialog = document.querySelector('#admin-operation-confirmation');
  if (!dialog) {
    document.body.insertAdjacentHTML('beforeend', `<dialog class="admin-dialog admin-confirmation-dialog" id="admin-operation-confirmation" aria-labelledby="admin-operation-title" aria-describedby="admin-operation-description">
      <div class="admin-confirmation-content">
        <p class="admin-eyebrow">Confirm action</p>
        <h2 id="admin-operation-title"></h2>
        <p class="admin-confirmation-description" id="admin-operation-description"></p>
        <div class="admin-confirmation-actions"><button class="admin-button admin-button-light" type="button" data-confirm-cancel>Cancel</button><button class="admin-button admin-button-dark" type="button" data-confirm-submit></button></div>
      </div>
    </dialog>`);
    dialog = document.querySelector('#admin-operation-confirmation');
  }

  const titleElement = dialog.querySelector('#admin-operation-title');
  const descriptionElement = dialog.querySelector('#admin-operation-description');
  const confirmButton = dialog.querySelector('[data-confirm-submit]');
  const cancelButton = dialog.querySelector('[data-confirm-cancel]');
  titleElement.textContent = title;
  descriptionElement.textContent = description;
  confirmButton.textContent = confirmLabel;
  confirmButton.disabled = false;
  cancelButton.disabled = false;
  const previousFocus = document.activeElement;
  const previousBodyOverflow = document.body.style.overflow;
  const previousDocumentOverflow = document.documentElement.style.overflow;

  return new Promise((resolve) => {
    let processing = false;
    let settled = false;

    const restoreScroll = () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousDocumentOverflow;
    };
    const removeListeners = () => {
      dialog.removeEventListener('cancel', handleEscape);
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('click', handleBackdropClick);
      confirmButton.removeEventListener('click', handleConfirm);
      cancelButton.removeEventListener('click', handleCancel);
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      removeListeners();
      restoreScroll();
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
      resolve(result);
    };
    const handleClose = () => {
      restoreScroll();
      if (!processing) finish({ confirmed: false });
    };
    const handleEscape = (event) => {
      if (processing) return;
      event.preventDefault();
      finish({ confirmed: false });
    };
    const handleBackdropClick = (event) => {
      if (event.target !== dialog) return;
      if (processing) dialog.close();
      else finish({ confirmed: false });
    };
    const handleCancel = () => {
      if (processing) {
        dialog.close();
        return;
      }
      finish({ confirmed: false });
    };
    const handleConfirm = async () => {
      if (processing || settled) return;
      processing = true;
      confirmButton.disabled = true;
      cancelButton.disabled = true;
      confirmButton.textContent = 'Processing…';
      descriptionElement.textContent = 'Please wait while this action is completed.';
      try {
        const result = await onConfirm();
        finish({ confirmed: true, result });
      } catch (error) {
        finish({ confirmed: true, error });
      }
    };

    dialog.addEventListener('cancel', handleEscape);
    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('click', handleBackdropClick);
    confirmButton.addEventListener('click', handleConfirm);
    cancelButton.addEventListener('click', handleCancel);
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    confirmButton.focus();
  });
}

function emptyState(title, message) {
  return `<div class="admin-empty"><strong>${escapeHtml(title)}</strong>${escapeHtml(message)}</div>`;
}

function showAdminError(error) {
  const view = document.querySelector('#admin-view');
  if (view) view.innerHTML = `<div class="admin-notice is-error" role="alert">${escapeHtml(error.message || 'The request could not be completed.')}</div>`;
  else root.innerHTML = `<main class="login-layout"><a class="login-brand" href="../index.html">SAL'S</a><section class="login-panel"><p class="admin-eyebrow">Store administration</p><h1>Access <em>required.</em></h1><p class="login-intro">${escapeHtml(error.message || 'Sign in with an authorized account to continue.')}</p><a class="admin-button admin-button-dark" href="./login.html">Go to sign in</a></section></main>`;
}

function renderShell(user) {
  const [title, description] = pageInfo[pageName] ?? pageInfo.dashboard;
  document.title = `${title} — Sal's Admin`;
  root.innerHTML = `<div class="admin-shell" id="admin-shell">
    <aside class="admin-sidebar" id="admin-sidebar" aria-label="Store administration navigation">
      <a class="admin-brand" href="./dashboard.html">SAL'S<small>STORE ADMINISTRATION</small></a>
      <p class="admin-nav-label">Manage your store</p>
      <nav class="admin-nav">${navItems.map(([key, label, icon, href]) => `<a href="./${href}"${pageName === key ? ' aria-current="page"' : ''}><span class="admin-nav-icon" aria-hidden="true">${renderNavIcon(icon)}</span>${label}</a>`).join('')}</nav>
      <div class="admin-sidebar-bottom"><p class="admin-account" title="${escapeHtml(user.email)}">${escapeHtml(user.email)}</p><a class="admin-sidebar-link" href="../index.html"><span aria-hidden="true">↗</span>View storefront</a></div>
    </aside>
    <div class="admin-main">
      <header class="admin-topbar"><div class="admin-topbar-left"><button class="admin-menu-toggle" id="admin-menu-toggle" type="button" aria-expanded="false" aria-controls="admin-sidebar" aria-label="Open navigation">☰</button><span class="admin-topbar-note">A thoughtful view of your store</span></div><div class="admin-topbar-actions"><span class="admin-user-chip" title="${escapeHtml(user.email)}">${escapeHtml(user.email)}</span><button class="admin-button admin-button-light admin-button-compact" type="button" id="admin-logout">Sign out</button></div></header>
      <main class="admin-content"><header class="admin-page-heading"><div><p class="admin-eyebrow-small">Sal's · Store administration</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div></header><div id="admin-view" aria-live="polite"><p class="admin-loading">Loading ${escapeHtml(title.toLowerCase())}…</p></div></main>
    </div>
  </div>`;

  const shell = document.querySelector('#admin-shell');
  const menuButton = document.querySelector('#admin-menu-toggle');
  menuButton.addEventListener('click', () => {
    const open = shell.classList.toggle('is-nav-open');
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  });
  document.querySelector('#admin-sidebar').addEventListener('click', (event) => {
    if (event.target.closest('a')) shell.classList.remove('is-nav-open');
  });
  shell.addEventListener('click', (event) => {
    if (event.target === shell && shell.classList.contains('is-nav-open')) {
      shell.classList.remove('is-nav-open');
      menuButton.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && shell.classList.contains('is-nav-open')) {
      shell.classList.remove('is-nav-open');
      menuButton.setAttribute('aria-expanded', 'false');
    }
  });
  document.querySelector('#admin-logout').addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      await signOutAdmin();
      window.location.replace('./login.html');
    } catch (error) {
      event.currentTarget.disabled = false;
      showAdminError(error);
    }
  });
}

function metricCard(label, value) {
  return `<article class="admin-metric"><span class="admin-metric-label">${escapeHtml(label)}</span><strong class="admin-metric-value">${escapeHtml(value)}</strong></article>`;
}

async function renderDashboard() {
  const [summary, orders] = await Promise.all([getDashboardSummary(), listRecentOrders()]);
  const recentRows = orders.length ? orders.map((order) => {
    const pickup = order.fulfillment_method === 'pickup';
    const feeLabel = pickup ? 'Customer Pickup · No delivery fee' : order.delivery_fee_confirmed ? 'Delivery confirmed' : 'Delivery fee pending';
    return `<tr><td><strong>${escapeHtml(order.order_number)}</strong></td><td><strong>${escapeHtml(order.customer_name)}</strong><br /><span class="admin-muted">${pickup ? 'Customer Pickup' : 'Delivery'}</span></td><td><span class="admin-status is-${statusClass(order.status)}">${escapeHtml(order.status)}</span></td><td><strong>${formatCurrency(order.total)}</strong><br /><span class="admin-muted">${feeLabel}</span></td><td>${dateLabel(order.created_at)}</td></tr>`;
  }).join('') : `<tr><td colspan="5">${emptyState('No orders yet', 'New customer order requests will appear here.')}</td></tr>`;
  const inventoryAlerts = [
    summary.soldOutVariants ? `<p class="admin-notice is-error"><a href="./inventory.html">${summary.soldOutVariants} active variant${summary.soldOutVariants === 1 ? ' is' : 's are'} out of stock. Review inventory.</a></p>` : '',
    summary.lowStockVariants ? `<p class="admin-notice"><a href="./inventory.html">${summary.lowStockVariants} variant${summary.lowStockVariants === 1 ? ' is' : 's are'} below the configured stock threshold.</a></p>` : '',
    summary.lowStockVariants === null ? '<p class="admin-notice">Set a low-stock threshold in Inventory to enable low-stock alerts.</p>' : '',
  ].join('');
  document.querySelector('#admin-view').innerHTML = `${inventoryAlerts}<div class="admin-metric-grid">${metricCard('Categories', summary.categories)}${metricCard('Products', summary.products)}${metricCard('Orders', summary.orders)}${metricCard('Low-stock variants', summary.lowStockVariants ?? 'Set threshold')}${metricCard('Out-of-stock variants', summary.soldOutVariants)}</div>
    <div class="admin-dashboard-grid"><section class="admin-panel"><div class="admin-panel-heading"><h2>Recent orders</h2><a class="admin-button admin-button-light admin-button-compact" href="./orders.html">View orders</a></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Total</th><th>Received</th></tr></thead><tbody>${recentRows}</tbody></table></div></section>
    <section class="admin-panel"><div class="admin-panel-heading"><h2>Quick access</h2></div><div class="admin-panel-body admin-shortcuts"><a class="admin-shortcut" href="./products.html"><span>Add or edit products</span><span aria-hidden="true">↗</span></a><a class="admin-shortcut" href="./categories.html"><span>Organize categories</span><span aria-hidden="true">↗</span></a><a class="admin-shortcut" href="./inventory.html"><span>Update variant stock</span><span aria-hidden="true">↗</span></a></div></section></div>`;
}

async function renderHomepage() {
  const view = document.querySelector('#admin-view');
  const [products, savedArrivals] = await Promise.all([listProducts(), listHomepageNewArrivals()]);
  const candidates = products
    .filter((product) => product.is_active && product.category?.is_active && product.product_images?.some((image) => image.url))
    .sort((first, second) => first.name.localeCompare(second.name));
  const candidateById = new Map(candidates.map((product) => [product.id, product]));
  let selected = savedArrivals.map((item) => item.product_id).filter((id) => candidateById.has(id));
  const unavailableCount = savedArrivals.length - selected.length;

  view.innerHTML = `<section class="admin-panel"><div class="admin-panel-heading"><h2>New Arrivals</h2><span class="admin-muted">${selected.length} of 8 selected</span></div><div class="admin-panel-body"><p class="admin-notice">Choose active products that have an uploaded product image. Their existing Supabase image is used on the homepage.</p>${unavailableCount ? `<p class="admin-notice is-error">${unavailableCount} previous selection${unavailableCount === 1 ? ' is' : 's are'} inactive or missing an image and will stay hidden. Save to remove it from the homepage list.</p>` : ''}<div id="homepage-arrival-list"></div><div class="admin-form-actions"><button class="admin-button admin-button-light" type="button" id="add-homepage-arrival"${selected.length >= 8 || candidates.length <= selected.length ? ' disabled' : ''}>Add product</button><button class="admin-button admin-button-dark" type="button" id="save-homepage-arrivals">Save New Arrivals order</button></div><p class="admin-feedback" id="homepage-feedback" role="status" aria-live="polite"></p></div></section>`;

  const list = view.querySelector('#homepage-arrival-list');
  const feedback = view.querySelector('#homepage-feedback');
  function renderSelections() {
    list.innerHTML = selected.length
      ? selected.map((productId, index) => {
        const product = candidateById.get(productId);
        const image = product?.product_images?.slice().sort((first, second) => first.sort_order - second.sort_order)[0]?.url;
        const options = candidates
          .filter((candidate) => candidate.id === productId || !selected.includes(candidate.id))
          .map((candidate) => `<option value="${escapeHtml(candidate.id)}"${candidate.id === productId ? ' selected' : ''}>${escapeHtml(candidate.name)}</option>`)
          .join('');
        return `<div class="admin-homepage-selection"><span class="admin-homepage-position">${String(index + 1).padStart(2, '0')}</span><img src="${escapeHtml(image ?? '')}" alt="" loading="lazy" /><label class="admin-field"><span class="visually-hidden">New Arrivals product ${index + 1}</span><select class="admin-select" data-home-arrival-select="${index}">${options}</select></label><div class="admin-row-actions"><button class="admin-button admin-button-light admin-button-compact" type="button" data-home-arrival-up="${index}" aria-label="Move ${escapeHtml(product?.name ?? 'product')} earlier"${index === 0 ? ' disabled' : ''}>↑</button><button class="admin-button admin-button-light admin-button-compact" type="button" data-home-arrival-down="${index}" aria-label="Move ${escapeHtml(product?.name ?? 'product')} later"${index === selected.length - 1 ? ' disabled' : ''}>↓</button><button class="admin-button admin-button-danger admin-button-compact" type="button" data-home-arrival-remove="${index}" aria-label="Remove ${escapeHtml(product?.name ?? 'product')}">Remove</button></div></div>`;
      }).join('')
      : emptyState('No New Arrivals selected', 'Add active products with uploaded images to control the homepage selection.');
    view.querySelector('#add-homepage-arrival').disabled = selected.length >= 8 || candidates.length <= selected.length;
  }

  renderSelections();
  list.addEventListener('change', (event) => {
    const select = event.target.closest('[data-home-arrival-select]');
    if (!select) return;
    selected[Number(select.dataset.homeArrivalSelect)] = select.value;
    renderSelections();
    feedback.textContent = '';
  });
  view.querySelector('#add-homepage-arrival').addEventListener('click', () => {
    const next = candidates.find((product) => !selected.includes(product.id));
    if (!next || selected.length >= 8) return;
    selected.push(next.id);
    renderSelections();
  });
  list.addEventListener('click', (event) => {
    const up = event.target.closest('[data-home-arrival-up]');
    const down = event.target.closest('[data-home-arrival-down]');
    const remove = event.target.closest('[data-home-arrival-remove]');
    const index = Number((up ?? down ?? remove)?.dataset.homeArrivalUp ?? (up ?? down ?? remove)?.dataset.homeArrivalDown ?? (up ?? down ?? remove)?.dataset.homeArrivalRemove);
    if (!Number.isInteger(index)) return;
    if (up && index > 0) [selected[index - 1], selected[index]] = [selected[index], selected[index - 1]];
    else if (down && index < selected.length - 1) [selected[index + 1], selected[index]] = [selected[index], selected[index + 1]];
    else if (remove) selected.splice(index, 1);
    renderSelections();
  });
  view.querySelector('#save-homepage-arrivals').addEventListener('click', async (event) => {
    const saveButton = event.currentTarget;
    saveButton.disabled = true;
    feedback.classList.remove('is-error');
    feedback.textContent = 'Saving New Arrivals order…';
    try {
      await saveHomepageNewArrivals(selected);
      feedback.textContent = 'Homepage New Arrivals saved.';
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add('is-error');
    } finally {
      saveButton.disabled = false;
    }
  });
}

function slugify(value) {
  return value.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function productDialogMarkup(categories, isEditing = false) {
  return `<dialog class="admin-dialog" id="product-dialog" aria-labelledby="product-dialog-title"><div class="admin-dialog-header"><h2 id="product-dialog-title">Add a product</h2><button class="admin-icon-button" type="button" data-dialog-dismiss aria-label="${isEditing ? 'Close dialog' : 'Save as draft and close'}">×</button></div>
    <form class="admin-dialog-form" id="product-form">
      <input type="hidden" name="id" />
      <div class="admin-form-grid">
        <label class="admin-field"><span>Product name</span><input class="admin-input" name="name" required maxlength="160" /></label>
        <label class="admin-field"><span>Slug</span><input class="admin-input" name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" required maxlength="180" /></label>
        <label class="admin-field"><span>Category</span><select class="admin-select" name="categoryId" required><option value="">Choose a category</option>${categories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}${category.is_active ? '' : ' · inactive'}</option>`).join('')}</select></label>
        <label class="admin-field"><span>Price (NGN)</span><input class="admin-input" name="price" type="number" min="0" step="0.01" required /></label>
        <label class="admin-field"><span>Compare-at price (optional)</span><input class="admin-input" name="compareAtPrice" type="number" min="0" step="0.01" /></label>
        <label class="admin-field is-wide"><span>Description</span><textarea class="admin-textarea" name="description" maxlength="4000"></textarea></label>
        <label class="admin-field is-wide"><span>Details and fit · one item per line</span><textarea class="admin-textarea" name="details" maxlength="4000" placeholder="Relaxed, tailored silhouette"></textarea></label>
      </div>
      <div class="admin-form-grid"><label class="admin-check-row"><input name="featured" type="checkbox" /> Feature in the Sal's edit</label><label class="admin-check-row"><input name="newArrival" type="checkbox" /> Mark as a new arrival</label><label class="admin-field"><span>Product status</span><select class="admin-select" name="isActive" aria-describedby="product-status-hint"><option value="false">Draft</option><option value="true" selected>Active</option></select><span class="admin-field-hint" id="product-status-hint">New products start Active. Closing this form saves an in-progress product as a Draft.</span></label></div>
      <section class="admin-form-section"><h3>Colour and size variants</h3><div class="admin-variant-heading"><span>Colour</span><span>Swatch</span><span>Size</span><span>SKU</span><span>Stock</span><span>Active</span><span></span></div><div id="admin-variant-rows"></div><button class="admin-button admin-button-light admin-button-compact" type="button" id="add-variant">Add variant</button></section>
      <section class="admin-form-section"><h3>Product images</h3><label class="admin-field"><span>Upload JPEG, PNG, WebP or AVIF · up to 10 MB each</span><input class="admin-input" name="images" type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple /></label><div class="admin-image-list" id="existing-images"></div></section>
      <p class="admin-feedback" id="product-form-feedback" role="status" aria-live="polite"></p>
      <div class="admin-form-actions">${isEditing ? '<button class="admin-button admin-button-light" type="button" data-dialog-dismiss>Cancel</button>' : '<button class="admin-button admin-button-light" type="button" id="save-product-draft">Save as draft</button>'}<button class="admin-button admin-button-dark" type="submit" id="product-save">Save product</button></div>
    </form></dialog>`;
}

function variantRowMarkup(variant = {}, productName = '') {
  const colorSelection = initialColorSelection(variant);
  const savedSku = String(variant.sku ?? '').trim();
  const skuMode = !savedSku || isGeneratedVariantSku(savedSku, productName, variant.color, variant.size) ? 'automatic' : 'manual';
  return `<div class="admin-variant-row" data-variant-row data-variant-id="${escapeHtml(variant.id ?? '')}" data-color-mode="${escapeHtml(colorSelection.mode)}" data-sku-mode="${skuMode}">
    <input class="admin-input" data-variant="color" aria-label="Colour name" placeholder="Colour" required maxlength="50" value="${escapeHtml(variant.color ?? '')}" />
    <input class="admin-input" data-variant="colorHex" type="color" aria-label="Colour swatch" value="${escapeHtml(colorSelection.hex)}" />
    <input class="admin-input" data-variant="size" aria-label="Size" placeholder="Size" required maxlength="20" value="${escapeHtml(variant.size ?? '')}" />
    <input class="admin-input" data-variant="sku" aria-label="SKU" placeholder="SKU" maxlength="80" value="${escapeHtml(savedSku)}" />
    <input class="admin-input" data-variant="stock" type="number" aria-label="Stock quantity" min="0" step="1" required value="${escapeHtml(variant.stock ?? 0)}" />
    <label class="admin-check-row" aria-label="Variant active"><input data-variant="isActive" type="checkbox"${variant.is_active === false || variant.isActive === false ? '' : ' checked'} />Active</label>
    <button class="admin-icon-button" type="button" data-remove-variant aria-label="Remove this variant">×</button>
  </div>`;
}

async function openProductDialog(productId = null) {
  const [categories, product] = await Promise.all([
    listCategories(),
    productId ? getProduct(productId) : Promise.resolve(null),
  ]);
  if (!categories.length) throw new Error('Create a category before adding products.');
  const view = document.querySelector('#admin-view');
  view.querySelector('#product-dialog')?.remove();
  view.insertAdjacentHTML('beforeend', productDialogMarkup(categories, Boolean(product)));
  const dialog = view.querySelector('#product-dialog');
  const form = dialog.querySelector('#product-form');
  const nameInput = form.elements.namedItem('name');
  const slugInput = form.elements.namedItem('slug');
  const statusInput = form.elements.namedItem('isActive');
  dialog.querySelector('#product-dialog-title').textContent = product ? 'Edit product' : 'Add a product';
  dialog.querySelector('#product-save').textContent = product ? 'Save changes' : 'Create product';
  if (product) {
    form.elements.namedItem('id').value = product.id;
    form.elements.namedItem('name').value = product.name;
    form.elements.namedItem('slug').value = product.slug;
    form.elements.namedItem('categoryId').value = product.category_id;
    form.elements.namedItem('price').value = product.price;
    form.elements.namedItem('compareAtPrice').value = product.compare_at_price ?? '';
    form.elements.namedItem('description').value = product.description ?? '';
    form.elements.namedItem('details').value = (product.details ?? []).join('\n');
    form.elements.namedItem('featured').checked = product.featured;
    form.elements.namedItem('newArrival').checked = product.new_arrival;
    form.elements.namedItem('isActive').value = product.is_active ? 'true' : 'false';
  }

  const variantRows = dialog.querySelector('#admin-variant-rows');
  const initialVariants = product?.product_variants?.length ? product.product_variants : [{}];
  variantRows.innerHTML = initialVariants.map((variant) => variantRowMarkup(variant, product?.name ?? '')).join('');
  const skuRows = () => [...variantRows.querySelectorAll('[data-variant-row]')];
  const skuInputFor = (row) => row.querySelector('[data-variant="sku"]');
  const refreshSkuDuplicates = () => {
    const rowsBySku = new Map();
    for (const row of skuRows()) {
      const input = skuInputFor(row);
      input.setCustomValidity('');
      const sku = normalizeSkuForComparison(input.value);
      if (!sku) continue;
      rowsBySku.set(sku, [...(rowsBySku.get(sku) ?? []), row]);
    }
    let hasDuplicates = false;
    for (const rows of rowsBySku.values()) {
      if (rows.length < 2) continue;
      hasDuplicates = true;
      for (const row of rows) {
        skuInputFor(row).setCustomValidity('This SKU is duplicated in this product. Enter a unique SKU.');
      }
    }
    return hasDuplicates;
  };
  const makeSkuForRow = (row, occupiedSkus) => {
    const color = row.querySelector('[data-variant="color"]').value;
    const size = row.querySelector('[data-variant="size"]').value;
    const base = generateVariantSku(nameInput.value, color, size);
    const skuInput = skuInputFor(row);
    if (!base) {
      skuInput.value = '';
      return;
    }
    skuInput.value = uniqueVariantSku(base, occupiedSkus);
    occupiedSkus.add(normalizeSkuForComparison(skuInput.value));
  };
  const regenerateAutomaticSkus = () => {
    const rows = skuRows();
    const occupied = new Set(rows
      .filter((row) => row.dataset.skuMode === 'manual')
      .map((row) => normalizeSkuForComparison(skuInputFor(row).value))
      .filter(Boolean));
    for (const row of rows) {
      if (row.dataset.skuMode === 'automatic') makeSkuForRow(row, occupied);
    }
    refreshSkuDuplicates();
  };
  const regenerateSkuForRow = (row) => {
    const occupied = new Set(skuRows()
      .filter((otherRow) => otherRow !== row)
      .map((otherRow) => normalizeSkuForComparison(skuInputFor(otherRow).value))
      .filter(Boolean));
    makeSkuForRow(row, occupied);
    refreshSkuDuplicates();
  };
  const initializeMissingAutomaticSkus = () => {
    const rows = skuRows();
    const occupied = new Set(rows
      .map((row) => normalizeSkuForComparison(skuInputFor(row).value))
      .filter(Boolean));
    rows.filter((row) => row.dataset.skuMode === 'automatic' && !skuInputFor(row).value.trim())
      .forEach((row) => makeSkuForRow(row, occupied));
    refreshSkuDuplicates();
  };
  initializeMissingAutomaticSkus();
  const handleColorInteraction = (event) => {
    const row = event.target.closest('[data-variant-row]');
    if (!row) return;
    const colorHexInput = row.querySelector('[data-variant="colorHex"]');
    let selection;
    if (event.target.matches('[data-variant="color"]')) {
      selection = colorSelectionFromName(event.target.value, colorHexInput.value, row.dataset.colorMode);
      colorHexInput.value = selection.hex;
    } else if (event.target.matches('[data-variant="colorHex"]')) {
      selection = colorSelectionFromPicker(colorHexInput.value);
    } else {
      return;
    }
    row.dataset.colorMode = selection.mode;
  };
  variantRows.addEventListener('input', handleColorInteraction);
  variantRows.addEventListener('change', (event) => {
    if (event.target.matches('[data-variant="colorHex"]')) handleColorInteraction(event);
  });
  variantRows.addEventListener('input', (event) => {
    const row = event.target.closest('[data-variant-row]');
    if (!row) return;
    if (event.target.matches('[data-variant="sku"]')) {
      if (!event.target.value.trim()) {
        row.dataset.skuMode = 'automatic';
        regenerateSkuForRow(row);
        return;
      }
      row.dataset.skuMode = 'manual';
      refreshSkuDuplicates();
      return;
    }
    if (row.dataset.skuMode === 'automatic'
      && (event.target.matches('[data-variant="color"]') || event.target.matches('[data-variant="size"]'))) {
      regenerateSkuForRow(row);
    }
  });
  const syncVariantRequirements = () => {
    const variantsRequired = statusInput.value === 'true';
    variantRows.querySelectorAll('[data-variant="color"], [data-variant="size"], [data-variant="stock"]').forEach((input) => {
      input.required = variantsRequired;
    });
  };
  syncVariantRequirements();
  const images = dialog.querySelector('#existing-images');
  images.innerHTML = (product?.product_images ?? []).map((image) => `<div class="admin-image-choice"><img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt_text || product.name)}" loading="lazy" /><label><input type="checkbox" data-remove-image value="${escapeHtml(image.id)}" />Remove</label></div>`).join('');
  slugInput.dataset.touched = product ? 'true' : '';
  nameInput.addEventListener('input', () => {
    if (!slugInput.dataset.touched) slugInput.value = slugify(nameInput.value);
    regenerateAutomaticSkus();
  });
  slugInput.addEventListener('input', () => { slugInput.dataset.touched = 'true'; });
  statusInput.addEventListener('change', syncVariantRequirements);
  dialog.querySelector('#add-variant').addEventListener('click', () => {
    variantRows.insertAdjacentHTML('beforeend', variantRowMarkup({}, nameInput.value));
    const newRow = variantRows.querySelector('[data-variant-row]:last-child');
    regenerateSkuForRow(newRow);
    syncVariantRequirements();
  });
  variantRows.addEventListener('click', (event) => {
    if (event.target.closest('[data-remove-variant]')) {
      if (variantRows.querySelectorAll('[data-variant-row]').length === 1) {
        variantRows.innerHTML = variantRowMarkup({}, nameInput.value);
        regenerateSkuForRow(variantRows.querySelector('[data-variant-row]'));
      } else event.target.closest('[data-variant-row]').remove();
      refreshSkuDuplicates();
    }
  });
  const feedback = dialog.querySelector('#product-form-feedback');
  let isSavingProduct = false;
  const readVariants = ({ draft = false } = {}) => [...variantRows.querySelectorAll('[data-variant-row]')].map((row) => ({
    id: row.dataset.variantId || null,
    color: row.querySelector('[data-variant="color"]').value,
    colorHex: row.querySelector('[data-variant="colorHex"]').value,
    size: row.querySelector('[data-variant="size"]').value,
    sku: row.querySelector('[data-variant="sku"]').value,
    stock: row.querySelector('[data-variant="stock"]').value,
    isActive: row.querySelector('[data-variant="isActive"]').checked,
    skuMode: row.dataset.skuMode,
  })).filter((variant) => !draft || (variant.color.trim() && variant.size.trim() && variant.stock !== ''));
  const requiredProductFieldsAreValid = () => {
    const invalidField = ['name', 'slug', 'categoryId', 'price']
      .map((field) => form.elements.namedItem(field))
      .find((field) => !field.checkValidity());
    if (!invalidField) return true;
    invalidField.reportValidity();
    feedback.textContent = 'Enter the product name, slug, category and price to save this as a draft.';
    feedback.classList.add('is-error');
    return false;
  };
  const persistProduct = async ({ forceDraft = false, validateAll = false } = {}) => {
    if (isSavingProduct) return false;
    if (!requiredProductFieldsAreValid()) return false;
    if (validateAll && !form.reportValidity()) return false;
    const fields = new FormData(form);
    const isDraft = forceDraft || fields.get('isActive') !== 'true';
    const variants = readVariants({ draft: isDraft });
    if (refreshSkuDuplicates()) {
      feedback.textContent = 'Each variant needs a unique SKU. Edit the duplicated SKU before saving.';
      feedback.classList.add('is-error');
      return false;
    }
    const uniqueVariants = new Set(variants.map((variant) => `${variant.color.trim().toLocaleLowerCase()}\u0000${variant.size.trim().toLocaleLowerCase()}`));
    if (uniqueVariants.size !== variants.length) {
      feedback.textContent = 'Each product variant needs a unique colour and size combination.';
      feedback.classList.add('is-error');
      return false;
    }

    isSavingProduct = true;
    const actionButtons = [...dialog.querySelectorAll('#product-save, #save-product-draft, [data-dialog-dismiss]')];
    actionButtons.forEach((button) => { button.disabled = true; });
    feedback.classList.remove('is-error');
    feedback.textContent = isDraft ? 'Saving product as a Draft…' : 'Saving product, variants and images…';
    try {
      await saveProduct({
        id: fields.get('id'),
        name: fields.get('name'),
        slug: fields.get('slug'),
        categoryId: fields.get('categoryId'),
        price: fields.get('price'),
        compareAtPrice: fields.get('compareAtPrice'),
        description: fields.get('description'),
        details: fields.get('details'),
        featured: fields.has('featured'),
        newArrival: fields.has('newArrival'),
        isActive: !isDraft,
        variants,
        imageFiles: [...(form.elements.namedItem('images').files ?? [])],
        removeImageIds: [...dialog.querySelectorAll('[data-remove-image]:checked')].map((input) => input.value),
      }, product);
      dialog.close();
      await renderProducts();
      return true;
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add('is-error');
      return false;
    } finally {
      isSavingProduct = false;
      actionButtons.forEach((button) => { button.disabled = false; });
    }
  };
  const dismissDialog = async () => {
    if (product) {
      dialog.close();
      return;
    }
    const fields = new FormData(form);
    const hasStarted = ['name', 'slug', 'categoryId', 'price', 'compareAtPrice', 'description', 'details']
      .some((field) => String(form.elements.namedItem(field).value).trim())
      || fields.has('featured')
      || fields.has('newArrival')
      || [...variantRows.querySelectorAll('[data-variant-row]')].some((row) => ['color', 'size', 'sku'].some((field) => row.querySelector(`[data-variant="${field}"]`).value.trim())
        || row.querySelector('[data-variant="stock"]').value !== '0'
        || row.querySelector('[data-variant="colorHex"]').value !== '#d9d0c4'
        || !row.querySelector('[data-variant="isActive"]').checked)
      || Boolean(form.elements.namedItem('images').files.length);
    if (!hasStarted) {
      dialog.close();
      return;
    }
    await persistProduct({ forceDraft: true });
  };
  dialog.querySelectorAll('[data-dialog-dismiss]').forEach((button) => button.addEventListener('click', dismissDialog));
  dialog.querySelector('#save-product-draft')?.addEventListener('click', () => persistProduct({ forceDraft: true }));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dismissDialog(); });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismissDialog();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await persistProduct({ validateAll: true });
  });
  dialog.showModal();
  dialog.querySelector('[name="name"]').focus();
}

async function renderProducts(query = '') {
  const view = document.querySelector('#admin-view');
  const [categories, products] = await Promise.all([listCategories(), listProducts()]);
  const productIds = new Set(products.map((product) => product.id));
  for (const id of selectedProductIds) {
    if (!productIds.has(id)) selectedProductIds.delete(id);
  }
  const filteredProducts = products.filter((product) => `${product.name} ${product.slug} ${product.category?.name ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const rows = filteredProducts.map((product) => {
    const image = product.product_images?.sort((a, b) => a.sort_order - b.sort_order)[0]?.url;
    const category = Array.isArray(product.category) ? product.category[0] : product.category;
    const variantCount = (product.product_variants ?? []).filter((variant) => variant.is_active).length;
    const isStorefrontVisible = product.is_active && category?.is_active === true;
    const visibilityNote = !product.is_active ? 'Hidden from storefront' : isStorefrontVisible ? 'Visible on storefront' : 'Hidden: category inactive';
    return `<tr data-search="${escapeHtml(`${product.name} ${product.slug} ${category?.name ?? ''}`.toLocaleLowerCase())}"><td class="admin-selection-cell"><input type="checkbox" data-product-select="${escapeHtml(product.id)}" aria-label="Select ${escapeHtml(product.name)}"${selectedProductIds.has(product.id) ? ' checked' : ''} /></td><td><div class="admin-product-name">${image ? `<img class="admin-thumb" src="${escapeHtml(image)}" alt="" loading="lazy" />` : '<span class="admin-thumb" aria-hidden="true"></span>'}<span><strong>${escapeHtml(product.name)}</strong><br /><span class="admin-muted">/${escapeHtml(product.slug)}</span></span></div></td><td>${escapeHtml(category?.name ?? '—')}</td><td>${formatCurrency(product.price)}</td><td>${variantCount}</td><td><span class="admin-status is-${product.is_active ? 'active' : 'inactive'}">${product.is_active ? 'Active' : 'Draft'}</span><br /><span class="admin-muted">${visibilityNote}</span></td><td><div class="admin-row-actions"><button class="admin-button admin-button-light admin-button-compact" type="button" data-action="edit-product" data-id="${escapeHtml(product.id)}">Edit</button><button class="admin-button admin-button-danger admin-button-compact" type="button" data-action="delete-product" data-id="${escapeHtml(product.id)}" data-name="${escapeHtml(product.name)}">Delete</button></div></td></tr>`;
  }).join('');
  const activeCategories = categories.filter((category) => category.is_active);
  view.innerHTML = `${categories.length ? '' : '<p class="admin-notice">Create a category before adding products. <a href="./categories.html">Manage categories</a></p>'}<div class="admin-toolbar"><div class="admin-toolbar-group"><input class="admin-input admin-search" id="product-search" type="search" placeholder="Search products" aria-label="Search products" value="${escapeHtml(query)}" /><span class="admin-muted" id="products-count">${filteredProducts.length} of ${products.length} products</span></div><button class="admin-button admin-button-dark" type="button" data-action="new-product"${categories.length ? '' : ' disabled'}>Add product <span aria-hidden="true">+</span></button></div>
    <div class="admin-bulk-toolbar" id="bulk-product-actions" hidden><span class="admin-bulk-count" id="bulk-product-count">0 selected</span><button class="admin-button admin-button-light admin-button-compact" type="button" data-bulk-action="activate">Activate</button><button class="admin-button admin-button-light admin-button-compact" type="button" data-bulk-action="deactivate">Deactivate</button><label class="admin-field admin-bulk-category"><span class="visually-hidden">Move selected products to an active category</span><select class="admin-select" id="bulk-product-category"><option value="">Choose active category</option>${activeCategories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join('')}</select></label><button class="admin-button admin-button-light admin-button-compact" type="button" data-bulk-action="category"${activeCategories.length ? '' : ' disabled'}>Change category</button><button class="admin-button admin-button-danger admin-button-compact" type="button" data-bulk-action="delete">Delete selected</button><button class="admin-button admin-button-light admin-button-compact" type="button" data-bulk-action="clear">Clear selection</button></div><p class="admin-feedback admin-bulk-feedback" id="bulk-product-feedback" role="status" aria-live="polite" hidden></p>
    ${filteredProducts.length ? `<section class="admin-panel"><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th class="admin-selection-cell"><input type="checkbox" id="select-visible-products" aria-label="Select all visible products" /></th><th>Product</th><th>Category</th><th>Price</th><th>Variants</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div></section>` : `<section class="admin-panel">${emptyState(query ? 'No matching products' : 'Your catalogue is ready', query ? 'Try another search.' : 'Add your first product to start building the collection.')}</section>`}`;
  const getVisibleProductChecks = () => [...view.querySelectorAll('[data-product-select]')]
    .filter((checkbox) => !checkbox.closest('tr').hidden);
  const updateSelectionControls = () => {
    const actionBar = view.querySelector('#bulk-product-actions');
    const count = view.querySelector('#bulk-product-count');
    const selectVisible = view.querySelector('#select-visible-products');
    actionBar.hidden = selectedProductIds.size === 0;
    count.textContent = `${selectedProductIds.size} selected`;
    if (!selectVisible) return;
    const visible = getVisibleProductChecks();
    const selection = getVisibleProductSelection(selectedProductIds, visible.map((checkbox) => checkbox.dataset.productSelect));
    selectVisible.checked = selection.allVisibleSelected;
    selectVisible.indeterminate = selection.someVisibleSelected;
  };
  const productById = new Map(products.map((product) => [product.id, product]));
  const setBulkFeedback = (message, isError = false) => {
    const feedback = view.querySelector('#bulk-product-feedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('is-error', isError);
  };
  updateSelectionControls();

  view.querySelector('#product-search').addEventListener('input', (event) => {
    const rows = [...view.querySelectorAll('tbody tr[data-search]')];
    let visible = 0;
    rows.forEach((row) => {
      row.hidden = !row.dataset.search.includes(event.target.value.trim().toLocaleLowerCase());
      if (!row.hidden) visible += 1;
    });
    view.querySelector('#products-count').textContent = `${visible} of ${products.length} products`;
    updateSelectionControls();
  });
  view.onchange = (event) => {
    if (event.target.id === 'select-visible-products') {
      const visibleChecks = getVisibleProductChecks();
      setVisibleProductsSelected(selectedProductIds, visibleChecks.map((item) => item.dataset.productSelect), event.target.checked);
      for (const checkbox of visibleChecks) {
        checkbox.checked = event.target.checked;
      }
      updateSelectionControls();
      return;
    }
    const productCheckbox = event.target.closest('[data-product-select]');
    if (productCheckbox) {
      setProductSelected(selectedProductIds, productCheckbox.dataset.productSelect, productCheckbox.checked);
      updateSelectionControls();
    }
  };
  view.onclick = async (event) => {
    const bulkButton = event.target.closest('[data-bulk-action]');
    if (bulkButton) {
      const action = bulkButton.dataset.bulkAction;
      if (action === 'clear') {
        clearProductSelection(selectedProductIds);
        updateSelectionControls();
        setBulkFeedback('');
        return;
      }

      const ids = [...selectedProductIds];
      if (!ids.length) return;
      let title;
      let description;
      let confirmLabel;
      let categoryId = '';
      if (action === 'activate') {
        title = `Activate ${ids.length} product${ids.length === 1 ? '' : 's'}?`;
        description = 'Active products in active categories appear in the storefront. Products without an active variant will be left unchanged and reported.';
        confirmLabel = 'Activate products';
      } else if (action === 'deactivate') {
        title = `Deactivate ${ids.length} product${ids.length === 1 ? '' : 's'}?`;
        description = 'These products will be hidden from the storefront. Their records and order history will remain.';
        confirmLabel = 'Deactivate products';
      } else if (action === 'category') {
        categoryId = view.querySelector('#bulk-product-category').value;
        const category = activeCategories.find((item) => item.id === categoryId);
        if (!category) {
          setBulkFeedback('Choose an active category before changing product categories.', true);
          return;
        }
        title = `Change category for ${ids.length} product${ids.length === 1 ? '' : 's'}?`;
        description = `Move the selected products to ${category.name}. Their existing variants, stock and order records will remain unchanged.`;
        confirmLabel = 'Change category';
      } else if (action === 'delete') {
        title = `Delete ${ids.length} product${ids.length === 1 ? '' : 's'}?`;
        description = 'Products linked to historical orders will be kept and reported. Deactivation is safer when a product is still needed for order history.';
        confirmLabel = 'Delete products';
      } else {
        return;
      }

      const actionButtons = [...view.querySelectorAll('[data-bulk-action]')];
      const selectionInputs = [...view.querySelectorAll('[data-product-select], #select-visible-products, #bulk-product-category')];
      actionButtons.forEach((button) => { button.disabled = true; });
      selectionInputs.forEach((input) => { input.disabled = true; });

      try {
        const confirmation = await confirmAdminOperation({
          title,
          description,
          confirmLabel,
          onConfirm: () => {
            if (action === 'activate') return bulkSetProductsActive(ids, true);
            if (action === 'deactivate') return bulkSetProductsActive(ids, false);
            if (action === 'category') return bulkChangeProductsCategory(ids, categoryId);
            return bulkDeleteProducts(ids);
          },
        });
        if (!confirmation.confirmed) {
          actionButtons.forEach((button) => { button.disabled = false; });
          selectionInputs.forEach((input) => { input.disabled = false; });
          return;
        }
        if (confirmation.error) throw confirmation.error;
        const result = confirmation.result;

        for (const id of result.succeededIds) selectedProductIds.delete(id);
        const verb = action === 'activate' ? 'Activated' : action === 'deactivate' ? 'Deactivated' : action === 'category' ? 'Changed category for' : 'Deleted';
        const lines = [`${verb} ${result.succeededIds.length} product${result.succeededIds.length === 1 ? '' : 's'}.`];
        if (result.failed.length) {
          lines.push('Not completed:');
          for (const failure of result.failed) {
            lines.push(`• ${productById.get(failure.id)?.name ?? failure.id}: ${failure.reason}`);
          }
        }
        if (result.warnings?.length) {
          lines.push('Storage cleanup:');
          for (const warning of result.warnings) {
            lines.push(`• ${productById.get(warning.id)?.name ?? warning.id}: ${warning.message}`);
          }
        }
        const message = lines.join('\n');
        const hasError = Boolean(result.failed.length || result.warnings?.length);
        if (result.succeededIds.length) {
          try {
            await renderProducts(view.querySelector('#product-search')?.value ?? query);
          } catch (refreshError) {
            setBulkFeedback(`${message}\nThe operation completed, but the product list could not refresh: ${refreshError.message}`, true);
            return;
          }
        } else {
          actionButtons.forEach((button) => { button.disabled = false; });
          selectionInputs.forEach((input) => { input.disabled = false; });
        }
        const refreshedFeedback = document.querySelector('#admin-view #bulk-product-feedback');
        if (refreshedFeedback) {
          refreshedFeedback.textContent = message;
          refreshedFeedback.hidden = false;
          refreshedFeedback.classList.toggle('is-error', hasError);
        }
      } catch (error) {
        setBulkFeedback(error.message, true);
        actionButtons.forEach((button) => { button.disabled = false; });
        selectionInputs.forEach((input) => { input.disabled = false; });
      }
      return;
    }

    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id, name } = button.dataset;
    try {
      if (action === 'new-product') return openProductDialog().catch(showAdminError);
      if (action === 'edit-product') return openProductDialog(id).catch(showAdminError);
      if (action === 'delete-product' && window.confirm(`Delete “${name}”? Products linked to historical orders cannot be deleted. Product images will also be removed.`)) {
        button.disabled = true;
        const outcome = await deleteProduct(id);
        await renderProducts(document.querySelector('#product-search')?.value ?? '');
        if (outcome.warning) showAdminError(new Error(outcome.warning));
      }
    } catch (error) {
      if (action === 'delete-product') button.disabled = false;
      showAdminError(error);
    }
  };
}

async function renderCategories(query = '') {
  const view = document.querySelector('#admin-view');
  const [categories, products] = await Promise.all([listCategories(), listProducts()]);
  const filtered = categories.filter((category) => `${category.name} ${category.slug}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const rows = filtered.map((category) => `<tr data-search="${escapeHtml(`${category.name} ${category.slug}`.toLocaleLowerCase())}"><td><strong>${escapeHtml(category.name)}</strong></td><td><code>${escapeHtml(category.slug)}</code></td><td>${category.sort_order}</td><td><span class="admin-status is-${category.is_active ? 'active' : 'inactive'}">${category.is_active ? 'Active' : 'Hidden'}</span></td><td><div class="admin-row-actions"><button class="admin-button admin-button-light admin-button-compact" type="button" data-action="edit-category" data-id="${escapeHtml(category.id)}">Edit</button><button class="admin-button admin-button-danger admin-button-compact" type="button" data-action="delete-category" data-id="${escapeHtml(category.id)}" data-name="${escapeHtml(category.name)}">Delete</button></div></td></tr>`).join('');
  view.innerHTML = `<div class="admin-toolbar"><div class="admin-toolbar-group"><input class="admin-input admin-search" id="category-search" type="search" placeholder="Search categories" aria-label="Search categories" value="${escapeHtml(query)}" /><span class="admin-muted" id="categories-count">${filtered.length} of ${categories.length} categories</span></div><button class="admin-button admin-button-dark" type="button" data-action="new-category">Add category <span aria-hidden="true">+</span></button></div>
    ${filtered.length ? `<section class="admin-panel"><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Name</th><th>Slug</th><th>Order</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div></section>` : `<section class="admin-panel">${emptyState('No categories yet', 'Create a category to organize your collection.')}</section>`}<dialog class="admin-dialog" id="category-dialog" aria-labelledby="category-dialog-title"><div class="admin-dialog-header"><h2 id="category-dialog-title">Add category</h2><button class="admin-icon-button" type="button" data-close-category aria-label="Close dialog">×</button></div><form class="admin-dialog-form" id="category-form"><input name="id" type="hidden" /><div class="admin-form-grid"><label class="admin-field"><span>Name</span><input class="admin-input" name="name" required maxlength="100" /></label><label class="admin-field"><span>Slug</span><input class="admin-input" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="120" /></label><label class="admin-field is-wide"><span>Description</span><textarea class="admin-textarea" name="description" maxlength="1000"></textarea></label><label class="admin-field"><span>Display order</span><input class="admin-input" name="sortOrder" type="number" step="1" value="0" /></label><label class="admin-check-row"><input name="isActive" type="checkbox" checked /> Show category in the storefront</label><label class="admin-field is-wide"><span>Category image from an existing product</span><select class="admin-select" name="imageProductId"></select><span class="admin-field-hint" id="category-image-hint"></span><span class="admin-category-image-preview" id="category-image-preview"></span></label></div><p class="admin-feedback" id="category-form-feedback" role="status" aria-live="polite"></p><div class="admin-form-actions"><button class="admin-button admin-button-light" type="button" data-close-category>Cancel</button><button class="admin-button admin-button-dark" type="submit" id="category-save">Save category</button></div></form></dialog>`;
  view.querySelector('#category-search').addEventListener('input', (event) => {
    const rows = [...view.querySelectorAll('tbody tr[data-search]')];
    let visible = 0;
    rows.forEach((row) => { row.hidden = !row.dataset.search.includes(event.target.value.trim().toLocaleLowerCase()); if (!row.hidden) visible += 1; });
    view.querySelector('#categories-count').textContent = `${visible} of ${categories.length} categories`;
  });
  const dialog = view.querySelector('#category-dialog');
  const form = view.querySelector('#category-form');
  const nameInput = form.elements.namedItem('name');
  const slugInput = form.elements.namedItem('slug');
  const imageProductInput = form.elements.namedItem('imageProductId');
  const imagePreview = view.querySelector('#category-image-preview');
  const imageHint = view.querySelector('#category-image-hint');
  function configureCategoryImagePicker(category = null) {
    if (!category) {
      imageProductInput.innerHTML = '<option value="">Create and save this category first</option>';
      imageProductInput.disabled = true;
      imageHint.textContent = 'After adding products to this category, edit it to choose an uploaded product image.';
      imagePreview.innerHTML = '<span class="admin-muted">No category image selected.</span>';
      return;
    }
    const available = products.filter((product) => product.category_id === category.id
      && product.is_active
      && product.category?.is_active
      && product.product_images?.some((image) => image.url));
    const selectedRelation = Array.isArray(category.category_image_product)
      ? category.category_image_product[0]
      : category.category_image_product;
    const selectedId = category.image_product_id ?? '';
    const selectedStillAvailable = available.some((product) => product.id === selectedId);
    const staleOption = selectedId && !selectedStillAvailable
      ? '<option value="" selected>Previous image unavailable — clear or choose a replacement</option>'
      : '<option value="">No category image</option>';
    imageProductInput.innerHTML = `${staleOption}${available.map((product) => `<option value="${escapeHtml(product.id)}"${product.id === selectedId ? ' selected' : ''}>${escapeHtml(product.name)}</option>`).join('')}`;
    imageProductInput.disabled = false;
    imageHint.textContent = available.length
      ? 'Only active products in this category with uploaded images are selectable.'
      : 'No active products with uploaded images are available in this category.';
    const chosen = available.find((product) => product.id === imageProductInput.value);
    const imageUrl = chosen?.product_images?.slice().sort((first, second) => first.sort_order - second.sort_order)[0]?.url
      ?? (!selectedId ? selectedRelation?.product_images?.slice().sort((first, second) => first.sort_order - second.sort_order)[0]?.url : '');
    imagePreview.innerHTML = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="Preview of the selected category product image" loading="lazy" />`
      : '<span class="admin-muted">No category image selected.</span>';
  }
  imageProductInput.addEventListener('change', () => {
    const category = categories.find((item) => item.id === form.elements.namedItem('id').value);
    if (!category) return;
    category.image_product_id = imageProductInput.value || null;
    category.category_image_product = products.find((product) => product.id === imageProductInput.value) ?? null;
    configureCategoryImagePicker(category);
  });
  nameInput.addEventListener('input', () => { if (!slugInput.dataset.touched) slugInput.value = slugify(nameInput.value); });
  slugInput.addEventListener('input', () => { slugInput.dataset.touched = 'true'; });
  view.querySelectorAll('[data-close-category]').forEach((button) => button.addEventListener('click', () => dialog.close()));
  view.onclick = async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id, name } = button.dataset;
    try {
      if (action === 'new-category') {
        form.reset();
        form.elements.namedItem('id').value = '';
        form.elements.namedItem('sortOrder').value = '0';
        form.elements.namedItem('isActive').checked = true;
        configureCategoryImagePicker();
        slugInput.dataset.touched = '';
        view.querySelector('#category-dialog-title').textContent = 'Add category';
        view.querySelector('#category-save').textContent = 'Create category';
        dialog.showModal();
        nameInput.focus();
      } else if (action === 'edit-category') {
        const category = categories.find((item) => item.id === id);
        form.elements.namedItem('id').value = category.id;
        form.elements.namedItem('name').value = category.name;
        form.elements.namedItem('slug').value = category.slug;
        form.elements.namedItem('description').value = category.description ?? '';
        form.elements.namedItem('sortOrder').value = category.sort_order;
        form.elements.namedItem('isActive').checked = category.is_active;
        configureCategoryImagePicker(category);
        slugInput.dataset.touched = 'true';
        view.querySelector('#category-dialog-title').textContent = 'Edit category';
        view.querySelector('#category-save').textContent = 'Save changes';
        dialog.showModal();
        nameInput.focus();
      } else if (action === 'delete-category' && window.confirm(`Delete “${name}”? Categories containing products cannot be removed.`)) {
        button.disabled = true;
        await deleteCategory(id);
        await renderCategories(document.querySelector('#category-search')?.value ?? '');
      }
    } catch (error) { showAdminError(error); }
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const saveButton = view.querySelector('#category-save');
    const feedback = view.querySelector('#category-form-feedback');
    saveButton.disabled = true;
    feedback.textContent = 'Saving category…';
    try {
      await saveCategory({
        id: fields.get('id'), name: fields.get('name'), slug: fields.get('slug'), description: fields.get('description'),
        sortOrder: fields.get('sortOrder'), isActive: fields.has('isActive'), imageProductId: fields.get('imageProductId'),
      });
      dialog.close();
      await renderCategories();
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add('is-error');
    } finally { saveButton.disabled = false; }
  });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
}

async function renderInventory() {
  return renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
}
async function renderOrders() {
  const view = document.querySelector('#admin-view');
  view.innerHTML = '<p class="admin-loading">Loading orders...</p>';
  let result;
  try {
    result = await listOrders(orderListState);
  } catch (error) {
    view.innerHTML = `<div class="admin-notice is-error" role="alert">${escapeHtml(error.message)}</div><button class="admin-button admin-button-light" type="button" data-orders-retry>Retry</button>`;
    view.querySelector('[data-orders-retry]').addEventListener('click', renderOrders);
    return;
  }
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  if (orderListState.page > totalPages) {
    orderListState.page = totalPages;
    return renderOrders();
  }
  const orders = result.orders ?? [];
  const rows = orders.map((order) => `<tr>
    <td><strong>${escapeHtml(order.order_number)}</strong><br /><span class="admin-muted">${dateLabel(order.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</span></td>
    <td><strong>${escapeHtml(order.customer_name)}</strong><br /><a class="admin-muted" href="tel:${escapeHtml(order.customer_phone)}">${escapeHtml(order.customer_phone)}</a></td>
    <td><span class="admin-status is-${order.fulfillment_method === 'pickup' ? 'active' : 'inactive'}">${order.fulfillment_method === 'pickup' ? 'Customer Pickup' : 'Delivery'}</span></td>
    <td><strong>${formatCurrency(order.total)}</strong><br /><span class="admin-muted">Subtotal ${formatCurrency(order.subtotal)}${order.fulfillment_method === 'pickup' ? ' - Pickup' : order.delivery_fee_confirmed ? ` - Fee ${formatCurrency(order.delivery_fee)} confirmed` : ' - Fee pending'}</span></td>
    <td><span class="admin-status is-${statusClass(order.status)}">${escapeHtml(order.status)}</span></td>
    <td><button class="admin-button admin-button-light admin-button-compact" type="button" data-order-details="${escapeHtml(order.id)}">View order</button></td>
  </tr>`).join('');
  const firstRow = result.total ? ((orderListState.page - 1) * result.pageSize) + 1 : 0;
  const lastRow = Math.min(orderListState.page * result.pageSize, result.total);
  view.innerHTML = `<form class="admin-panel admin-order-filter-panel" id="orders-filter-form">
    <div class="admin-panel-heading"><div><h2>Find orders</h2><span class="admin-muted">Search order reference, customer name or phone.</span></div></div>
    <div class="admin-panel-body"><div class="admin-order-filters">
   <label class="admin-field"><span>Search</span><input class="admin-input" name="search" type="search" maxlength="200" placeholder="Order, name or phone" value="${escapeHtml(orderListState.search)}" /></label>
   <label class="admin-field"><span>Status</span><select class="admin-select" name="status"><option value="">All statuses</option>${['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].map((status) => `<option value="${status}"${orderListState.status === status ? ' selected' : ''}>${status}</option>`).join('')}</select></label>
   <label class="admin-field"><span>Fulfilment</span><select class="admin-select" name="fulfillmentMethod"><option value="">All methods</option><option value="delivery"${orderListState.fulfillmentMethod === 'delivery' ? ' selected' : ''}>Delivery</option><option value="pickup"${orderListState.fulfillmentMethod === 'pickup' ? ' selected' : ''}>Customer Pickup</option></select></label>
   <label class="admin-field"><span>From date</span><input class="admin-input" name="fromDate" type="date" value="${escapeHtml(orderListState.fromDate)}" /></label>
   <label class="admin-field"><span>To date</span><input class="admin-input" name="toDate" type="date" value="${escapeHtml(orderListState.toDate)}" /></label>
   <label class="admin-field"><span>Rows per page</span><select class="admin-select" name="pageSize">${[10, 25, 50, 100].map((size) => `<option value="${size}"${orderListState.pageSize === size ? ' selected' : ''}>${size}</option>`).join('')}</select></label>
    </div><p class="admin-feedback" data-order-filter-feedback role="status" aria-live="polite"></p><div class="admin-order-filter-actions"><button class="admin-button admin-button-dark" type="submit">Apply filters</button><button class="admin-button admin-button-light" type="button" data-orders-reset>Reset</button></div></div>
  </form>
  ${orderListState.notice ? `<p class="admin-notice" role="status">${escapeHtml(orderListState.notice)}</p>` : ''}
  <section class="admin-panel"><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Fulfilment</th><th>Total</th><th>Status</th><th>Details</th></tr></thead><tbody>${rows || `<tr><td colspan="6">${emptyState('No matching orders', result.total ? 'Try another page or adjust the filters.' : 'No orders match these filters.')}</td></tr>`}</tbody></table></div>
  <div class="admin-order-pagination"><span class="admin-muted">Showing ${firstRow}-${lastRow} of ${result.total} orders</span><div><button class="admin-button admin-button-light admin-button-compact" type="button" data-orders-page="previous"${orderListState.page <= 1 ? ' disabled' : ''}>Previous</button><span class="admin-muted">Page ${orderListState.page} of ${totalPages}</span><button class="admin-button admin-button-light admin-button-compact" type="button" data-orders-page="next"${orderListState.page >= totalPages ? ' disabled' : ''}>Next</button></div></div></section>
  <dialog class="admin-dialog admin-order-dialog" id="order-detail-dialog" aria-labelledby="order-detail-title"><div class="admin-dialog-header"><h2 id="order-detail-title">Order details</h2><button class="admin-icon-button" type="button" data-order-close aria-label="Close order details">X</button></div><div class="admin-order-detail-content"><p class="admin-loading">Loading order details...</p></div></dialog>`;

  const filterForm = view.querySelector('#orders-filter-form');
  filterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(filterForm);
    const fromDate = String(fields.get('fromDate') ?? '');
    const toDate = String(fields.get('toDate') ?? '');
    if (fromDate && toDate && fromDate > toDate) {
   const feedback = filterForm.querySelector('[data-order-filter-feedback]');
   feedback.textContent = 'The start date must be on or before the end date.';
   feedback.classList.add('is-error');
   return;
    }
    orderListState.search = String(fields.get('search') ?? '').trim();
    orderListState.status = String(fields.get('status') ?? '');
    orderListState.fulfillmentMethod = String(fields.get('fulfillmentMethod') ?? '');
    orderListState.fromDate = fromDate;
    orderListState.toDate = toDate;
    orderListState.pageSize = Number(fields.get('pageSize')) || 25;
    orderListState.page = 1;
    orderListState.notice = '';
    await renderOrders();
  });
  view.querySelector('[data-orders-reset]').addEventListener('click', async () => {
    Object.assign(orderListState, { search: '', status: '', fulfillmentMethod: '', fromDate: '', toDate: '', page: 1, pageSize: 25, notice: '' });
    await renderOrders();
  });
  view.querySelectorAll('[data-orders-page]').forEach((button) => button.addEventListener('click', async () => {
    orderListState.page += button.dataset.ordersPage === 'next' ? 1 : -1;
    await renderOrders();
  }));
  const dialog = view.querySelector('#order-detail-dialog');
  const previousBodyOverflow = document.body.style.overflow;
  const previousDocumentOverflow = document.documentElement.style.overflow;
  dialog.addEventListener('close', () => {
    document.body.style.overflow = previousBodyOverflow;
    document.documentElement.style.overflow = previousDocumentOverflow;
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-order-close]')) dialog.close();
  });
  view.querySelectorAll('[data-order-details]').forEach((button) => button.addEventListener('click', () => openOrderDetails(button.dataset.orderDetails)));
}

function renderOrderDetails(order) {
  const dialog = document.querySelector('#order-detail-dialog');
  const content = dialog.querySelector('.admin-order-detail-content');
  const pickup = order.fulfillment_method === 'pickup';
  const items = order.order_items.map((item) => `<tr><td><strong>${escapeHtml(item.product_name)}</strong><br /><span class="admin-muted">${escapeHtml(item.sku || 'SKU unavailable')} / ${escapeHtml(item.color)} / ${escapeHtml(item.size)}</span></td><td>${item.quantity}</td><td>${formatCurrency(item.unit_price)}</td><td>${formatCurrency(item.line_total)}</td></tr>`).join('');
  const timeline = order.order_status_history.map((entry) => {
    const eventLabel = entry.old_status && entry.old_status === entry.new_status
      ? `Order activity - ${escapeHtml(entry.new_status)}`
      : entry.old_status
        ? `${escapeHtml(entry.old_status)} to ${escapeHtml(entry.new_status)}`
        : `Order created - ${escapeHtml(entry.new_status)}`;
    const actorLabel = entry.actorRole === 'system'
      ? 'System / unavailable'
      : `${escapeHtml(entry.actorRole)}${entry.actorIdSuffix ? ` - ${escapeHtml(entry.actorIdSuffix)}` : ''}`;
    return `<li class="admin-order-timeline-item"><span class="admin-order-timeline-dot" aria-hidden="true"></span><div><strong>${eventLabel}</strong><time datetime="${escapeHtml(entry.created_at)}">${dateLabel(entry.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</time><span class="admin-muted">${actorLabel}</span>${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : ''}</div></li>`;
  }).join('');
  const statuses = getAvailableOrderStatuses(order);
  const hasTransition = statuses.some((status) => status !== order.status);
  const feeMarkup = !pickup && order.status !== 'cancelled'
    ? `<form class="admin-order-action" data-order-fee-form><h3>Delivery fee</h3><p class="admin-muted">${order.delivery_fee_confirmed ? 'Confirmed fee' : 'Fee awaits store confirmation'} - Current total ${formatCurrency(order.total)}</p><div class="admin-order-action-fields"><label class="admin-field"><span>Fee (NGN)</span><input class="admin-input" name="deliveryFee" type="number" min="0" max="9999999999.99" step="0.01" required value="${escapeHtml(order.delivery_fee)}" /></label><label class="admin-field"><span>Note for the order timeline</span><input class="admin-input" name="note" maxlength="500" placeholder="Optional" /></label></div><button class="admin-button admin-button-light" type="submit">${order.delivery_fee_confirmed ? 'Update delivery fee' : 'Confirm delivery fee'}</button></form>`
    : `<div class="admin-order-action"><h3>${pickup ? 'Customer Pickup' : 'Delivery fee'}</h3><p class="admin-muted">${pickup ? 'No delivery address or delivery fee is required. Collection arrangements will be confirmed by the store.' : 'Fee changes are unavailable for cancelled orders.'}</p></div>`;
  content.innerHTML = `<div class="admin-order-detail-heading"><div><p class="admin-eyebrow-small">${escapeHtml(order.order_number)}</p><span class="admin-status is-${statusClass(order.status)}">${escapeHtml(order.status)}</span> <span class="admin-status is-${pickup ? 'active' : 'inactive'}">${pickup ? 'Customer Pickup' : 'Delivery'}</span></div><p class="admin-muted">Received ${dateLabel(order.created_at, { dateStyle: 'full', timeStyle: 'short' })}</p></div>
    <div class="admin-order-detail-grid"><section><h3>Customer</h3><p><strong>${escapeHtml(order.customer_name)}</strong></p><p><a href="tel:${escapeHtml(order.customer_phone)}">${escapeHtml(order.customer_phone)}</a></p>${pickup ? '<p>Collection arrangements and collection details will be confirmed by the store.</p>' : `<p><strong>Delivery address</strong><br />${escapeHtml(order.delivery_address || 'Not provided')}</p>`}${order.delivery_instructions ? `<p><strong>Delivery instructions</strong><br />${escapeHtml(order.delivery_instructions)}</p>` : ''}</section><section><h3>Order total</h3><dl class="admin-order-totals"><div><dt>Subtotal</dt><dd>${formatCurrency(order.subtotal)}</dd></div><div><dt>${pickup ? 'Pickup fee' : 'Delivery fee'}</dt><dd>${pickup ? formatCurrency(0) : `${formatCurrency(order.delivery_fee)}${order.delivery_fee_confirmed ? ' (confirmed)' : ' (pending confirmation)'}`}</dd></div><div><dt>Total</dt><dd><strong>${formatCurrency(order.total)}</strong></dd></div></dl><p class="admin-muted">Payment information is not recorded in this system.</p></section></div>
    <section class="admin-order-items-section"><h3>Items</h3><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Product / variant snapshot</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>${items || '<tr><td colspan="4">No saved order items.</td></tr>'}</tbody></table></div></section>
    ${hasTransition ? `<form class="admin-order-action" data-order-status-form><h3>Update status</h3><div class="admin-order-action-fields"><label class="admin-field"><span>Next status</span><select class="admin-select" name="status">${statuses.map((status) => `<option value="${status}"${status === order.status ? ' selected' : ''}>${status}</option>`).join('')}</select></label><label class="admin-field"><span>Timeline note</span><input class="admin-input" name="note" maxlength="500" placeholder="Optional" /></label></div><button class="admin-button admin-button-dark" type="submit">Save status</button></form>` : `<div class="admin-order-action"><h3>Status</h3><p>This order has no available next status.</p></div>`}
    ${feeMarkup}<section class="admin-order-history"><h3>Order history</h3>${timeline ? `<ol class="admin-order-timeline">${timeline}</ol>` : '<p class="admin-muted">No status history is recorded for this order.</p>'}</section><p class="admin-feedback" data-order-detail-feedback role="status" aria-live="polite"></p>`;
  dialog.querySelector('#order-detail-title').textContent = `Order ${order.order_number}`;
  content.querySelector('[data-order-status-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const nextStatus = String(fields.get('status'));
    const note = String(fields.get('note') ?? '');
    if (nextStatus === order.status) return;
    const description = nextStatus === 'cancelled'
   ? 'This cancels the order and restores reserved stock through the protected order operation. Shipped and delivered orders cannot be cancelled.'
   : order.status === 'cancelled' && nextStatus === 'pending'
     ? 'This reopens the cancelled order and reserves its stock again. The update will fail if required stock is no longer available.'
     : `This will change the order status from ${order.status} to ${nextStatus} and add an administrator entry to its history.`;
    const confirmation = await confirmAdminOperation({ title: `Change status to ${nextStatus}?`, description, confirmLabel: 'Save status', onConfirm: () => updateOrderStatus(order, nextStatus, note) });
    if (!confirmation.confirmed) return;
    if (confirmation.error) return showOrderDetailFeedback(confirmation.error);
    await refreshOrderAfterMutation(order.id, `Order status changed to ${nextStatus}.`);
  });
  content.querySelector('[data-order-fee-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const fee = String(fields.get('deliveryFee') ?? '');
    const note = String(fields.get('note') ?? '');
    const confirmation = await confirmAdminOperation({
   title: 'Save delivery fee?',
   description: `The delivery fee will be set to ${formatCurrency(fee)} and the order total will be recalculated. This does not record or confirm payment.`,
   confirmLabel: 'Save fee',
   onConfirm: () => setOrderDeliveryFee(order.id, fee, note),
    });
    if (!confirmation.confirmed) return;
    if (confirmation.error) return showOrderDetailFeedback(confirmation.error);
    await refreshOrderAfterMutation(order.id, 'Delivery fee and order total updated. Payment information remains unrecorded.');
  });
}

function showOrderDetailFeedback(error) {
  const feedback = document.querySelector('[data-order-detail-feedback]');
  if (!feedback) return;
  feedback.textContent = error.message || 'The order could not be updated.';
  feedback.classList.add('is-error');
}

async function openOrderDetails(orderId) {
  const dialog = document.querySelector('#order-detail-dialog');
  if (!dialog) return;
  dialog.querySelector('.admin-order-detail-content').innerHTML = '<p class="admin-loading">Loading order details...</p>';
  if (!dialog.open) {
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  try {
    renderOrderDetails(await getOrderDetails(orderId));
  } catch (error) {
    dialog.querySelector('.admin-order-detail-content').innerHTML = `<div class="admin-notice is-error" role="alert">${escapeHtml(error.message)}</div>`;
  }
}

async function refreshOrderAfterMutation(orderId, notice) {
  document.querySelector('#order-detail-dialog')?.close();
  orderListState.notice = notice;
  await renderOrders();
  await openOrderDetails(orderId);
}
function monthKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; }

async function renderAnalytics() {
  const orders = await listAnalyticsOrders();
  const activeOrders = orders.filter((order) => order.status !== 'cancelled');
  const revenue = activeOrders.reduce((sum, order) => sum + Number(order.total), 0);
  const completed = orders.filter((order) => order.status === 'delivered').length;
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, index) => new Date(now.getFullYear(), now.getMonth() - (5 - index), 1));
  const monthTotals = months.map((month) => {
    const key = monthKey(month);
    return orders.filter((order) => {
      const date = new Date(order.created_at);
      return order.status !== 'cancelled' && monthKey(date) === key;
    }).reduce((sum, order) => sum + Number(order.total), 0);
  });
  const maxTotal = Math.max(...monthTotals, 1);
  const chart = months.map((month, index) => {
    const total = monthTotals[index];
    const height = Math.max(total ? 7 : 2, Math.round((total / maxTotal) * 100));
    return `<div class="admin-chart-column"><span class="admin-chart-value">${total ? escapeHtml(formatCurrency(total)) : '—'}</span><div class="admin-chart-bar" style="height:${height}%" role="img" aria-label="${escapeHtml(dateLabel(month, { month: 'long', year: 'numeric' }))}: ${escapeHtml(formatCurrency(total))}"></div><span class="admin-chart-label">${escapeHtml(dateLabel(month, { month: 'short' }))}</span></div>`;
  }).join('');
  document.querySelector('#admin-view').innerHTML = `<div class="admin-metric-grid">${metricCard('Recorded orders', orders.length)}${metricCard('Delivered orders', completed)}${metricCard('Non-cancelled order value', formatCurrency(revenue))}${metricCard('Cancelled orders', orders.filter((order) => order.status === 'cancelled').length)}</div><section class="admin-panel"><div class="admin-panel-heading"><div><h2>Order value by month</h2><span class="admin-muted" style="font-size:10px">Last six calendar months · cancelled orders excluded</span></div></div><div class="admin-panel-body"><div class="admin-chart" aria-label="Order value over the last six calendar months">${chart}</div></div></section><p class="admin-notice">These totals are order values, not collected payments. Delivery fees may remain unconfirmed.</p>`;
}

async function renderSettings(query = '') {
  const view = document.querySelector('#admin-view');
  const settings = await listSettings();
  const filtered = settings.filter((setting) => setting.key.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  view.innerHTML = `<div class="admin-toolbar"><div class="admin-toolbar-group"><input class="admin-input admin-search" id="setting-search" type="search" placeholder="Search settings" aria-label="Search settings" value="${escapeHtml(query)}" /><span class="admin-muted" id="settings-count">${filtered.length} settings</span></div><button class="admin-button admin-button-dark" type="button" data-action="new-setting">Add setting <span aria-hidden="true">+</span></button></div><section class="admin-panel"><div class="admin-panel-heading"><h2>Store values</h2></div><div class="admin-panel-body"><form class="admin-inline-form" id="setting-form"><label class="admin-field"><span>Key</span><input class="admin-input" name="key" maxlength="120" required placeholder="e.g. support_email" /></label><label class="admin-field" style="grid-column:span 2"><span>Value · plain text or valid JSON</span><input class="admin-input" name="value" required placeholder="Enter a value" /></label><button class="admin-button admin-button-dark" type="submit">Save</button></form><p class="admin-feedback" id="settings-feedback" role="status" aria-live="polite"></p><div>${filtered.map((setting) => `<div class="admin-setting-row" data-setting-row="${escapeHtml(setting.key.toLocaleLowerCase())}"><strong class="admin-setting-key">${escapeHtml(setting.key)}</strong><code class="admin-setting-value">${escapeHtml(typeof setting.value === 'string' ? setting.value : JSON.stringify(setting.value, null, 2))}</code><button class="admin-button admin-button-light admin-button-compact" type="button" data-edit-setting="${escapeHtml(setting.key)}" data-value="${escapeHtml(typeof setting.value === 'string' ? setting.value : JSON.stringify(setting.value))}">Edit</button><button class="admin-button admin-button-danger admin-button-compact" type="button" data-delete-setting="${escapeHtml(setting.key)}">Delete</button></div>`).join('') || emptyState('No settings saved', 'Add only values supplied and approved by the store owner.')}</div></div></section>`;
  view.querySelector('#setting-search').addEventListener('input', (event) => {
    const query = event.target.value.trim().toLocaleLowerCase();
    view.querySelectorAll('[data-setting-row]').forEach((row) => { row.hidden = !row.dataset.settingRow.includes(query); });
    const visible = [...view.querySelectorAll('[data-setting-row]')].filter((row) => !row.hidden).length;
    view.querySelector('#settings-count').textContent = `${visible} settings`;
  });
  view.querySelector('#setting-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const feedback = view.querySelector('#settings-feedback');
    try {
      await saveSetting(fields.get('key'), fields.get('value'));
      form.reset();
      form.elements.namedItem('key').readOnly = false;
      await renderSettings();
    } catch (error) { feedback.textContent = error.message; feedback.classList.add('is-error'); }
  });
  view.onclick = async (event) => {
    const editButton = event.target.closest('[data-edit-setting]');
    const deleteButton = event.target.closest('[data-delete-setting]');
    const newButton = event.target.closest('[data-action="new-setting"]');
    const form = view.querySelector('#setting-form');
    if (newButton) {
      form.reset();
      form.elements.namedItem('key').readOnly = false;
      form.elements.namedItem('key').focus();
    } else if (editButton) {
      form.elements.namedItem('key').value = editButton.dataset.editSetting;
      form.elements.namedItem('key').readOnly = true;
      form.elements.namedItem('value').value = editButton.dataset.value;
      form.elements.namedItem('key').focus();
    } else if (deleteButton && window.confirm(`Delete the “${deleteButton.dataset.deleteSetting}” setting?`)) {
      deleteButton.disabled = true;
      try { await deleteSetting(deleteButton.dataset.deleteSetting); await renderSettings(); }
      catch (error) { const feedback = document.querySelector('#settings-feedback'); feedback.textContent = error.message; feedback.classList.add('is-error'); deleteButton.disabled = false; }
    }
  };
}

const renderers = {
  dashboard: renderDashboard,
  homepage: renderHomepage,
  products: renderProducts,
  categories: renderCategories,
  inventory: renderInventory,
  orders: renderOrders,
  analytics: renderAnalytics,
  settings: renderSettings,
};

try {
  const { user } = await requireAdmin();
  renderShell(user);
  await (renderers[pageName] ?? renderDashboard)();
} catch (error) {
  if (error.message?.includes('authorized store administrator')) window.location.replace('./login.html');
  else showAdminError(error);
}
