-- @id: R59-bp-taxcategory-tenant-remap
-- @gap: U3
-- @risk: medium
-- @type: sql
-- @description: Point business partners and client taxes at the System BP tax categories and deactivate the per-client copies onboarding made, so the BP selects the withholding taxes the System taxes declare (ETP-6428)
--
-- Background
-- ----------
-- Until ETP-6428 onboarding imported GOClient's 23 C_BP_TaxCategory rows into every tenant
-- (OnboardingDatasetDefinition), while the taxes are System rows since ETP-4177. A System tax can
-- only reference a System category, so a business partner carrying a per-client copy (e.g.
-- "Servicios Profesionales Normal") never matched any tax: C_GETTAX ignored the category. The
-- categories now live at System (R59-bp-taxcategory-system / the Spanish_Fiscal_Taxes_Go dataset) with the same names.
--
-- What this does, per tenant:
--   1. remaps c_bpartner.so_bp_taxcategory_id / po_bp_taxcategory_id from a per-client category
--      to the System category of the SAME NAME (the 23 names below, fixed System ids);
--   2. does the same for any client-level c_tax.c_bp_taxcategory_id (Classic demo clients);
--   3. DEACTIVATES (never deletes) the per-client copies with those names, so the selector shows
--      each category once. Categories with any other name (a tenant's own) are left untouched and
--      listed in @report.
--
-- Prerequisites: com.etendoerp.go.template installed (C_BP_TaxCategory at access level 6).
-- Order: run R59-bp-taxcategory-system with --client 0 FIRST. @check does not depend on the System
-- rows (a SKIPPED_NOT_NEEDED would move the watermark past this fix forever); instead @apply raises
-- when a System twin is missing, which records FAILED (the watermark does not advance) and the next
-- run retries once the System fix has run.
--
-- ONBOARDING_PROVISIONED_THROUGH is NOT moved: a tenant onboarded after the deploy has no
-- per-client copies, so @check returns no row and it is recorded SKIPPED_NOT_NEEDED.
--
-- Idempotency: @check returns a row only while a matching per-client copy is active or still
-- referenced by a business partner or tax of the tenant; @apply's statements are guarded by the
-- same predicates, so a second run is SKIPPED_NOT_NEEDED and @apply alone changes 0 rows.

-- @check
WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
)
SELECT 1
FROM c_bp_taxcategory b
JOIN sys s ON s.name = b.name
WHERE b.ad_client_id = :client_id
  AND (b.isactive = 'Y'
    OR EXISTS (SELECT 1 FROM c_bpartner bp
               WHERE bp.ad_client_id = :client_id
                 AND (bp.so_bp_taxcategory_id = b.c_bp_taxcategory_id
                   OR bp.po_bp_taxcategory_id = b.c_bp_taxcategory_id))
    OR EXISTS (SELECT 1 FROM c_tax t
               WHERE t.ad_client_id = :client_id
                 AND t.c_bp_taxcategory_id = b.c_bp_taxcategory_id));

-- @apply
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM c_bp_taxcategory b
    JOIN (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
    ) AS s (id, name) ON s.name = b.name
    WHERE b.ad_client_id = :client_id
      AND NOT EXISTS (SELECT 1 FROM c_bp_taxcategory sb
                      WHERE sb.c_bp_taxcategory_id = s.id AND sb.ad_client_id = '0')
  ) THEN
    RAISE EXCEPTION 'R59: System BP tax categories missing. Run R59-bp-taxcategory-system with --client 0 first';
  END IF;
END $$;

WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
),
m AS (
  SELECT b.c_bp_taxcategory_id AS old_id, s.id AS new_id
  FROM c_bp_taxcategory b
  JOIN sys s ON s.name = b.name
  WHERE b.ad_client_id = :client_id
)
UPDATE c_bpartner bp
SET so_bp_taxcategory_id = m.new_id,
    updated = now(),
    updatedby = '0'
FROM m
WHERE bp.ad_client_id = :client_id
  AND bp.so_bp_taxcategory_id = m.old_id;

WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
),
m AS (
  SELECT b.c_bp_taxcategory_id AS old_id, s.id AS new_id
  FROM c_bp_taxcategory b
  JOIN sys s ON s.name = b.name
  WHERE b.ad_client_id = :client_id
)
UPDATE c_bpartner bp
SET po_bp_taxcategory_id = m.new_id,
    updated = now(),
    updatedby = '0'
