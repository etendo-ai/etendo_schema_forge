-- @id: R64-retained-earning-acct
-- @gap: ETP-6405
-- @risk: low
-- @type: sql
-- @description: ETP-6405 — set the accounting schema's retained earnings account (C_AcctSchema_GL.RetainedEarning_Acct) to account 120 (Remanente) where it is empty, so the Balance Sheet shows earlier years' result apart from 129 and the year close moves it there.
--   Only the first line of @description reaches the ledger.

-- Context (ETP-6405)
-- ---------------------------------------------------------------------------------------------
-- The GO onboarding left C_AcctSchema_GL.RetainedEarning_Acct empty. With it empty, the Balance
-- Sheet adds every not-yet-closed earlier fiscal year to 129 (result of the year), and the year
-- close leaves the result on 129. With it set:
--   - the Balance Sheet (interactive, report viewer and MCP) shows the current year's result on
--     129 and the earlier years' one on this account;
--   - the year close (core CreateRegFactAcct, called by GO's YearCloseHandler) also posts the
--     divide-up entry (Fact_Acct.FactAcctType = 'D', dated the year end) moving 129 to this
--     account. Undoing the close removes it. Product decision 2026-12-21: accepted.
--
-- PREVENTIVE FRONT: GOClient's C_ACCTSCHEMA_GL.xml (com.etendoerp.go) now carries the account,
-- so a new tenant's @check returns 0 rows (SKIPPED_NOT_NEEDED). ONBOARDING_PROVISIONED_THROUGH is
-- not moved.
--
-- THE ACCOUNT
-- ---------------------------------------------------------------------------------------------
-- A non-summary, active account of the schema's own chart (its 'AC' element) with code 12000000
-- (the GO chart) or 12000 (the short PGC code some tenants have), and an active valid combination
-- of the schema for it. Production 2026-12-21: 346 schemas have the 12000000 leaf and 2 the 12000
-- one, each with exactly one active combination; the few schemas with neither (non-PGC charts)
-- are left alone and listed by @report. A value already set is never touched.
--
-- Idempotency: @check and @apply select the same empty rows; a second run is SKIPPED_NOT_NEEDED.

-- @check
SELECT 1
FROM c_acctschema_gl gl
WHERE gl.ad_client_id = :client_id
  AND gl.retainedearning_acct IS NULL
LIMIT 1;

-- @apply
UPDATE c_acctschema_gl gl
SET retainedearning_acct = pick.vc_id,
    updated = now(),
    updatedby = '0'
FROM (
  SELECT g.c_acctschema_gl_id,
         (SELECT vc.c_validcombination_id
          FROM c_acctschema_element ase
          JOIN c_elementvalue ev ON ev.c_element_id = ase.c_element_id
          JOIN c_validcombination vc ON vc.account_id = ev.c_elementvalue_id
                                    AND vc.c_acctschema_id = g.c_acctschema_id
          WHERE ase.c_acctschema_id = g.c_acctschema_id
            AND ase.elementtype = 'AC'
            AND ev.ad_client_id = :client_id
            AND ev.value IN ('12000000', '12000')
            AND ev.issummary = 'N'
            AND ev.isactive = 'Y'
            AND vc.isactive = 'Y'
          ORDER BY length(ev.value) DESC, vc.c_validcombination_id
          LIMIT 1) AS vc_id
  FROM c_acctschema_gl g
  WHERE g.ad_client_id = :client_id
    AND g.retainedearning_acct IS NULL
) pick
WHERE gl.c_acctschema_gl_id = pick.c_acctschema_gl_id
  AND gl.ad_client_id = :client_id
  AND gl.retainedearning_acct IS NULL
  AND pick.vc_id IS NOT NULL;

-- @report
-- Schemas still without the account: their chart has no 12000000 / 12000 leaf with a valid
-- combination. The Balance Sheet keeps every unclosed year on 129 for them, as before.
SELECT s.name AS acct_schema, 'no 12000000/12000 leaf account with a valid combination' AS reason
FROM c_acctschema_gl gl
JOIN c_acctschema s ON s.c_acctschema_id = gl.c_acctschema_id
WHERE gl.ad_client_id = :client_id
  AND gl.retainedearning_acct IS NULL;
