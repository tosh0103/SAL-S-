import {
  getInventoryLowStockThreshold,
  countInventoryProducts,
  listCategories,
  listInventory,
  listInventoryMovements,
  saveInventoryLowStockThreshold,
  updateInventory,
} from './adminService.js';
import {
  filterInventoryByStockStatus,
  prepareInventoryAdjustment,
  summarizeInventory,
  summarizeInventoryMovements,
} from './inventoryLogic.js';

const state = {
  search: '',
  stockStatus: 'all',
  categoryId: '',
  period: '30',
  fromDate: '',
  toDate: '',
  productId: '',
  reportCategoryId: '',
  movementType: '',
  notice: null,
  datesInitialized: false,
};

function dateValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function setPeriod(period) {
  state.period = period;
  if (period === 'custom') return;
  const days = Number(period);
  if (!Number.isInteger(days) || days < 1) return;
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - days + 1);
  state.fromDate = dateValue(from);
  state.toDate = dateValue(today);
}

function relation(value) {
  return Array.isArray(value) ? value[0] : value;
}

function movementLabel(type) {
  return ({
    initial_stock: 'Initial stock', increase: 'Increase', decrease: 'Decrease',
    correction: 'Correction', restock: 'Restock', damaged: 'Damaged', lost: 'Lost', other: 'Other',
  })[type] ?? type;
}

function categoryFor(product) {
  return relation(product?.category);
}

function stockStatus(stock, threshold) {
  if (Number(stock) === 0) return ['Out of stock', 'inactive'];
  if (threshold !== null && Number(stock) <= threshold) return ['Low stock', 'low'];
  return ['In stock', 'active'];
}

