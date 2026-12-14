-- @id: R61-sii-cause-exemption-dedupe
-- @gap: O1
-- @risk: low
-- @type: sql
-- @description: Deactivate the per-client copies of the AEAT SII exemption causes (E1-E6) that duplicate the shared System rows, so the invoice SIF "Causa de Exención" selector lists each cause once (ETP-6720)
--
-- Background
-- ----------
-- R17-sii-cause-exemption seeded E1-E6 in each SII-configured client. R40 later added the same six
-- causes as System rows (ad_client_id = '0'). The selector lists client + System rows, so every
-- client with R17's copies sees each cause twice. R17's @check only looked at the client's own rows,
-- so it kept creating copies after R40; it is retired in retired.json together with this fix.
-- (R40's header says the two sets coexist without visible duplicates. That is not the case.)
--
-- What this does, per tenant: DEACTIVATES (never deletes) the client's active, non-default rows that
-- are a standard copy AND have an active System row with the same key, name and taxtype. System rows
-- are matched by those values, never by id: the ids differ between environments (R40 generates them,
-- the module sourcedata ships fixed ones).
--
-- Not touched:
--   * C_Invoice / C_Tax (EM_Aeatsii_Cause_Exemption_ID). An existing document keeps its reference to
--     the now inactive row, which carries the same key, so what is sent to the AEAT does not change.
--     Updating C_Invoice would also fire the SII / VERI*FACTU / TicketBAI triggers.
--   * Rows the client customised (another key, name or taxtype, or isdefault = 'Y'). They stay active
--     and are listed in @report when the fix applies.
--
-- The six standard causes are spelled out below instead of being read from System: @check must not
-- depend on the System rows, because a SKIPPED_NOT_NEEDED would move the watermark past this fix
-- forever. When a System twin is missing or inactive, @apply raises, which records FAILED (the
-- watermark does not advance) and the next run retries; the client never loses its only options.
-- FAILED also halts that client's chain: its later fixes do not run until this one succeeds.
--
-- Before deploying, check that the six active System rows exist (expected: E1-E6):
--   SELECT key, name, taxtype FROM aeatsii_cause_exemption
--   WHERE ad_client_id = '0' AND isactive = 'Y' ORDER BY key;
-- If they are absent, run R40-aeatsii-cause-exemption-catalog with --client 0 before the full run.
-- R40 only checks (ad_client_id, key), so it helps only when the System row is ABSENT. If R40 reports
-- SKIPPED_NOT_NEEDED and this fix still raises, a System row is inactive or has another name or
-- taxtype than the list below: correct that row by hand, then run again.
--
-- A client with only customised rows has no standard copy: @check returns no row and it is recorded
-- SKIPPED_NOT_NEEDED. `ad_client_id <> '0'` keeps an explicit --client 0 run from deactivating the
-- System rows themselves.
--
-- ONBOARDING_PROVISIONED_THROUGH is NOT moved: onboarding does not import this table, so a new tenant
-- has no copies and is recorded SKIPPED_NOT_NEEDED.
--
-- Idempotency: @check, the guard and the UPDATE select the same active standard copies, so a second
-- run is SKIPPED_NOT_NEEDED and @apply alone changes 0 rows.

-- @check
WITH std (key, name, taxtype) AS (VALUES
    ('E1', 'Exenta por el artículo 20 de la Ley del IVA', 'IVA'),
    ('E2', 'Exenta por el artículo 21 de la Ley del IVA', 'IVA'),
    ('E3', 'Exenta por el artículo 22 de la Ley del IVA', 'IVA'),
    ('E4', 'Exenta por los artículos 23 y 24 de la Ley del IVA', 'IVA'),
    ('E5', 'Exenta por el artículo 25 de la Ley del IVA', 'IVA'),
    ('E6', 'Exenta por otra causa', 'IVA')
)
SELECT 1
FROM aeatsii_cause_exemption e
JOIN std s ON s.key = e.key AND s.name = e.name AND s.taxtype = e.taxtype
WHERE e.ad_client_id = :client_id
  AND e.ad_client_id <> '0'
  AND e.isactive = 'Y'
  AND e.isdefault = 'N';

-- @apply
DO $$
BEGIN
  IF EXISTS (
    WITH std (key, name, taxtype) AS (VALUES
        ('E1', 'Exenta por el artículo 20 de la Ley del IVA', 'IVA'),
        ('E2', 'Exenta por el artículo 21 de la Ley del IVA', 'IVA'),
        ('E3', 'Exenta por el artículo 22 de la Ley del IVA', 'IVA'),
        ('E4', 'Exenta por los artículos 23 y 24 de la Ley del IVA', 'IVA'),
        ('E5', 'Exenta por el artículo 25 de la Ley del IVA', 'IVA'),
        ('E6', 'Exenta por otra causa', 'IVA')
    )
    SELECT 1
    FROM aeatsii_cause_exemption e
    JOIN std s ON s.key = e.key AND s.name = e.name AND s.taxtype = e.taxtype
    WHERE e.ad_client_id = :client_id
      AND e.ad_client_id <> '0'
      AND e.isactive = 'Y'
      AND e.isdefault = 'N'
      AND NOT EXISTS (
        SELECT 1 FROM aeatsii_cause_exemption sys
        WHERE sys.ad_client_id = '0' AND sys.isactive = 'Y'
          AND sys.key = e.key AND sys.name = e.name AND sys.taxtype = e.taxtype)
  ) THEN
    RAISE EXCEPTION 'R61: active System SII exemption causes missing. Run R40-aeatsii-cause-exemption-catalog with --client 0 first. If R40 reports SKIPPED_NOT_NEEDED, a System row is inactive or differs in name or taxtype: correct it by hand';
  END IF;
END $$;

WITH std (key, name, taxtype) AS (VALUES
    ('E1', 'Exenta por el artículo 20 de la Ley del IVA', 'IVA'),
    ('E2', 'Exenta por el artículo 21 de la Ley del IVA', 'IVA'),
    ('E3', 'Exenta por el artículo 22 de la Ley del IVA', 'IVA'),
    ('E4', 'Exenta por los artículos 23 y 24 de la Ley del IVA', 'IVA'),
    ('E5', 'Exenta por el artículo 25 de la Ley del IVA', 'IVA'),
    ('E6', 'Exenta por otra causa', 'IVA')
)
UPDATE aeatsii_cause_exemption e
SET isactive = 'N',
    updated = now(),
    updatedby = '0'
FROM std s
WHERE s.key = e.key AND s.name = e.name AND s.taxtype = e.taxtype
  AND e.ad_client_id = :client_id
  AND e.ad_client_id <> '0'
  AND e.isactive = 'Y'
  AND e.isdefault = 'N'
  AND EXISTS (
    SELECT 1 FROM aeatsii_cause_exemption sys
    WHERE sys.ad_client_id = '0' AND sys.isactive = 'Y'
      AND sys.key = e.key AND sys.name = e.name AND sys.taxtype = e.taxtype);

-- @report
-- Every row still active for the client after @apply is one it customised: kept as it is, listed so an
-- operator can decide whether it should stay next to the System causes.
SELECT e.key AS kept_client_cause, e.name, e.taxtype, e.isdefault, e.aeatsii_cause_exemption_id AS id
FROM aeatsii_cause_exemption e
WHERE e.ad_client_id = :client_id
  AND e.ad_client_id <> '0'
  AND e.isactive = 'Y'
ORDER BY e.key, e.name;
