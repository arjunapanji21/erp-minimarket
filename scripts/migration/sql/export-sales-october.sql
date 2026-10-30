-- Penjualan Oktober (arsip laporan) — 1 baris per item invoice.
-- Dipakai untuk omzet/laba kotor di app baru; impor TANPA potong stok
-- (qty katalog cutover sudah mencerminkan penjualan yang tersinkron ke DO).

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
  si.id::text AS legacy_sale_id,
  COALESCE(NULLIF(TRIM(si.invoice_number), ''), 'INV-' || si.id::text) AS sale_no,
  COALESCE(si.invoice_date::text, si.created_at::text) AS completed_at,
  COALESCE(NULLIF(TRIM(cr.cashier_name), ''), NULLIF(TRIM(u.name), ''), NULLIF(TRIM(u.username), ''), 'Kasir') AS cashier_name,
  COALESCE(NULLIF(TRIM(u.username), ''), lower(regexp_replace(COALESCE(cr.cashier_name, u.name, 'kasir'), '\s+', '.', 'g'))) AS cashier_username,
  COALESCE(si.cash_register_id::text, '') AS legacy_shift_id,
  COALESCE(NULLIF(TRIM(si.payment_method), ''), 'cash') AS payment_method,
  COALESCE(si.subtotal, 0)::numeric AS subtotal,
  COALESCE(si.discount_amount, 0)::numeric AS discount,
  COALESCE(si.tax_amount, 0)::numeric AS tax,
  COALESCE(si.total_amount, 0)::numeric AS total,
  COALESCE(si.paid_amount, si.total_amount, 0)::numeric AS tendered,
  COALESCE(si.change_amount, 0)::numeric AS change,
  sii.id::text AS legacy_line_id,
  regexp_replace(
    COALESCE(NULLIF(TRIM(p.sku), ''), 'SKU-' || COALESCE(sii.product_id::text, sii.id::text)),
    E'[\\t\\r\\n]+',
    ' ',
    'g'
  ) AS sku,
  regexp_replace(
    COALESCE(NULLIF(TRIM(sii.product_name), ''), NULLIF(TRIM(p.name), ''), 'Item'),
    E'[\\t\\r\\n]+',
    ' ',
    'g'
  ) AS name,
  COALESCE(NULLIF(TRIM(sii.uom_name), ''), NULLIF(TRIM(uom.code), ''), 'pcs') AS unit,
  COALESCE(sii.quantity, 0)::numeric AS quantity,
  COALESCE(sii.unit_price, 0)::numeric AS unit_price,
  COALESCE(sii.subtotal, sii.total, 0)::numeric AS line_total,
  COALESCE(sii.hpp_per_unit, sii.cost_price, 0)::numeric AS unit_cost
FROM sales_invoices si
JOIN outlet o ON o.id = si.outlet_id
LEFT JOIN cash_registers cr ON cr.id = si.cash_register_id
LEFT JOIN users u ON u.id = si.created_by
JOIN sales_invoice_items sii ON sii.sales_invoice_id = si.id AND sii.deleted_at IS NULL
LEFT JOIN products p ON p.id = sii.product_id
LEFT JOIN product_uoms pu ON pu.id = sii.product_uom_id
LEFT JOIN uoms uom ON uom.id = COALESCE(pu.uom_id, p.base_uom_id)
WHERE si.deleted_at IS NULL
  AND si.status = 'paid'
  AND si.invoice_date >= TIMESTAMP '__SALES_FROM__'
  AND si.invoice_date < TIMESTAMP '__SALES_TO__'
ORDER BY si.invoice_date ASC, si.id ASC, sii.id ASC;
