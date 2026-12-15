-- @id: R62-cogs-ipv-expense-under-pg4
-- @gap: A12
-- @risk: medium
-- @type: sql
-- @description: Turn the Memo-type cost-of-sales and invoice-price-variance default accounts into Expense accounts under P.G.4 Aprovisionamientos, so the P&L shows the cost of sales, the Balance Sheet balances and the year close passes (ETP-6722)
--
-- Background
-- ----------
-- ETP-5222 wired C_AcctSchema_Default.P_COGS_Acct (99900000) and P_InvoicePriceVariance_Acct (99904000), both
-- AccountType 'M' (Memo) under node 999 "Otras cuentas". Every shipment and price-variance match posts there, and
-- a Memo account is outside everything that reads the ledger by type or tree:
--   * the P&L walks the report tree from PYG: node 999 hangs from neither PYG nor the balance root, so the cost
--     of sales is missing;
--   * the Balance Sheet books 129 as the balance of R/E accounts: the Memo debit is in neither side while its
--     credit (inventory) is, so the sheet is off by the Memo balance (91 of 137 prod tenants on 2026-12-14);
--   * the year close (core CreateRegFactAcct.balanceAmount) requires the E/R/A/L/O balance to be 0 and throws
--     BalanceIsNotBalanced otherwise; regularization only zeroes E/R, so a Memo COGS is never closed either.
--
-- What this does, per tenant and per accounting schema (through C_AcctSchema_Element, elementtype 'AC', so an
-- unwired element that shares the codes is never touched):
--   1. the Memo leaf accounts 99900000 / 99904000 (or their 5-digit forms 99900 / 99904 on older charts), plus any
--      Memo leaf that P_COGS_Acct / P_InvoicePriceVariance_Acct point at, are moved, in
--      the element's account tree, under the summary account 'P.G.4' (4. Aprovisionamientos) of the same element,
--      placed after its current children;
--   2. those same leaves get AccountType 'E'.
-- The two codes are matched because they carry postings even where the default was later rewired (ETP-5222 R34/R35);
-- a default that is already a non-Memo account (a tenant's own choice) is never touched. Posted data is not changed: fact_acct holds
-- no account type, so every report reads the new type and parent immediately.
-- The rest of the 999 branch (99902000, 99905000, 99908000…) and 904 "Cuenta de cuadre" stay Memo. @report lists
-- any Memo account still holding a balance: each of them keeps the year close of that tenant failing (ETP-6723).
-- A tenant whose chart has no 'P.G.4' gets step 2 only (the sheet balances and the year closes; the P&L still
-- misses the cost) and is listed in @report.
--
-- Preventive front: the GOClient chart (com.etendoerp.go referencedata/sampledata/GOClient C_ELEMENTVALUE.xml +
-- AD_TREENODE.xml) ships both leaves as 'E' under P.G.4, so a tenant onboarded after the deploy is born correct
-- and its @check returns no row. ONBOARDING_PROVISIONED_THROUGH is NOT moved.
--
-- Idempotency: @check returns a row only while one of those leaves is still Memo. @apply re-parents first (its
-- target set is the Memo leaves) and re-types after, in one transaction, so a second run is SKIPPED_NOT_NEEDED and
-- running the apply section again changes 0 rows.

-- @check
WITH ac AS (
  SELECT DISTINCT ase.c_acctschema_id, e.c_element_id, e.ad_tree_id
  FROM c_acctschema_element ase
  JOIN c_element e ON e.c_element_id = ase.c_element_id
  WHERE ase.ad_client_id = :client_id AND ase.elementtype = 'AC'
)
SELECT 1
FROM ac
JOIN c_elementvalue ev ON ev.c_element_id = ac.c_element_id
WHERE ev.accounttype = 'M'
  AND ev.issummary = 'N'
  AND (ev.value IN ('99900000', '99904000', '99900', '99904')
    OR ev.c_elementvalue_id IN (
      SELECT vc.account_id
      FROM c_acctschema_default d
      JOIN c_validcombination vc ON vc.c_validcombination_id IN (d.p_cogs_acct, d.p_invoicepricevariance_acct)
      WHERE d.ad_client_id = :client_id AND d.c_acctschema_id = ac.c_acctschema_id))
LIMIT 1;

-- @apply
-- 1. Re-parent the Memo default leaves under P.G.4 of their own element (before the re-type: the target is "still Memo").
WITH ac AS (
  SELECT DISTINCT ase.c_acctschema_id, e.c_element_id, e.ad_tree_id
  FROM c_acctschema_element ase
  JOIN c_element e ON e.c_element_id = ase.c_element_id
  WHERE ase.ad_client_id = :client_id AND ase.elementtype = 'AC'
), targets AS (
  SELECT DISTINCT ev.c_elementvalue_id, ac.c_element_id, ac.ad_tree_id
  FROM ac
  JOIN c_elementvalue ev ON ev.c_element_id = ac.c_element_id
  WHERE ev.accounttype = 'M'
    AND ev.issummary = 'N'
    AND (ev.value IN ('99900000', '99904000', '99900', '99904')
      OR ev.c_elementvalue_id IN (
        SELECT vc.account_id
        FROM c_acctschema_default d
        JOIN c_validcombination vc ON vc.c_validcombination_id IN (d.p_cogs_acct, d.p_invoicepricevariance_acct)
        WHERE d.ad_client_id = :client_id AND d.c_acctschema_id = ac.c_acctschema_id))
), heading AS (
  SELECT t.c_elementvalue_id AS node_id, t.ad_tree_id, h.c_elementvalue_id AS parent_id,
         (SELECT COALESCE(MAX(s.seqno), 0) FROM ad_treenode s
          WHERE s.ad_tree_id = t.ad_tree_id AND s.parent_id = h.c_elementvalue_id)
           + 10 * ROW_NUMBER() OVER (PARTITION BY t.ad_tree_id ORDER BY t.c_elementvalue_id) AS seqno
  FROM targets t
  JOIN c_elementvalue h ON h.c_element_id = t.c_element_id AND h.value = 'P.G.4' AND h.issummary = 'Y'
)
UPDATE ad_treenode tn
SET parent_id = hd.parent_id,
    seqno = hd.seqno,
    updated = now(),
    updatedby = '0'
FROM heading hd
WHERE tn.ad_tree_id = hd.ad_tree_id
  AND tn.node_id = hd.node_id
  AND tn.parent_id IS DISTINCT FROM hd.parent_id;

-- 2. Re-type them to Expense.
UPDATE c_elementvalue ev
SET accounttype = 'E',
    updated = now(),
    updatedby = '0'
WHERE ev.ad_client_id = :client_id
  AND ev.accounttype = 'M'
  AND ev.issummary = 'N'
  AND ev.c_element_id IN (
    SELECT ase.c_element_id FROM c_acctschema_element ase
    WHERE ase.ad_client_id = :client_id AND ase.elementtype = 'AC')
  AND (ev.value IN ('99900000', '99904000', '99900', '99904')
    OR ev.c_elementvalue_id IN (
      SELECT vc.account_id
      FROM c_acctschema_default d
      JOIN c_validcombination vc ON vc.c_validcombination_id IN (d.p_cogs_acct, d.p_invoicepricevariance_acct)
      WHERE d.ad_client_id = :client_id));

-- @report
-- (a) default accounts that are Expense now but did not move under P.G.4 (the chart has no P.G.4): the P&L still
--     misses them; (b) Memo accounts that still hold a balance: each keeps this tenant's year close failing.
SELECT 'not under P.G.4' AS issue, ev.value, ev.name, NULL::numeric AS balance
FROM c_acctschema_default d
JOIN c_acctschema_element ase ON ase.c_acctschema_id = d.c_acctschema_id AND ase.elementtype = 'AC'
JOIN c_element e ON e.c_element_id = ase.c_element_id
JOIN c_validcombination vc ON vc.c_validcombination_id IN (d.p_cogs_acct, d.p_invoicepricevariance_acct)
JOIN c_elementvalue ev ON ev.c_elementvalue_id = vc.account_id AND ev.c_element_id = ase.c_element_id
JOIN ad_treenode tn ON tn.ad_tree_id = e.ad_tree_id AND tn.node_id = ev.c_elementvalue_id
LEFT JOIN c_elementvalue p ON p.c_elementvalue_id = tn.parent_id
WHERE d.ad_client_id = :client_id
  AND ev.accounttype = 'E'
  AND COALESCE(p.value, '') <> 'P.G.4'
  AND COALESCE(p.value, '') LIKE '999%'  -- still in the 999 "Otras cuentas" branch
UNION ALL
SELECT 'memo balance blocks year close', ev.value, ev.name, SUM(f.amtacctdr - f.amtacctcr)
FROM fact_acct f
JOIN c_elementvalue ev ON ev.c_elementvalue_id = f.account_id
WHERE f.ad_client_id = :client_id
  AND ev.accounttype = 'M'
GROUP BY ev.value, ev.name
HAVING SUM(f.amtacctdr - f.amtacctcr) <> 0
ORDER BY 1, 2;