export async function renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation }) {
  const view = document.querySelector('#admin-view');
  if (!state.datesInitialized) {
    setPeriod(state.period);
    state.datesInitialized = true;
  }

  const [inventory, categories, threshold, productCount] = await Promise.all([
    listInventory(), listCategories(), getInventoryLowStockThreshold(), countInventoryProducts(),
  ]);
  let movements = [];
  let movementError = '';
  try {
    movements = await listInventoryMovements({
      fromDate: state.fromDate,
      toDate: state.toDate,
      productId: state.productId,
      movementType: state.movementType,
    });
  } catch (error) {
    movementError = error.message;
  }
  const inventoryMigrationMissing = /inventory_movements.*(does not exist|schema cache|not found)|PGRST205/i.test(movementError);

  const stats = summarizeInventory(inventory, threshold, productCount);
  const products = [...new Map(inventory.map((variant) => {
    const product = relation(variant.product);
    return product ? [product.id, product] : [variant.product_id, { id: variant.product_id, name: 'Product' }];
  })).values()].sort((first, second) => first.name.localeCompare(second.name));

  let visibleInventory = filterInventoryByStockStatus(inventory, threshold, state.stockStatus);
  if (state.categoryId) {
    visibleInventory = visibleInventory.filter((variant) => categoryFor(relation(variant.product))?.id === state.categoryId);
  }
  visibleInventory = visibleInventory.filter((variant) => {
    const product = relation(variant.product);
    return `${product?.name ?? ''} ${variant.sku ?? ''} ${variant.color} ${variant.size}`
      .toLocaleLowerCase().includes(state.search.trim().toLocaleLowerCase());
  });

  const inventoryRows = visibleInventory.map((variant) => {
    const product = relation(variant.product);
    const category = categoryFor(product);
    const [label, status] = stockStatus(variant.stock, threshold);
    return `<tr data-inventory-row="${escapeHtml(variant.id)}" data-search="${escapeHtml(`${product?.name ?? ''} ${variant.sku ?? ''} ${variant.color} ${variant.size}`.toLocaleLowerCase())}"><td><strong>${escapeHtml(product?.name ?? 'Product')}</strong><br /><span class="admin-muted">${escapeHtml(category?.name ?? 'Uncategorized')}</span></td><td><span class="admin-swatch" style="background:${escapeHtml(variant.color_hex)}" aria-hidden="true"></span> ${escapeHtml(variant.color)}</td><td>${escapeHtml(variant.size)}</td><td>${escapeHtml(variant.sku || '—')}</td><td><strong>${new Intl.NumberFormat('en-NG').format(Number(variant.stock))}</strong></td><td><span class="admin-status is-${status}">${label}</span></td><td><button class="admin-button admin-button-light admin-button-compact" type="button" data-adjust-inventory="${escapeHtml(variant.id)}">Adjust</button></td></tr>`;
  }).join('');

  const reportMovements = movements.filter((movement) => {
    if (!state.reportCategoryId) return true;
    return categoryFor(relation(movement.product))?.id === state.reportCategoryId;
  });
  const movementSummary = summarizeInventoryMovements(reportMovements);
  const movementRows = reportMovements.slice(0, 20).map((movement) => {
    const product = relation(movement.product);
    const variant = relation(movement.variant);
    const delta = Number(movement.quantity_changed);
    const administrator = movement.admin_user_id ? `…${movement.admin_user_id.slice(-8)}` : 'System';
    return `<tr><td>${dateLabel(movement.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td><td><strong>${escapeHtml(product?.name ?? 'Product')}</strong><br /><span class="admin-muted">${escapeHtml(variant?.color ?? '')} · ${escapeHtml(variant?.size ?? '')} · ${escapeHtml(variant?.sku ?? '')}</span></td><td>${escapeHtml(movementLabel(movement.movement_type))}</td><td>${movement.previous_quantity} → ${movement.new_quantity}</td><td class="${delta > 0 ? 'admin-stock-positive' : 'admin-stock-negative'}">${delta > 0 ? '+' : ''}${delta}</td><td>${escapeHtml(movement.reason)}</td><td><code>${escapeHtml(administrator)}</code></td></tr>`;
  }).join('');

  const categoryOptions = categories.map((category) => `<option value="${escapeHtml(category.id)}"${category.id === state.categoryId ? ' selected' : ''}>${escapeHtml(category.name)}${category.is_active ? '' : ' · hidden'}</option>`).join('');
  const reportCategoryOptions = categories.map((category) => `<option value="${escapeHtml(category.id)}"${category.id === state.reportCategoryId ? ' selected' : ''}>${escapeHtml(category.name)}${category.is_active ? '' : ' · hidden'}</option>`).join('');
  const productOptions = products.map((product) => `<option value="${escapeHtml(product.id)}"${product.id === state.productId ? ' selected' : ''}>${escapeHtml(product.name)}</option>`).join('');
  const savedNotice = state.notice;
  state.notice = null;

  view.innerHTML = `<section class="admin-panel admin-inventory-settings"><div class="admin-panel-body"><form id="inventory-threshold-form" class="admin-threshold-form"><label class="admin-field"><span>Low-stock threshold (units)</span><input class="admin-input" name="threshold" type="number" min="0" step="1" required value="${threshold ?? ''}" aria-describedby="inventory-threshold-hint" /></label><div><span class="admin-field-hint" id="inventory-threshold-hint">Variants above zero and at or below this value are flagged as low stock.</span><button class="admin-button admin-button-dark admin-button-compact" type="submit">Save threshold</button></div></form>${threshold === null ? '<p class="admin-notice">Set a threshold to enable low-stock alerts. Out-of-stock alerts remain available.</p>' : ''}</div></section>
    <div class="admin-metric-grid admin-inventory-metrics">${metricCard('Inventory units', new Intl.NumberFormat('en-NG').format(stats.totalUnits))}${metricCard('Products', stats.productCount)}${metricCard('Variants', stats.variantCount)}${metricCard('Low-stock variants', stats.lowStockCount ?? 'Set threshold')}${metricCard('Out of stock', stats.outOfStockCount)}${metricCard('Inventory valuation', 'Unavailable')}</div>
    <p class="admin-field-hint admin-inventory-valuation-note">Valuation is unavailable because no cost-price field exists; retail prices are not used as cost estimates.</p>
    <div class="admin-toolbar admin-inventory-toolbar"><div class="admin-toolbar-group"><input class="admin-input admin-search" id="inventory-search" type="search" placeholder="Search product, colour, size or SKU" aria-label="Search inventory" value="${escapeHtml(state.search)}" /><select class="admin-select" id="inventory-stock-filter" aria-label="Filter inventory by stock status"><option value="all"${state.stockStatus === 'all' ? ' selected' : ''}>All stock</option><option value="low-stock"${state.stockStatus === 'low-stock' ? ' selected' : ''}${threshold === null ? ' disabled' : ''}>Low stock</option><option value="out-of-stock"${state.stockStatus === 'out-of-stock' ? ' selected' : ''}>Out of stock</option><option value="in-stock"${state.stockStatus === 'in-stock' ? ' selected' : ''}>In stock</option></select><select class="admin-select" id="inventory-category-filter" aria-label="Filter inventory by category"><option value="">All categories</option>${categoryOptions}</select><span class="admin-muted" id="inventory-count">${visibleInventory.length} variants</span></div></div>
    ${visibleInventory.length ? `<section class="admin-panel"><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Product</th><th>Colour</th><th>Size</th><th>SKU</th><th>Stock</th><th>Status</th><th>Action</th></tr></thead><tbody>${inventoryRows}</tbody></table></div></section>` : `<section class="admin-panel">${emptyState(inventory.length ? 'No matching variants' : 'No variants yet', inventory.length ? 'Adjust the stock filters or search terms.' : 'Add products and size variants before adjusting inventory.')}</section>`}
    <section class="admin-panel admin-inventory-report"><div class="admin-panel-heading"><h2>Inventory movement report</h2><span class="admin-muted">${reportMovements.length} movements in selected range</span></div><div class="admin-panel-body"><form id="inventory-report-filters" class="admin-report-filters"><label class="admin-field"><span>Period</span><select class="admin-select" name="period"><option value="7"${state.period === '7' ? ' selected' : ''}>Last 7 days</option><option value="30"${state.period === '30' ? ' selected' : ''}>Last 30 days</option><option value="90"${state.period === '90' ? ' selected' : ''}>Last 90 days</option><option value="365"${state.period === '365' ? ' selected' : ''}>Last 365 days</option><option value="custom"${state.period === 'custom' ? ' selected' : ''}>Custom dates</option></select></label><label class="admin-field"><span>From</span><input class="admin-input" name="fromDate" type="date" value="${state.fromDate}" /></label><label class="admin-field"><span>To</span><input class="admin-input" name="toDate" type="date" value="${state.toDate}" /></label><label class="admin-field"><span>Product</span><select class="admin-select" name="productId"><option value="">All products</option>${productOptions}</select></label><label class="admin-field"><span>Category</span><select class="admin-select" name="categoryId"><option value="">All categories</option>${reportCategoryOptions}</select></label><label class="admin-field"><span>Movement type</span><select class="admin-select" name="movementType"><option value="">All movements</option><option value="initial_stock"${state.movementType === 'initial_stock' ? ' selected' : ''}>Initial stock</option><option value="increase"${state.movementType === 'increase' ? ' selected' : ''}>Increase</option><option value="decrease"${state.movementType === 'decrease' ? ' selected' : ''}>Decrease</option><option value="correction"${state.movementType === 'correction' ? ' selected' : ''}>Correction</option><option value="restock"${state.movementType === 'restock' ? ' selected' : ''}>Restock</option><option value="damaged"${state.movementType === 'damaged' ? ' selected' : ''}>Damaged</option><option value="lost"${state.movementType === 'lost' ? ' selected' : ''}>Lost</option><option value="other"${state.movementType === 'other' ? ' selected' : ''}>Other</option></select></label><button class="admin-button admin-button-dark admin-button-compact" type="submit">Apply report filters</button></form>
      <div class="admin-metric-grid admin-movement-metrics">${metricCard('Movements', movementSummary.movementCount)}${metricCard('Units added', movementSummary.unitsAdded)}${metricCard('Units removed', movementSummary.unitsRemoved)}${metricCard('Restocks', movementSummary.restockCount)}</div>
      ${movementError ? `<p class="admin-notice is-error">${escapeHtml(movementError)}${inventoryMigrationMissing ? ' Apply the advanced inventory migration to enable movement history.' : ''}</p>` : ''}
      ${reportMovements.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Product / variant</th><th>Type</th><th>Previous → New</th><th>Change</th><th>Reason</th><th>Admin ID</th></tr></thead><tbody>${movementRows}</tbody></table></div>${reportMovements.length > 20 ? `<p class="admin-field-hint">Showing the 20 most recent of ${reportMovements.length} matching movements.</p>` : ''}` : `<div class="admin-empty"><strong>${movementError ? 'Movement history unavailable' : 'No movements in this range'}</strong>${movementError ? (inventoryMigrationMissing ? 'Apply the migration to enable reports.' : 'Resolve the movement history error above and reload.') : 'Stock changes will appear here with their quantity, reason and administrator ID.'}</div>`}</div></section>
    <p class="admin-feedback" id="inventory-feedback" role="status" aria-live="polite">${escapeHtml(savedNotice?.text ?? '')}</p>
    <dialog class="admin-dialog" id="inventory-adjust-dialog" aria-labelledby="inventory-adjust-title"><div class="admin-dialog-header"><h2 id="inventory-adjust-title">Adjust inventory</h2><button class="admin-icon-button" type="button" data-inventory-dialog-close aria-label="Close adjustment dialog">×</button></div><form class="admin-dialog-form" id="inventory-adjust-form"><input name="variantId" type="hidden" /><input name="expectedQuantity" type="hidden" /><div class="admin-notice" id="inventory-adjust-item"></div><label class="admin-field"><span>Adjustment</span><select class="admin-select" name="adjustment" required><option value="increase">Increase stock</option><option value="decrease">Decrease stock</option><option value="correction">Set exact quantity</option><option value="restock">Restock</option><option value="damaged">Damaged stock</option><option value="lost">Lost stock</option><option value="other-increase">Other: increase</option><option value="other-decrease">Other: decrease</option><option value="other-set">Other: set quantity</option></select></label><label class="admin-field"><span id="inventory-adjust-quantity-label">Units to adjust</span><input class="admin-input" name="quantity" type="number" min="1" step="1" required /></label><p class="admin-field-hint" id="inventory-adjust-preview" aria-live="polite"></p><label class="admin-field"><span>Reason</span><textarea class="admin-textarea" name="reason" maxlength="500" required placeholder="Describe why the stock is changing"></textarea></label><p class="admin-feedback" id="inventory-adjust-feedback" role="status" aria-live="polite"></p><div class="admin-form-actions"><button class="admin-button admin-button-light" type="button" data-inventory-dialog-close>Cancel</button><button class="admin-button admin-button-dark" type="submit">Review adjustment</button></div></form></dialog>`;

  const feedback = view.querySelector('#inventory-feedback');
  if (savedNotice?.isError) feedback.classList.add('is-error');
  view.querySelector('#inventory-search').addEventListener('input', (event) => {
    state.search = event.target.value;
    const search = event.target.value.trim().toLocaleLowerCase();
    const rows = [...view.querySelectorAll('[data-inventory-row]')];
    let count = 0;
    rows.forEach((row) => { row.hidden = !row.dataset.search.includes(search); if (!row.hidden) count += 1; });
    view.querySelector('#inventory-count').textContent = `${count} variants`;
  });
  view.querySelector('#inventory-stock-filter').addEventListener('change', async (event) => {
    state.stockStatus = event.target.value;
    await renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
  });
  view.querySelector('#inventory-category-filter').addEventListener('change', async (event) => {
    state.categoryId = event.target.value;
    await renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
  });

  const reportForm = view.querySelector('#inventory-report-filters');
  const periodInput = reportForm.elements.namedItem('period');
  periodInput.addEventListener('change', () => {
    if (periodInput.value === 'custom') return;
    setPeriod(periodInput.value);
    reportForm.elements.namedItem('fromDate').value = state.fromDate;
    reportForm.elements.namedItem('toDate').value = state.toDate;
  });
  ['fromDate', 'toDate'].forEach((name) => reportForm.elements.namedItem(name).addEventListener('change', () => { periodInput.value = 'custom'; }));
  reportForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(reportForm);
    state.period = fields.get('period');
    state.fromDate = fields.get('fromDate');
    state.toDate = fields.get('toDate');
    state.productId = fields.get('productId');
    state.reportCategoryId = fields.get('categoryId');
    state.movementType = fields.get('movementType');
    await renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
  });

  const thresholdForm = view.querySelector('#inventory-threshold-form');
  thresholdForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = thresholdForm.elements.namedItem('threshold');
    const button = thresholdForm.querySelector('[type="submit"]');
    if (!input.checkValidity()) { input.reportValidity(); return; }
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const value = await saveInventoryLowStockThreshold(input.value);
      state.notice = { text: `Low-stock threshold saved at ${value} units.` };
      await renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add('is-error');
      button.disabled = false;
      button.textContent = 'Save threshold';
    }
  });

  const adjustDialog = view.querySelector('#inventory-adjust-dialog');
  const adjustForm = view.querySelector('#inventory-adjust-form');
  const adjustmentInput = adjustForm.elements.namedItem('adjustment');
  const quantityInput = adjustForm.elements.namedItem('quantity');
  const setQuantityLabel = () => {
    const exactQuantity = adjustmentInput.value === 'correction' || adjustmentInput.value.endsWith('-set');
    view.querySelector('#inventory-adjust-quantity-label').textContent = exactQuantity ? 'New total quantity' : 'Units to adjust';
    quantityInput.min = exactQuantity ? '0' : '1';
  };
  adjustmentInput.addEventListener('change', setQuantityLabel);
  view.querySelectorAll('[data-inventory-dialog-close]').forEach((button) => button.addEventListener('click', () => adjustDialog.close()));
  adjustDialog.addEventListener('click', (event) => { if (event.target === adjustDialog) adjustDialog.close(); });
  let adjustmentInProgress = false;

  view.onclick = (event) => {
    const button = event.target.closest('[data-adjust-inventory]');
    if (!button) return;
    const variant = inventory.find((item) => item.id === button.dataset.adjustInventory);
    if (!variant) return;
    const product = relation(variant.product);
    adjustForm.elements.namedItem('variantId').value = variant.id;
    adjustForm.elements.namedItem('expectedQuantity').value = variant.stock;
    quantityInput.value = '';
    adjustForm.elements.namedItem('reason').value = '';
    adjustmentInput.value = 'increase';
    setQuantityLabel();
    view.querySelector('#inventory-adjust-item').textContent = `${product?.name ?? 'Product'} · ${variant.color} · ${variant.size} · SKU ${variant.sku || '—'} · Current stock ${variant.stock}`;
    view.querySelector('#inventory-adjust-feedback').textContent = '';
    view.querySelector('#inventory-adjust-feedback').classList.remove('is-error');
    view.querySelector('#inventory-adjust-preview').textContent = `Previous quantity: ${variant.stock}. Review the resulting quantity before saving.`;
    adjustDialog.showModal();
    quantityInput.focus();
  };

  adjustForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (adjustmentInProgress) return;
    adjustmentInProgress = true;
    const reviewButton = adjustForm.querySelector('[type="submit"]');
    reviewButton.disabled = true;
    const variantId = adjustForm.elements.namedItem('variantId').value;
    const expectedQuantity = Number(adjustForm.elements.namedItem('expectedQuantity').value);
    const variant = inventory.find((item) => item.id === variantId);
    const product = relation(variant?.product);
    const adjustFeedback = view.querySelector('#inventory-adjust-feedback');
    const reason = adjustForm.elements.namedItem('reason').value;
    let prepared;
    try {
      prepared = prepareInventoryAdjustment({ currentStock: expectedQuantity, adjustment: adjustmentInput.value, quantity: quantityInput.value, reason });
    } catch (error) {
      adjustFeedback.textContent = error.message;
      adjustFeedback.classList.add('is-error');
      adjustmentInProgress = false;
      reviewButton.disabled = false;
      return;
    }
    let confirmation;
    try {
      confirmation = await confirmAdminOperation({
        title: 'Confirm stock adjustment',
        description: `${product?.name ?? 'Product'} · ${variant?.color ?? ''} · ${variant?.size ?? ''}: ${prepared.previousQuantity} → ${prepared.newQuantity} (${prepared.changedQuantity > 0 ? '+' : ''}${prepared.changedQuantity}). ${movementLabel(prepared.movementType)}. Reason: ${prepared.reason}`,
        confirmLabel: 'Save adjustment',
        onConfirm: () => updateInventory(variantId, {
          expectedQuantity, adjustment: adjustmentInput.value, quantity: quantityInput.value, reason,
        }),
      });
    } catch (error) {
      adjustFeedback.textContent = error.message;
      adjustFeedback.classList.add('is-error');
      adjustmentInProgress = false;
      reviewButton.disabled = false;
      return;
    }
    if (!confirmation.confirmed) {
      adjustmentInProgress = false;
      reviewButton.disabled = false;
      return;
    }
    if (confirmation.error) {
      adjustFeedback.textContent = confirmation.error.message;
      adjustFeedback.classList.add('is-error');
      adjustmentInProgress = false;
      reviewButton.disabled = false;
      return;
    }
    adjustDialog.close();
    adjustmentInProgress = false;
    state.notice = { text: `Stock adjusted from ${confirmation.result.previous_quantity} to ${confirmation.result.new_quantity}. The movement was recorded.` };
    try {
      await renderInventoryPage({ escapeHtml, dateLabel, emptyState, metricCard, confirmAdminOperation });
    } catch (error) {
      feedback.textContent = `Stock was adjusted, but the inventory view could not refresh: ${error.message}`;
      feedback.classList.add('is-error');
    }
  });
}
