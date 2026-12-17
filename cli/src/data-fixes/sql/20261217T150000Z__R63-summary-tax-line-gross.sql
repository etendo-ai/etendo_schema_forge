-- @id: R63-summary-tax-line-gross
-- @gap: N11
-- @risk: medium
-- @type: sql
-- @description: ETP-6323 — recompute the stored line gross (C_OrderLine / C_InvoiceLine.Line_Gross_Amount) of lines taxed with a SUMMARY tax (e.g. 21% -15%R), which kept a wrong gross; before-values are saved in etgo_r63_line_gross_backup.
--   Only the first line of @description reaches the ledger.

-- Context (ETP-6323, gap N11)
-- ---------------------------------------------------------------------------------------------
-- Line_Gross_Amount is a plain stored column written by the NEO line policy at create/update
-- time. Before ETP-6323 the Java side applied the summary tax's OWN rate (meaningless on a summary
-- row: 0, the VAT alone, ...) instead of its children, so a 100.00 line at 21% -15%R was stored
-- as 121.00 (or 100.00) instead of 106.00, and 135.00 at 21% -24%R as 135.00 instead of 130.95.
-- ETP-6323 fixes the code (TaxAmountCalculator.lineRate); this corrective repairs the lines saved
-- BEFORE the fix, for EVERY tenant (product decision 2026-12-17).
--
-- PREVENTIVE FRONT: the Java fix itself. There is no onboarding gap (a new tenant holds no lines),
-- so ONBOARDING_PROVISIONED_THROUGH is NOT bumped: the new tenant's @check returns 0 rows.
--
-- CORRECT VALUE
-- ---------------------------------------------------------------------------------------------
--   gross = round(LineNetAmt + LineNetAmt * SUM(child.Rate) / 100, C_Currency.StdPrecision)
-- over the CHILD taxes of the summary tax (Parent_Tax_ID), ALL of them, active or not (core's
-- C_INVOICELINETAX_INSERT / C_ORDERLINETAX_INSERT loop them with no IsActive filter, and so does
-- TaxAmountCalculator). Postgres round() on numeric is half-away-from-zero == Java HALF_UP. The
-- precision is the document currency's, not a hard-coded 2.
-- This is exact ONLY for "simple" summary taxes: every child BaseAmount='LNA', Cascade='N', not a
-- summary itself and with no C_TaxBase_ID. A summary tax with any other child (cascade, LNATAX,
-- tax-on-tax) needs the Java arithmetic: those lines are NEVER touched and are listed by @report.
--
-- WHAT IS UPDATED (all of the following must hold)
-- ---------------------------------------------------------------------------------------------
--   - the line's tax is a simple summary tax (above);
--   - stored gross <> 0 AND stored gross <> correct gross. A stored 0 is the legacy "not
--     maintained" state (8,912 of 8,928 order lines of one local tenant) and is left alone and
--     listed by @report;
--   - Gross_Unit_Price is NULL/0 (a positive one is a tax-included line: gross is its source);
--   - the header price list is NOT tax-included (there gross is the source of truth and the core
--     triggers would recompute net and tax from it);
--   - invoices only: Posted <> 'i' (posting in progress), and the invoice has NO record in a fiscal
--     system (SII aeatsii_facturas, Verifactu etvfac_c_invoice_verifactu, TicketBAI
--     tbai_syncinvoice). Those tables belong to optional modules, so they are read through
--     to_regclass-guarded dynamic SQL and simply ignored when absent. ANY row there counts as
--     "sent": the fix does not try to interpret each module's status codes.
-- Nothing else changes: C_Order/C_Invoice headers, grand totals, C_*Tax, payment schedules and
-- accounting do not derive from the line gross on a tax-excluded document. `updated` /
-- `updatedby` are NOT touched and cached PDFs are NOT invalidated (product decision).
--
-- TRIGGERS: an UPDATE of Line_Gross_Amount fires C_OrderLine_Trg(2) / C_InvoiceLine_Before_Trg /
-- C_InvoiceLine_Trg2, which rebuild C_*LineTax and (tax-included only) net and price. The two
-- UPDATEs therefore run between ad_disable_triggers() / ad_enable_triggers() (transaction-local,
-- same pattern as R1/R50/R55/R57): only the one column changes.
--
-- ROLLBACK: every row is first copied to etgo_r63_line_gross_backup(table_name, line_id,
-- old_gross, new_gross), one row per line (a line broken again later and re-fixed overwrites its row). To undo:
--   UPDATE c_orderline l SET line_gross_amount = b.old_gross FROM etgo_r63_line_gross_backup b
--    WHERE b.table_name = 'c_orderline' AND b.line_id = l.c_orderline_id;   -- same for c_invoiceline
-- (run it between ad_disable_triggers() / ad_enable_triggers()).
-- The backup table is plain SQL, outside the AD model: drop it by hand once no longer needed.
--
-- Idempotent: after the UPDATE, stored = correct, so @check finds nothing.

