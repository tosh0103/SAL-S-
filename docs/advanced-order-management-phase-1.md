# Advanced Order Management — Phase 1 policy

## Order permissions

The existing administrator helper treats every active `admin_users` row alike, regardless of its `role`. Phase 1 preserves that behavior rather than assigning new powers to `owner`, `admin`, or `staff`.

| Account | Read orders, items, and history | Use status-transition RPC | Set delivery fee | Direct order-table writes/deletes |
|---|---:|---:|---:|---:|
| Active owner | Yes | Yes | Yes | No |
| Active admin | Yes | Yes | Yes | No |
| Active staff | Yes | Yes | Yes | No |
| Inactive or missing admin row | No | No | No | No |
| Unauthenticated customer | No | No | No | No |

Checkout remains available to guests through the server-side `place-order` Edge Function. Its service role is used only by the trusted Edge Function RPC flow; the service-role credential is not sent to the browser. Role-specific staff restrictions are deferred until the owner approves a distinct matrix.

## Status transition policy

The existing six status values are retained. The database and admin selector use this transition graph:

| Current status | Allowed next status |
|---|---|
| `pending` | `confirmed`, `cancelled` |
| `confirmed` | `processing`, `cancelled` |
| `processing` — delivery | `shipped`, `cancelled` |
| `processing` — pickup | `delivered`, `cancelled` |
| `shipped` | `delivered` |
| `delivered` | None |
| `cancelled` | `pending` only |

Cancellation restores stock only before shipment/collection. Delivered orders cannot be cancelled through the status RPC; returns need a separately approved workflow. Reopening a cancelled order re-reserves stock and returns it to `pending`. If a historical order has an unlinked variant, cancellation/reopening is blocked for manual reconciliation rather than silently skipping stock.

## Checkout idempotency

New Edge Function calls hash normalized customer details, fulfilment method, and sorted variant/quantity lines with SHA-256. The private checkout request row stores that fingerprint. Reusing a request ID with a different fingerprint returns a conflict. Historical request rows keep a null fingerprint because their original payload is unavailable; their existing idempotent response behavior is preserved.

## Deployment and verification

Apply `202612020001_phase1_order_integrity.sql` before deploying the updated admin frontend and `place-order` Edge Function. The migration preserves the legacy service-role RPC signatures as wrappers for rollout compatibility. It does not change order records, snapshots, or status values. Verify active-role reads, denied direct table mutations, allowed/blocked transitions, rollback on stock failures, and same-key/different-payload retries against a staging Supabase project before production rollout.
