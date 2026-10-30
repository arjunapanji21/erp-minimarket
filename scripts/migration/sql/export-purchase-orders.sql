-- Historical POs (archive lane) — imported as received/closed without stock side-effects.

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
  po.id::text AS legacy_po_id,
  COALESCE(NULLIF(TRIM(po.po_number), ''), 'PO-' || po.id::text) AS po_number,
  COALESCE(NULLIF(TRIM(s.name), ''), 'Pemasok') AS vendor_name,
  COALESCE(NULLIF(TRIM(s.code), ''), '') AS vendor_code,
  COALESCE(po.po_date::text, po.created_at::date::text, CURRENT_DATE::text) AS order_date,
  COALESCE(NULLIF(TRIM(po.status), ''), 'completed') AS status,
  COALESCE(po.notes, '') AS notes,
  poi.id::text AS legacy_line_id,
  regexp_replace(
    COALESCE(NULLIF(TRIM(p.sku), ''), NULLIF(TRIM(p.name), ''), 'ITEM-' || poi.id::text),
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
  COALESCE(poi.quantity_ordered, 0)::numeric AS quantity,
  COALESCE(poi.unit_price, poi.hpp, 0)::numeric AS unit_price
FROM purchase_orders po
JOIN outlet o ON o.id = po.outlet_id
LEFT JOIN suppliers s ON s.id = po.supplier_id
JOIN purchase_order_items poi ON poi.purchase_order_id = po.id AND poi.deleted_at IS NULL
LEFT JOIN products p ON p.id = poi.product_id
LEFT JOIN product_uoms pu ON pu.id = poi.product_uom_id
LEFT JOIN uoms u ON u.id = COALESCE(pu.uom_id, p.base_uom_id)
WHERE po.deleted_at IS NULL
  AND COALESCE(po.status, '') NOT IN ('cancelled', 'canceled', 'draft', 'rejected')
ORDER BY po.po_date DESC NULLS LAST, po.id DESC, poi.id ASC;
