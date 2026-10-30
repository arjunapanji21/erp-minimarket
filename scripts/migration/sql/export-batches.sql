-- Remaining FIFO layers (quantity_remaining > 0) → opening_balance drafts in migration pack.
-- Does NOT change live qty on import (opening_balance is informative only).

WITH outlet AS (
  SELECT o.id
  FROM outlets o
  LEFT JOIN products p
    ON p.outlet_id = o.id
    AND p.deleted_at IS NULL
  WHERE o.deleted_at IS NULL
  GROUP BY o.id
  ORDER BY COUNT(p.id) DESC, o.id ASC
  LIMIT 1
)
SELECT
  b.id::text AS legacy_batch_id,
  regexp_replace(COALESCE(NULLIF(TRIM(p.sku), ''), 'SKU-' || p.id::text), E'[\\t\\r\\n]+', ' ', 'g') AS sku,
  COALESCE(b.quantity_remaining, 0)::numeric AS qty,
  COALESCE(b.cost_per_unit, 0)::numeric AS unit_cost,
  COALESCE(
    NULLIF(TRIM(b.batch_number), ''),
    NULLIF(TRIM(g.grn_number), ''),
    'BATCH-' || b.id::text
  ) AS batch_ref,
  COALESCE(b.received_date::text, g.receipt_date::text, CURRENT_DATE::text) AS received_date,
  COALESCE(NULLIF(TRIM(u.code), ''), NULLIF(TRIM(u.name), ''), 'pcs') AS unit,
  COALESCE(NULLIF(TRIM(g.grn_number), ''), '') AS grn_number,
  COALESCE(NULLIF(TRIM(s.name), ''), '') AS supplier_name
FROM stock_batches b
JOIN outlet o ON o.id = b.outlet_id
JOIN products p ON p.id = b.product_id AND p.deleted_at IS NULL
LEFT JOIN product_uoms pu ON pu.id = b.purchase_uom_id
LEFT JOIN uoms u ON u.id = COALESCE(pu.uom_id, p.base_uom_id)
LEFT JOIN goods_receipt_notes g ON g.id = b.grn_id AND g.deleted_at IS NULL
LEFT JOIN suppliers s ON s.id = g.supplier_id
WHERE COALESCE(b.quantity_remaining, 0) > 0
  AND b.deleted_at IS NULL
  AND COALESCE(b.is_active, TRUE) = TRUE
ORDER BY p.sku ASC, COALESCE(b.received_date, g.receipt_date, CURRENT_DATE) ASC, b.id ASC;