-- @check
-- >=1 row when at least one line of the tenant still carries a wrong gross.
WITH tx AS (
  SELECT p.c_tax_id, SUM(c.rate) AS srate
  FROM c_tax p
  JOIN c_tax c ON c.parent_tax_id = p.c_tax_id
  WHERE p.issummary = 'Y'
  GROUP BY p.c_tax_id
  HAVING NOT BOOL_OR(c.cascade = 'Y' OR COALESCE(c.baseamount, 'LNA') <> 'LNA'
                     OR c.issummary = 'Y' OR c.c_taxbase_id IS NOT NULL)
),
fiscal AS (
  SELECT unnest(string_to_array(COALESCE((xpath('/row/ids/text()', query_to_xml(
    'SELECT COALESCE(string_agg(c_invoice_id, '','') , '''') AS ids FROM ('
    || COALESCE(NULLIF(concat_ws(' UNION ALL ',
         CASE WHEN to_regclass('etvfac_c_invoice_verifactu') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM etvfac_c_invoice_verifactu' END,
         CASE WHEN to_regclass('aeatsii_facturas') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM aeatsii_facturas' END,
         CASE WHEN to_regclass('tbai_syncinvoice') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM tbai_syncinvoice' END), ''),
         'SELECT NULL::varchar AS c_invoice_id WHERE false')
    || ') f', false, true, '')))[1]::text, ''), ',')) AS c_invoice_id
)
SELECT 1
FROM c_orderline l
JOIN c_order o ON o.c_order_id = l.c_order_id
JOIN tx ON tx.c_tax_id = l.c_tax_id
JOIN c_currency cur ON cur.c_currency_id = o.c_currency_id
LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = o.m_pricelist_id
WHERE l.ad_client_id = :client_id
  AND o.ad_client_id = :client_id
  AND l.line_gross_amount <> 0
  AND l.line_gross_amount <> round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
  AND COALESCE(l.gross_unit_price, 0) = 0
  AND COALESCE(pl.istaxincluded, 'N') <> 'Y'
UNION ALL
SELECT 1
FROM c_invoiceline l
JOIN c_invoice i ON i.c_invoice_id = l.c_invoice_id
JOIN tx ON tx.c_tax_id = l.c_tax_id
JOIN c_currency cur ON cur.c_currency_id = i.c_currency_id
LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = i.m_pricelist_id
WHERE l.ad_client_id = :client_id
  AND i.ad_client_id = :client_id
  AND l.line_gross_amount <> 0
  AND l.line_gross_amount <> round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
  AND COALESCE(l.gross_unit_price, 0) = 0
  AND COALESCE(pl.istaxincluded, 'N') <> 'Y'
  AND COALESCE(i.posted, 'N') <> 'i'
  AND i.c_invoice_id NOT IN (SELECT c_invoice_id FROM fiscal WHERE c_invoice_id IS NOT NULL);

-- @apply
-- 1. Before-values table (plain SQL, outside the AD model; see ROLLBACK above).
CREATE TABLE IF NOT EXISTS etgo_r63_line_gross_backup (
  table_name  varchar(30)   NOT NULL,
  line_id     varchar(32)   NOT NULL,
  ad_client_id varchar(32)  NOT NULL,
  old_gross   numeric       NOT NULL,
  new_gross   numeric       NOT NULL,
  backed_up   timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, line_id)
);

-- 2. Save the value of every order line about to change.
INSERT INTO etgo_r63_line_gross_backup (table_name, line_id, ad_client_id, old_gross, new_gross)
SELECT 'c_orderline', l.c_orderline_id, l.ad_client_id, l.line_gross_amount,
       round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
FROM c_orderline l
JOIN c_order o ON o.c_order_id = l.c_order_id
JOIN (
  SELECT p.c_tax_id, SUM(c.rate) AS srate
  FROM c_tax p JOIN c_tax c ON c.parent_tax_id = p.c_tax_id
  WHERE p.issummary = 'Y'
  GROUP BY p.c_tax_id
  HAVING NOT BOOL_OR(c.cascade = 'Y' OR COALESCE(c.baseamount, 'LNA') <> 'LNA'
                     OR c.issummary = 'Y' OR c.c_taxbase_id IS NOT NULL)
) tx ON tx.c_tax_id = l.c_tax_id
JOIN c_currency cur ON cur.c_currency_id = o.c_currency_id
LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = o.m_pricelist_id
WHERE l.ad_client_id = :client_id
  AND o.ad_client_id = :client_id
  AND l.line_gross_amount <> 0
  AND l.line_gross_amount <> round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
  AND COALESCE(l.gross_unit_price, 0) = 0
  AND COALESCE(pl.istaxincluded, 'N') <> 'Y'
ON CONFLICT (table_name, line_id) DO UPDATE
  SET old_gross = EXCLUDED.old_gross, new_gross = EXCLUDED.new_gross, backed_up = now();

-- 3. Save the original value of every invoice line about to change.
INSERT INTO etgo_r63_line_gross_backup (table_name, line_id, ad_client_id, old_gross, new_gross)
SELECT 'c_invoiceline', l.c_invoiceline_id, l.ad_client_id, l.line_gross_amount,
       round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
FROM c_invoiceline l
JOIN c_invoice i ON i.c_invoice_id = l.c_invoice_id
JOIN (
  SELECT p.c_tax_id, SUM(c.rate) AS srate
  FROM c_tax p JOIN c_tax c ON c.parent_tax_id = p.c_tax_id
  WHERE p.issummary = 'Y'
  GROUP BY p.c_tax_id
  HAVING NOT BOOL_OR(c.cascade = 'Y' OR COALESCE(c.baseamount, 'LNA') <> 'LNA'
                     OR c.issummary = 'Y' OR c.c_taxbase_id IS NOT NULL)
) tx ON tx.c_tax_id = l.c_tax_id
JOIN c_currency cur ON cur.c_currency_id = i.c_currency_id
LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = i.m_pricelist_id
WHERE l.ad_client_id = :client_id
  AND i.ad_client_id = :client_id
  AND l.line_gross_amount <> 0
  AND l.line_gross_amount <> round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)
  AND COALESCE(l.gross_unit_price, 0) = 0
  AND COALESCE(pl.istaxincluded, 'N') <> 'Y'
  AND COALESCE(i.posted, 'N') <> 'i'
  AND i.c_invoice_id NOT IN (
    SELECT unnest(string_to_array(COALESCE((xpath('/row/ids/text()', query_to_xml(
      'SELECT COALESCE(string_agg(c_invoice_id, '','') , '''') AS ids FROM ('
      || COALESCE(NULLIF(concat_ws(' UNION ALL ',
           CASE WHEN to_regclass('etvfac_c_invoice_verifactu') IS NOT NULL
                THEN 'SELECT c_invoice_id FROM etvfac_c_invoice_verifactu' END,
           CASE WHEN to_regclass('aeatsii_facturas') IS NOT NULL
                THEN 'SELECT c_invoice_id FROM aeatsii_facturas' END,
           CASE WHEN to_regclass('tbai_syncinvoice') IS NOT NULL
                THEN 'SELECT c_invoice_id FROM tbai_syncinvoice' END), ''),
           'SELECT NULL::varchar AS c_invoice_id WHERE false')
      || ') f', false, true, '')))[1]::text, ''), ',')))
