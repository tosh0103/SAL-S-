export function setProductSelected(selectedIds, productId, isSelected) {
  if (isSelected) selectedIds.add(productId);
  else selectedIds.delete(productId);
}

export function setVisibleProductsSelected(selectedIds, visibleProductIds, isSelected) {
  for (const productId of visibleProductIds) setProductSelected(selectedIds, productId, isSelected);
}

export function getVisibleProductSelection(selectedIds, visibleProductIds) {
  const selectedVisibleCount = visibleProductIds.filter((id) => selectedIds.has(id)).length;
  return {
    selectedCount: selectedIds.size,
    allVisibleSelected: visibleProductIds.length > 0 && selectedVisibleCount === visibleProductIds.length,
    someVisibleSelected: selectedVisibleCount > 0 && selectedVisibleCount < visibleProductIds.length,
  };
}

export function clearProductSelection(selectedIds) {
  selectedIds.clear();
}
