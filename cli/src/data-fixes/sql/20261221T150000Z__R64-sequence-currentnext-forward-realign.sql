-- @id: R64-sequence-currentnext-forward-realign
-- @gap: N6
-- @risk: low
-- @type: sql
-- @description: ETP-6876 — raise CURRENTNEXT to the highest issued number plus one on the document series that retired fixes R31/R38/R39 rewound (only tenants whose ledger shows one of them APPLIED). Never lowers a counter, never touches a document.

-- Context (ETP-6876, gap N6)
-- ---------------------------------------------------------------------------------------------
-- R31-document-sequence-startno, R38-document-sequence-series-prefixes and R39-ap-invoice-fc-series
-- compare CURRENTNEXT with a literal (1000000, or 10000000 for some R31 series) in their @check and
-- write that literal back in their @apply. The literal matches only at tenant birth, so once a
-- tenant has issued documents the @check fires and the @apply rewinds the series. Their headers
-- assumed "no tenant is productive". Production run etendo-datafixes #31 (2026-12-15) applied R38
-- and R39 to a productive tenant holding FC1000000-FC1000002 and FV1000000-FV1000002: both series
-- went back to 1000000 and the next purchase invoice was proposed as FC1000000, a duplicate. The
-- three fixes are retired by ETP-6876 (retired.json). This fix repairs the series they rewound.
-- (R38 and R39 are newer than ONBOARDING_PROVISIONED_THROUGH, so a new tenant evaluates them on its
-- first pass; R31 is dated exactly at it and the runner skips <= watermark, so only older tenants
-- were exposed to R31.)
--
-- WHEN IT RUNS (a user's own numbering change is deliberate and is respected)
-- ---------------------------------------------------------------------------------------------
-- Users can edit prefix, starting number and next number in Settings > Document Sequence. So a
-- series is repaired only when BOTH hold:
--   1. The tenant's ledger (etgo_data_fix_history, System-owned: remediated_client_id, not
--      ad_client_id) has status APPLIED for a fix that wrote THAT series' CURRENTNEXT:
--        R31: AR Invoice, Standard Order, Purchase Order
--        R38: Purchase Order, Standard Order, AR Invoice, Factura Rectificativa (Ventas),
--             Factura Rectificativa (Compras)
--        R39: AP Invoice
--      Quotation is in none of them (R57/R58 only set prefix and STARTNO), so it is out of scope.
--   2. Only issued numbers as long as the current counter count: length(documentno) =
--      length(prefix) + length(currentnext). A restart at 1 (FV40 after FV1000005) or a jump to
--      another format (FV2026000001) is not mistaken for a rewind.
-- Then, for each such series, if CURRENTNEXT <= the highest issued number, CURRENTNEXT = that
-- number + 1. It never lowers a counter, and a re-run matches nothing.
--
-- REMAINING LIMIT: on an affected tenant, a deliberate change that keeps the same number of digits
-- still matches (the ledger says the fix ran, the width test cannot tell intent). The production
-- simulation is therefore reviewed tenant by tenant before applying.
--
-- NOT REPAIRED
-- ---------------------------------------------------------------------------------------------
--   - R31 also reset AP Payment, AR Receipt, MM Shipment, Secuencia TICKETBAI and the
--     DocumentNo_* counters, and R38 overwrote prefixes. R64 repairs none of that.
--   - A series with a suffix: its documentno is not prefix + digits, so nothing is counted.
--   - A duplicate that already exists (e.g. a draft that took the rewound number): documents are
--     never touched; renumbering is a manual decision per document.
--
-- WHAT COUNTS AS ISSUED
-- ---------------------------------------------------------------------------------------------
--   - C_Invoice and C_Order rows whose C_DocTypeTarget_ID points at a doctype with
--     DocNoSequence_ID = the series (not C_DocType_ID: a draft keeps '0' there). Every status counts,
--     drafts and voided included: a draft already holds its number.
--   - DOCUMENTNO = PREFIX + digits only, so FC and FCR (FV and FVR) never mix. The prefix is
--     matched LITERALLY, not as a regex (a tenant can edit it, ETP-5837; NULL prefix = '').
--   - A number whose max + 1 does not fit CURRENTNEXT (DECIMAL(10,0): above 9999999998) is ignored,
--     so a hand-typed one cannot overflow the UPDATE and FAIL the tenant's chain.
--
-- Preventive front: removing the cause is the retirement plus README rule 5 (sql/README.md); the
-- dataset already ships the series correct. ONBOARDING_PROVISIONED_THROUGH is not bumped.
-- Every statement is scoped by ad_client_id / remediated_client_id = :client_id.