ON CONFLICT (table_name, line_id) DO UPDATE
  SET old_gross = EXCLUDED.old_gross, new_gross = EXCLUDED.new_gross, backed_up = now();

-- 4. Triggers off for the two single-column UPDATEs (transaction-local).
SELECT ad_disable_triggers();

-- 5. Order lines: set the gross to the value saved in step 2 (one source of truth). Only rows
--    written by THIS run match (b.backed_up = now(), the transaction start that steps 2/3 stamp),
--    so a stale backup row of an earlier run can never be applied to a line this run excludes.
UPDATE c_orderline l
SET line_gross_amount = b.new_gross
FROM etgo_r63_line_gross_backup b
WHERE b.table_name = 'c_orderline'
  AND b.line_id = l.c_orderline_id
  AND b.ad_client_id = :client_id
  AND l.ad_client_id = :client_id
  AND b.backed_up = now()
  AND l.line_gross_amount = b.old_gross
  AND l.line_gross_amount <> b.new_gross;

-- 6. Invoice lines, same.
UPDATE c_invoiceline l
SET line_gross_amount = b.new_gross
FROM etgo_r63_line_gross_backup b
WHERE b.table_name = 'c_invoiceline'
  AND b.line_id = l.c_invoiceline_id
  AND b.ad_client_id = :client_id
  AND l.ad_client_id = :client_id
  AND b.backed_up = now()
  AND l.line_gross_amount = b.old_gross
  AND l.line_gross_amount <> b.new_gross;

