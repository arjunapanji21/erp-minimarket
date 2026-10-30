-- Readonly Alfarizqi → native inventory CSV shape (1 row / conversion; base fields repeated).
-- HPP = inventory_stocks.average_cost on base unit. Qty = base on-hand. No stock side-effects.

WITH outlet AS (
  -- Prefer the outlet with the most live SKUs (Alfarizqi AM); override via ETL --outlet-id.
  SELECT o.id
  FROM outlets o
  LEFT JOIN products p
    ON p.outlet_id = o.id
   AND p.deleted_at IS NULL
  WHERE o.deleted_at IS NULL
  GROUP BY o.id
  ORDER BY COUNT(p.id) DESC, o.id ASC
  LIMIT 1
),
stock AS (
  SELECT
    s.product_id,
    COALESCE(s.base_quantity, s.quantity, 0)::numeric AS qty,
    COALESCE(s.average_cost, 0)::numeric AS average_cost,
    COALESCE(s.reorder_point, 5)::numeric AS reorder_point
  FROM inventory_stocks s
  JOIN outlet o ON o.id = s.outlet_id
  WHERE s.deleted_at IS NULL
),
base_uom AS (
  SELECT DISTINCT ON (pu.product_id)
    pu.product_id,
    pu.id AS product_uom_id,
    COALESCE(NULLIF(TRIM(u.code), ''), NULLIF(TRIM(u.name), ''), 'pcs') AS unit_code,
    COALESCE(pu.conversion_rate, 1)::numeric AS conversion_rate,
    COALESCE(pu.selling_price, 0)::numeric AS selling_price,
    COALESCE(NULLIF(TRIM(pu.barcode), ''), '') AS barcode
  FROM product_uoms pu
  JOIN products p ON p.id = pu.product_id AND p.deleted_at IS NULL
  JOIN outlet o ON o.id = p.outlet_id
  LEFT JOIN uoms u ON u.id = pu.uom_id
  WHERE pu.deleted_at IS NULL
  ORDER BY
    pu.product_id,
    CASE WHEN p.base_uom_id IS NOT NULL AND pu.id = p.base_uom_id THEN 0 ELSE 1 END,
    COALESCE(pu.conversion_rate, 1)::numeric ASC,
    pu.id ASC
),
alt_uom AS (
  SELECT
    pu.product_id,
    pu.id AS product_uom_id,
    COALESCE(NULLIF(TRIM(u.code), ''), NULLIF(TRIM(u.name), ''), 'pcs') AS unit_code,
    COALESCE(pu.conversion_rate, 1)::numeric AS conversion_rate,
    COALESCE(pu.selling_price, 0)::numeric AS selling_price,
    COALESCE(NULLIF(TRIM(pu.barcode), ''), '') AS barcode
  FROM product_uoms pu
  JOIN products p ON p.id = pu.product_id AND p.deleted_at IS NULL
  JOIN outlet o ON o.id = p.outlet_id
  JOIN base_uom bu ON bu.product_id = pu.product_id
  LEFT JOIN uoms u ON u.id = pu.uom_id
  WHERE pu.deleted_at IS NULL
    AND pu.id <> bu.product_uom_id
)
SELECT
  regexp_replace(COALESCE(NULLIF(TRIM(p.sku), ''), 'SKU-' || p.id::text), E'[\\t\\r\\n]+', ' ', 'g') AS sku,
  regexp_replace(
    COALESCE(NULLIF(TRIM(p.name), ''), NULLIF(TRIM(p.sku), ''), 'SKU-' || p.id::text),
    E'[\\t\\r\\n]+',
    ' ',
    'g'
  ) AS name,
  COALESCE(regexp_replace(c.name, E'[\\t\\r\\n]+', ' ', 'g'), '') AS category,
  COALESCE(st.qty, 0) AS quantity,
  COALESCE(bu.selling_price, 0) AS sell_price,
  COALESCE(bu.unit_code, 'pcs') AS unit,
  COALESCE(st.reorder_point, 5) AS low_stock_threshold,
  CASE WHEN COALESCE(p.status, 'active') = 'active' THEN 'true' ELSE 'false' END AS show_on_public,
  COALESCE(p.status, 'active') AS status,
  COALESCE(bu.barcode, '') AS barcode,
  COALESCE(b.name, '') AS brand,
  '' AS description,
  COALESCE(st.average_cost, 0) AS hpp,
  COALESCE(alt.unit_code, '') AS conversion_unit,
  CASE
    WHEN alt.product_uom_id IS NULL THEN NULL
    ELSE ROUND(
      (
        COALESCE(alt.conversion_rate, 1)::numeric
        / NULLIF(COALESCE(bu.conversion_rate, 1)::numeric, 0)
      )::numeric,
      6
    )
  END AS conversion_factor,
  CASE
    WHEN alt.product_uom_id IS NULL THEN NULL
    ELSE COALESCE(alt.selling_price, 0)
  END AS conversion_sell_price,
  COALESCE(alt.barcode, '') AS conversion_barcode
FROM products p
JOIN outlet o ON o.id = p.outlet_id
JOIN base_uom bu ON bu.product_id = p.id
LEFT JOIN alt_uom alt ON alt.product_id = p.id
LEFT JOIN brands b ON b.id = p.brand_id AND b.deleted_at IS NULL
LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL
LEFT JOIN stock st ON st.product_id = p.id
WHERE p.deleted_at IS NULL
ORDER BY p.sku, alt.product_uom_id NULLS FIRST;
