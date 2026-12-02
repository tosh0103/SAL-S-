export const ORDER_STATUSES = Object.freeze([
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
]);

const transitions = Object.freeze({
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: {
    delivery: ['shipped', 'cancelled'],
    pickup: ['delivered', 'cancelled'],
  },
  shipped: ['delivered'],
  delivered: [],
  cancelled: ['pending'],
});

export function getAvailableOrderStatuses(order) {
  const current = order?.status;
  if (!ORDER_STATUSES.includes(current)) return [];
  const available = transitions[current];
  const next = Array.isArray(available)
    ? available
    : available[order?.fulfillment_method] ?? [];
  return [current, ...next];
}

export function canTransitionOrderStatus(order, nextStatus) {
  return ORDER_STATUSES.includes(nextStatus)
    && getAvailableOrderStatuses(order).includes(nextStatus);
}
