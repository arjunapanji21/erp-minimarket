-- Historical GRNs (archive lane) — imported as posted without stock side-effects.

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
  g.id::text AS legacy_grn_id,
  COALESCE(NULLIF(TRIM(g.grn_number), ''), 'GRN-' || g.id::text) AS grn_number,
  COALESCE(po.id::text, '') AS legacy_po_id,
  COALESCE(NULLIF(TRIM(po.po_number), ''), '') AS po_number,
  COALESCE(NULLIF(TRIM(s.name), ''), 'Pemasok') AS vendor_name,
  COALESCE(g.receipt_date::text, g.created_at::date::text, CURRENT_DATE::text) AS receipt_date,
  COALESCE(NULLIF(TRIM(g.status), ''), 'posted') AS status,
  COALESCE(g.notes, '') AS notes,
  gi.id::text AS legacy_line_id,
  regexp_replace(
    COALESCE(NULLIF(TRIM(p.sku), ''), NULLIF(TRIM(p.name), ''), 'ITEM-' || gi.id::text),
    E'[\\t\\r\\n]+',
    ' ',
    'g'
  ) AS sku,
  regexp_replace(
    COALESCE(NULLIF(TRIM(p.name), ''), NULLIF(TRIM(p.sku), ''), 'Item'),
    E'[\\t\\r\\n]+',
    ' ',
    'g'
  ) AS description,
  COALESCE(NULLIF(TRIM(u.code), ''), NULLIF(TRIM(u.name), ''), 'pcs') AS unit,
  COALESCE(gi.quantity_ordered, 0)::numeric AS ordered_qty,
  COALESCE(gi.quantity_received, gi.quantity_ordered, 0)::numeric AS received_qty,
  COALESCE(gi.unit_price, gi.hpp, poi.unit_price, poi.hpp, b.cost_per_unit, 0)::numeric AS unit_cost
FROM goods_receipt_notes g
JOIN outlet o ON o.id = g.outlet_id
LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
LEFT JOIN suppliers s ON s.id = COALESCE(g.supplier_id, po.supplier_id)
JOIN goods_receipt_note_items gi ON gi.grn_id = g.id AND gi.deleted_at IS NULL
LEFT JOIN products p ON p.id = gi.product_id
LEFT JOIN product_uoms pu ON pu.id = gi.product_uom_id
LEFT JOIN uoms u ON u.id = COALESCE(pu.uom_id, p.base_uom_id)
LEFT JOIN purchase_order_items poi ON poi.id = gi.purchase_order_item_id
LEFT JOIN LATERAL (
  SELECT sb.cost_per_unit
  FROM stock_batches sb
  WHERE sb.grn_id = g.id
    AND sb.product_id = gi.product_id
    AND sb.deleted_at IS NULL
  ORDER BY sb.id
  LIMIT 1
) b ON TRUE
WHERE g.deleted_at IS NULL
  AND COALESCE(g.status, '') IN ('completed', 'pending', 'posted', 'received')
ORDER BY g.receipt_date DESC NULLS LAST, g.id DESC, gi.id ASC;