-- @check
-- >=1 row while a series rewound by a retired fix has CURRENTNEXT at or below a number it issued.
WITH fix_series(name, fix_id) AS (
  VALUES
    ('AR Invoice', '20260902T120000Z__R31-document-sequence-startno'),
    ('AR Invoice', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Standard Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Standard Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Purchase Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Purchase Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Ventas)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Compras)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('AP Invoice', '20260922T120000Z__R39-ap-invoice-fc-series')
),
series AS (
  -- Only a series a retired fix wrote CURRENTNEXT of, and only on a tenant whose ledger shows that
  -- fix APPLIED. The ledger is System-owned: it is scoped by remediated_client_id, not ad_client_id.
  SELECT s.ad_sequence_id, s.name, COALESCE(s.prefix, '') AS prefix, s.currentnext
  FROM ad_sequence s
  WHERE s.ad_client_id = :client_id
    AND EXISTS (
      SELECT 1
      FROM fix_series f
      JOIN etgo_data_fix_history h ON h.fix_id = f.fix_id
      WHERE f.name = s.name
        AND h.remediated_client_id = :client_id
        AND h.status = 'APPLIED')
),
issued_documentno AS (
  SELECT dt.docnosequence_id AS ad_sequence_id, i.documentno
  FROM c_invoice i
  JOIN c_doctype dt ON dt.c_doctype_id = i.c_doctypetarget_id
  WHERE i.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
  UNION ALL
  SELECT dt.docnosequence_id, o.documentno
  FROM c_order o
  JOIN c_doctype dt ON dt.c_doctype_id = o.c_doctypetarget_id
  WHERE o.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
),
parsed AS (
  -- Same width as the current counter, literal prefix, then digits only. CASE, not AND: Postgres
  -- does not promise to evaluate the regex before the cast. The nested CASE drops a number whose
  -- max + 1 would overflow CURRENTNEXT (DECIMAL(10,0)).
  SELECT sr.ad_sequence_id,
         CASE WHEN length(d.documentno) = length(sr.prefix) + length(sr.currentnext::text)
                   AND left(d.documentno, length(sr.prefix)) = sr.prefix
                   AND substr(d.documentno, length(sr.prefix) + 1) ~ '^[0-9]{1,10}$'
              THEN CASE WHEN substr(d.documentno, length(sr.prefix) + 1)::numeric <= 9999999998
                        THEN substr(d.documentno, length(sr.prefix) + 1)::numeric END
         END AS issued_no
  FROM series sr
  JOIN issued_documentno d ON d.ad_sequence_id = sr.ad_sequence_id
),
issued AS (
  SELECT ad_sequence_id, max(issued_no) AS max_issued
  FROM parsed
  WHERE issued_no IS NOT NULL
  GROUP BY ad_sequence_id
)
SELECT 1
FROM series sr
JOIN issued i ON i.ad_sequence_id = sr.ad_sequence_id
WHERE sr.currentnext <= i.max_issued
LIMIT 1;

-- @apply
-- Forward-only: the `s.currentnext <= i.max_issued` guard is both the idempotency guard and the
-- safety guard. It never lowers a counter.
WITH fix_series(name, fix_id) AS (
  VALUES
    ('AR Invoice', '20260902T120000Z__R31-document-sequence-startno'),
    ('AR Invoice', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Standard Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Standard Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Purchase Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Purchase Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Ventas)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Compras)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('AP Invoice', '20260922T120000Z__R39-ap-invoice-fc-series')
),
series AS (
  -- Only a series a retired fix wrote CURRENTNEXT of, and only on a tenant whose ledger shows that
  -- fix APPLIED. The ledger is System-owned: it is scoped by remediated_client_id, not ad_client_id.
  SELECT s.ad_sequence_id, s.name, COALESCE(s.prefix, '') AS prefix, s.currentnext
  FROM ad_sequence s
  WHERE s.ad_client_id = :client_id
    AND EXISTS (
      SELECT 1
      FROM fix_series f
      JOIN etgo_data_fix_history h ON h.fix_id = f.fix_id
      WHERE f.name = s.name
        AND h.remediated_client_id = :client_id
        AND h.status = 'APPLIED')
),
issued_documentno AS (
  SELECT dt.docnosequence_id AS ad_sequence_id, i.documentno
  FROM c_invoice i
  JOIN c_doctype dt ON dt.c_doctype_id = i.c_doctypetarget_id
  WHERE i.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
  UNION ALL
  SELECT dt.docnosequence_id, o.documentno
  FROM c_order o
  JOIN c_doctype dt ON dt.c_doctype_id = o.c_doctypetarget_id
  WHERE o.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
),
parsed AS (
  -- Same width as the current counter, literal prefix, then digits only. CASE, not AND: Postgres
  -- does not promise to evaluate the regex before the cast. The nested CASE drops a number whose
  -- max + 1 would overflow CURRENTNEXT (DECIMAL(10,0)).
  SELECT sr.ad_sequence_id,
         CASE WHEN length(d.documentno) = length(sr.prefix) + length(sr.currentnext::text)
                   AND left(d.documentno, length(sr.prefix)) = sr.prefix
                   AND substr(d.documentno, length(sr.prefix) + 1) ~ '^[0-9]{1,10}$'
              THEN CASE WHEN substr(d.documentno, length(sr.prefix) + 1)::numeric <= 9999999998
                        THEN substr(d.documentno, length(sr.prefix) + 1)::numeric END
         END AS issued_no
  FROM series sr
  JOIN issued_documentno d ON d.ad_sequence_id = sr.ad_sequence_id
),
issued AS (
  SELECT ad_sequence_id, max(issued_no) AS max_issued
  FROM parsed
  WHERE issued_no IS NOT NULL
  GROUP BY ad_sequence_id
)
UPDATE ad_sequence s
SET currentnext = i.max_issued + 1,
    updated = now(),
    updatedby = '0'
