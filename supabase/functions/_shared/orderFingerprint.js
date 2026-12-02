function normalizedItems(items) {
  if (!Array.isArray(items)) return items ?? null;
  return items.map((item) => ({
    variantId: typeof item?.variantId === 'string' ? item.variantId.toLowerCase() : item?.variantId ?? null,
    quantity: item?.quantity ?? null,
  })).sort((first, second) => {
    const idOrder = String(first.variantId ?? '').localeCompare(String(second.variantId ?? ''));
    return idOrder || String(first.quantity).localeCompare(String(second.quantity), undefined, { numeric: true });
  });
}

export async function fingerprintOrderRequest({
  name,
  phone,
  address,
  instructions,
  fulfillmentMethod,
  items,
}) {
  const payload = JSON.stringify({
    name: typeof name === 'string' ? name.trim() : '',
    phone: typeof phone === 'string' ? phone.trim() : '',
    address: fulfillmentMethod === 'delivery' && typeof address === 'string' ? address.trim() : '',
    instructions: typeof instructions === 'string' ? instructions.trim() : '',
    fulfillmentMethod,
    items: normalizedItems(items),
  });
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
