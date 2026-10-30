-- Readonly Alfarizqi suppliers → vendor import JSON (mapped in alfarizqi-etl.mjs).

SELECT
  s.id AS legacy_id,
  COALESCE(NULLIF(TRIM(s.code), ''), 'SUP-' || s.id::text) AS code,
  COALESCE(NULLIF(TRIM(s.name), ''), 'Supplier ' || s.id::text) AS name,
  'General Trading' AS category,
  COALESCE(NULLIF(TRIM(s.pic_name), ''), '') AS contact_person,
  COALESCE(NULLIF(TRIM(s.email), ''), '') AS email,
  COALESCE(
    NULLIF(TRIM(s.phone), ''),
    COALESCE(NULLIF(TRIM(s.pic_telp), ''), '')
  ) AS phone,
  '' AS city,
  COALESCE(NULLIF(TRIM(s.address), ''), '') AS address,
  '' AS tax_id,
  'NET 30' AS payment_terms,
  '' AS bank_name,
  '' AS bank_account,
  CASE
    WHEN COALESCE(s.status, 'active') = 'inactive' THEN 'on-hold'
    ELSE 'active'
  END AS status,
  '' AS notes
FROM suppliers s
WHERE s.deleted_at IS NULL
ORDER BY s.code NULLS LAST, s.id;
