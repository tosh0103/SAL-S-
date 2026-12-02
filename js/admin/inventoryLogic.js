const ADJUSTMENT_OPTIONS = Object.freeze({
  increase: { mode: 'increase', movementType: 'increase' },
  decrease: { mode: 'decrease', movementType: 'decrease' },
  correction: { mode: 'set', movementType: 'correction' },
  restock: { mode: 'increase', movementType: 'restock' },
  damaged: { mode: 'decrease', movementType: 'damaged' },
  lost: { mode: 'decrease', movementType: 'lost' },
  'other-increase': { mode: 'increase', movementType: 'other' },
  'other-decrease': { mode: 'decrease', movementType: 'other' },
  'other-set': { mode: 'set', movementType: 'other' },
});

export function prepareInventoryAdjustment({ currentStock, adjustment, quantity, reason }) {
  if (currentStock === null || currentStock === undefined || String(currentStock).trim() === '') {
    throw new Error('The current stock value is invalid. Refresh inventory and try again.');
  }
  if (quantity === null || quantity === undefined || String(quantity).trim() === '') {
    throw new Error('Enter a whole number greater than or equal to zero.');
  }
  const previousQuantity = Number(currentStock);
  const requestedQuantity = Number(quantity);
  const cleanReason = String(reason ?? '').trim();
  const operation = ADJUSTMENT_OPTIONS[adjustment];

  if (!Number.isInteger(previousQuantity) || previousQuantity < 0) {
    throw new Error('The current stock value is invalid. Refresh inventory and try again.');
  }
  if (!operation) throw new Error('Choose a valid stock adjustment.');
  if (!Number.isInteger(requestedQuantity) || requestedQuantity < 0) {
    throw new Error('Enter a whole number greater than or equal to zero.');
  }
  if (operation.mode !== 'set' && requestedQuantity === 0) {
    throw new Error('Enter a quantity greater than zero.');
  }
  if (!cleanReason) throw new Error('Enter a reason for this stock adjustment.');
  if (cleanReason.length > 500) throw new Error('The adjustment reason cannot exceed 500 characters.');

  const changedQuantity = operation.mode === 'increase'
    ? requestedQuantity
    : operation.mode === 'decrease'
      ? -requestedQuantity
      : requestedQuantity - previousQuantity;
  const newQuantity = previousQuantity + changedQuantity;
  if (newQuantity < 0) throw new Error('This adjustment would make stock negative.');
  if (changedQuantity === 0) throw new Error('The new quantity matches current stock; no movement is needed.');

  return {
    previousQuantity,
    changedQuantity,
    newQuantity,
    mode: operation.mode,
    movementType: operation.movementType,
    reason: cleanReason,
    quantity: requestedQuantity,
  };
}

export function summarizeInventory(inventory, lowStockThreshold, totalProducts = null) {
  const threshold = lowStockThreshold === null || lowStockThreshold === undefined
    ? null
    : Number(lowStockThreshold);
  const lowStock = threshold === null
    ? null
    : inventory.filter((variant) => Number(variant.stock) > 0 && Number(variant.stock) <= threshold).length;

  return {
    totalUnits: inventory.reduce((total, variant) => total + Number(variant.stock || 0), 0),
    productCount: totalProducts ?? new Set(inventory.map((variant) => variant.product_id)).size,
    variantCount: inventory.length,
    lowStockCount: lowStock,
    outOfStockCount: inventory.filter((variant) => Number(variant.stock) === 0).length,
    inventoryValuation: null,
  };
}

export function filterInventoryByStockStatus(inventory, threshold, status) {
  if (status === 'all') return [...inventory];
  if (status === 'out-of-stock') return inventory.filter((variant) => Number(variant.stock) === 0);
  if (status === 'low-stock') {
    if (threshold === null || threshold === undefined) return [];
    return inventory.filter((variant) => Number(variant.stock) > 0 && Number(variant.stock) <= Number(threshold));
  }
  if (status === 'in-stock') return inventory.filter((variant) => Number(variant.stock) > 0);
  return [...inventory];
}

export function summarizeInventoryMovements(movements) {
  return movements.reduce((summary, movement) => {
    const delta = Number(movement.quantity_changed) || 0;
    summary.movementCount += 1;
    if (delta > 0) summary.unitsAdded += delta;
    if (delta < 0) summary.unitsRemoved += Math.abs(delta);
    summary.netChange += delta;
    if (movement.movement_type === 'restock') summary.restockCount += 1;
    return summary;
  }, { movementCount: 0, unitsAdded: 0, unitsRemoved: 0, netChange: 0, restockCount: 0 });
}