-- Re-enable AD triggers (pairs with ad_disable_triggers() above).
SELECT ad_enable_triggers();

-- @report
-- Read-only, runs after a successful @apply in the same transaction. Lists what the fix
-- deliberately left alone. Empty on a tenant with nothing to report.
WITH tx AS (
  SELECT p.c_tax_id, p.name AS tax_name, SUM(c.rate) AS srate,
         BOOL_OR(c.cascade = 'Y' OR COALESCE(c.baseamount, 'LNA') <> 'LNA'
                 OR c.issummary = 'Y' OR c.c_taxbase_id IS NOT NULL) AS complex
  FROM c_tax p
  JOIN c_tax c ON c.parent_tax_id = p.c_tax_id
  WHERE p.issummary = 'Y'
  GROUP BY p.c_tax_id, p.name
),
fiscal AS (
  SELECT unnest(string_to_array(COALESCE((xpath('/row/ids/text()', query_to_xml(
    'SELECT COALESCE(string_agg(c_invoice_id, '','') , '''') AS ids FROM ('
    || COALESCE(NULLIF(concat_ws(' UNION ALL ',
         CASE WHEN to_regclass('etvfac_c_invoice_verifactu') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM etvfac_c_invoice_verifactu' END,
         CASE WHEN to_regclass('aeatsii_facturas') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM aeatsii_facturas' END,
         CASE WHEN to_regclass('tbai_syncinvoice') IS NOT NULL
              THEN 'SELECT c_invoice_id FROM tbai_syncinvoice' END), ''),
         'SELECT NULL::varchar AS c_invoice_id WHERE false')
    || ') f', false, true, '')))[1]::text, ''), ',')) AS c_invoice_id
),
ln AS (
  SELECT 'order' AS kind, o.documentno, l.c_orderline_id AS line_id, tx.tax_name, tx.complex,
         l.line_gross_amount AS g,
         round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int) AS c,
         COALESCE(l.gross_unit_price, 0) > 0 AS has_gup,
         COALESCE(pl.istaxincluded, 'N') = 'Y' AS tax_incl,
         false AS posting, false AS fiscal_sent
  FROM c_orderline l
  JOIN c_order o ON o.c_order_id = l.c_order_id
  JOIN tx ON tx.c_tax_id = l.c_tax_id
  JOIN c_currency cur ON cur.c_currency_id = o.c_currency_id
  LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = o.m_pricelist_id
  WHERE l.ad_client_id = :client_id AND o.ad_client_id = :client_id
  UNION ALL
  SELECT 'invoice', i.documentno, l.c_invoiceline_id, tx.tax_name, tx.complex,
         l.line_gross_amount,
         round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int),
         COALESCE(l.gross_unit_price, 0) > 0,
         COALESCE(pl.istaxincluded, 'N') = 'Y',
         COALESCE(i.posted, 'N') = 'i',
         i.c_invoice_id IN (SELECT c_invoice_id FROM fiscal WHERE c_invoice_id IS NOT NULL)
  FROM c_invoiceline l
  JOIN c_invoice i ON i.c_invoice_id = l.c_invoice_id
  JOIN tx ON tx.c_tax_id = l.c_tax_id
  JOIN c_currency cur ON cur.c_currency_id = i.c_currency_id
  LEFT JOIN m_pricelist pl ON pl.m_pricelist_id = i.m_pricelist_id
  WHERE l.ad_client_id = :client_id AND i.ad_client_id = :client_id
)
SELECT kind || ' ' || documentno || ' line ' || line_id AS item,
       CASE
         WHEN complex THEN 'NOT recomputed: complex summary tax "' || tax_name
                           || '" (cascade / tax-on-tax); needs the Java arithmetic. Stored gross ' || g
         WHEN g = 0 THEN 'left alone: stored gross is 0 (not maintained); correct would be ' || c
         WHEN g = c THEN NULL
         WHEN has_gup THEN 'NOT fixed: tax-included line (gross unit price set). Stored ' || g || ', correct ' || c
         WHEN tax_incl THEN 'NOT fixed: tax-included price list. Stored ' || g || ', correct ' || c
         WHEN posting THEN 'NOT fixed: invoice posting in progress (posted=i). Stored ' || g || ', correct ' || c
         WHEN fiscal_sent THEN 'NOT fixed: invoice already registered with a fiscal system (SII/Verifactu/TicketBAI). Stored ' || g || ', correct ' || c
       END AS detail
FROM ln
WHERE complex OR g = 0 OR (g <> c AND (has_gup OR tax_incl OR posting OR fiscal_sent));