FROM issued i
WHERE s.ad_client_id = :client_id
  AND s.ad_sequence_id = i.ad_sequence_id
  AND s.currentnext <= i.max_issued;

-- @report
-- Read-only, runs after a successful @apply in the same transaction. Post-condition check: lists
-- any in-scope series still at or below its highest issued number. THIS RESULT SHOULD ALWAYS BE
-- EMPTY; a non-empty detail on the APPLIED row means something raced the update.
WITH fix_series(name, fix_id) AS (
  VALUES
    ('AR Invoice', '20260902T120000Z__R31-document-sequence-startno'),
    ('AR Invoice', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Standard Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Standard Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Purchase Order', '20260902T120000Z__R31-document-sequence-startno'),
    ('Purchase Order', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Ventas)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('Factura Rectificativa (Compras)', '20260919T120000Z__R38-document-sequence-series-prefixes'),
    ('AP Invoice', '20260922T120000Z__R39-ap-invoice-fc-series')
),
series AS (
  -- Only a series a retired fix wrote CURRENTNEXT of, and only on a tenant whose ledger shows that
  -- fix APPLIED. The ledger is System-owned: it is scoped by remediated_client_id, not ad_client_id.
  SELECT s.ad_sequence_id, s.name, COALESCE(s.prefix, '') AS prefix, s.currentnext
  FROM ad_sequence s
  WHERE s.ad_client_id = :client_id
    AND EXISTS (
      SELECT 1
      FROM fix_series f
      JOIN etgo_data_fix_history h ON h.fix_id = f.fix_id
      WHERE f.name = s.name
        AND h.remediated_client_id = :client_id
        AND h.status = 'APPLIED')
),
issued_documentno AS (
  SELECT dt.docnosequence_id AS ad_sequence_id, i.documentno
  FROM c_invoice i
  JOIN c_doctype dt ON dt.c_doctype_id = i.c_doctypetarget_id
  WHERE i.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
  UNION ALL
  SELECT dt.docnosequence_id, o.documentno
  FROM c_order o
  JOIN c_doctype dt ON dt.c_doctype_id = o.c_doctypetarget_id
  WHERE o.ad_client_id = :client_id
    AND dt.ad_client_id = :client_id
),
parsed AS (
  -- Same width as the current counter, literal prefix, then digits only. CASE, not AND: Postgres
  -- does not promise to evaluate the regex before the cast. The nested CASE drops a number whose
  -- max + 1 would overflow CURRENTNEXT (DECIMAL(10,0)).
  SELECT sr.ad_sequence_id,
         CASE WHEN length(d.documentno) = length(sr.prefix) + length(sr.currentnext::text)
                   AND left(d.documentno, length(sr.prefix)) = sr.prefix
                   AND substr(d.documentno, length(sr.prefix) + 1) ~ '^[0-9]{1,10}$'
              THEN CASE WHEN substr(d.documentno, length(sr.prefix) + 1)::numeric <= 9999999998
                        THEN substr(d.documentno, length(sr.prefix) + 1)::numeric END
         END AS issued_no
  FROM series sr
  JOIN issued_documentno d ON d.ad_sequence_id = sr.ad_sequence_id
),
issued AS (
  SELECT ad_sequence_id, max(issued_no) AS max_issued
  FROM parsed
  WHERE issued_no IS NOT NULL
  GROUP BY ad_sequence_id
)
SELECT sr.name AS sequence_name,
       'STILL AT OR BELOW an issued number: currentnext=' || sr.currentnext
         || ' max issued=' || i.max_issued AS detail
FROM series sr
JOIN issued i ON i.ad_sequence_id = sr.ad_sequence_id
WHERE sr.currentnext <= i.max_issued;
