-- Shift kasir (cash_registers) untuk periode yang sama dengan penjualan historis.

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
  cr.id::text AS legacy_shift_id,
  COALESCE(NULLIF(TRIM(cr.cashier_name), ''), NULLIF(TRIM(u.name), ''), NULLIF(TRIM(u.username), ''), 'Kasir') AS cashier_name,
  COALESCE(NULLIF(TRIM(u.username), ''), lower(regexp_replace(COALESCE(cr.cashier_name, u.name, 'kasir'), '\s+', '.', 'g'))) AS cashier_username,
  COALESCE(cr.opened_at::text, cr.created_at::text) AS opened_at,
  COALESCE(cr.closed_at::text, '') AS closed_at,
  COALESCE(cr.opening_balance, 0)::numeric AS opening_cash,
  COALESCE(cr.expected_balance, 0)::numeric AS expected_cash,
  COALESCE(cr.actual_balance, cr.closing_balance)::numeric AS counted_cash,
  COALESCE(cr.difference, 0)::numeric AS variance,
  COALESCE(cr.shift_number, 0)::int AS shift_number,
  COALESCE(NULLIF(TRIM(cr.status), ''), 'closed') AS status,
  COALESCE(cr.notes, '') AS notes
FROM cash_registers cr
JOIN outlet o ON o.id = cr.outlet_id
LEFT JOIN users u ON u.id = cr.user_id
WHERE cr.deleted_at IS NULL
  AND cr.opened_at >= TIMESTAMP '__SALES_FROM__'
  AND cr.opened_at < TIMESTAMP '__SALES_TO__'
ORDER BY cr.opened_at ASC, cr.id ASC;