FROM m
WHERE bp.ad_client_id = :client_id
  AND bp.po_bp_taxcategory_id = m.old_id;

WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
),
m AS (
  SELECT b.c_bp_taxcategory_id AS old_id, s.id AS new_id
  FROM c_bp_taxcategory b
  JOIN sys s ON s.name = b.name
  WHERE b.ad_client_id = :client_id
)
UPDATE c_tax t
SET c_bp_taxcategory_id = m.new_id,
    updated = now(),
    updatedby = '0'
FROM m
WHERE t.ad_client_id = :client_id
  AND t.c_bp_taxcategory_id = m.old_id;

WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
)
UPDATE c_bp_taxcategory b
SET isactive = 'N',
    updated = now(),
    updatedby = '0'
FROM sys s
WHERE b.ad_client_id = :client_id
  AND b.name = s.name
  AND b.isactive = 'Y';

-- @report
-- Per-client categories that are NOT one of the 23 System names: kept as they are (a tenant's own
-- category), listed so an operator can decide whether to merge them by hand.
WITH sys (id, name) AS (VALUES
    ('AA6A1E7409E74A7382478A822CD2B1E7', 'Actividades agrícolas y ganaderas en general'),
    ('F5C462E77B0B450FA23870A510B2D74B', 'Agencias de Publicidad'),
    ('F7FB7796D4474D368A6789C0BB4E099F', 'Arrendamientos con retención'),
    ('30C3F9C20F764CCFAED1490B5039E0F4', 'Arrendamientos con retención. No Residentes'),
    ('53A9D93DF9724FAD814F3508657AA87D', 'Arrendamientos sin retención'),
    ('C842ABFC1C8A449CA03698EB01CFFF41', 'Capital Mobiliario. Intereses'),
    ('6FE04AEDA57F419F92D567F0E003E049', 'Cesión derechos de imagen'),
    ('2649D3F27DDF4017AAD839DCFC2C52DF', 'Comercio Minorista'),
    ('18B8653C29EE47699BAE874CC5B8F9B6', 'Conferencias, seminarios, cursos y elab. obras científicas'),
    ('8FD87FD403204F15B8F49923E547F72A', 'Estimación objetiva por módulos (autónomos)'),
    ('35DDA3DDFE844869A25BF02EC7F3BB0C', 'No declarable SII'),
    ('E4AE844640AD4003B09B95E7D857937C', 'Prestación Servicio Super Reducido RDL 11/2022'),
    ('3F7199511AA140BB8C9CE54E6305F59E', 'Recargo de Equivalencia'),
    ('FFC905A3482944E7A2CDCAE21393A8FE', 'Revendedores'),
    ('CC1A9753076A4FB6A7F7FF6BB9B48FEF', 'Revendedores con Recargo de Equivalencia'),
    ('B0F860FA2572418CB9EF00110921A6AB', 'Régimen Especial Agrario sobre "bruto" (IVA Incl.) (12%)'),
    ('33AECF7BEABF449FB371E9ACB3FE9DB1', 'Régimen Especial Agrario sobre Base Imponible (10.5%)'),
    ('9B0630309621466F950BEF75CA909D3D', 'Régimen Especial Agrario sobre Base Imponible (12%)'),
    ('B282C0EFA7FE4D819A0986E3CAE1B3B0', 'Régimen Especial de Bienes Usados'),
    ('1FADFACFFB2C4FCC9C81B2D54B911324', 'Servicios Profesionales No Residentes'),
    ('B6DBAEBEE8404DF3B7547D30D1924320', 'Servicios Profesionales Normal'),
    ('6F1038F16666461C91EE6F9012AF78A6', 'Servicios Profesionales Reducido'),
    ('6D1175929103486886DF4DEC595ADE98', 'Servicios Profesionales Reducido RDL 8/2014')
)
SELECT b.name AS kept_client_category, b.c_bp_taxcategory_id AS id
FROM c_bp_taxcategory b
WHERE b.ad_client_id = :client_id
  AND b.isactive = 'Y'
  AND NOT EXISTS (SELECT 1 FROM sys s WHERE s.name = b.name)
ORDER BY b.name;
