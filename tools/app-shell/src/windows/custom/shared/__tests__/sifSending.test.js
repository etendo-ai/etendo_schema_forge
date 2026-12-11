// @covers tools/app-shell/src/windows/custom/shared/sifSending.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPendingSifTargets,
  getSiiRecords,
  hasPendingSiiRecords,
  isAnySiiRecordAccepted,
  getSifBodyKey,
  getSifButtonLabelKey,
  getSifTbaiSuccessKey,
  getSifTbaiErrorKey,
} from '../sifSending.js';

// A TBAI adoption date safely in the past relative to the fixture invoice dates
// below, so these pre-ETP-5122 cases keep passing the (new) date gate.
const TBAI_RECORD = { tbaisystemdate: '2020-01-01T00:00:00.000Z' };

// ETP-5432 #3 — an SII cutover date (`useFiscalConfig().earliestSiiCutoverDate`)
// safely in the past relative to the fixture invoice/accounting dates below, so
// pre-ETP-5432 cases (written before the SII date gate existed) keep passing it.
const SII_CUTOVER_DATE = '2020-01-01T00:00:00.000Z';

describe('sifSending', () => {
  describe('getPendingSifTargets', () => {
    it('keeps only SII pending for purchase invoices with sii+tbai when nothing was sent yet', () => {
      assert.deepEqual(
        getPendingSifTargets('purchase-invoice', 'sii+tbai', {
          aeatsiiIssent: false,
          tbaiIssent: false,
          invoiceDate: '2026-01-01',
          accountingDate: '2026-01-01',
        }, null, TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: true, sendTbai: false },
      );
    });

    it('keeps both targets pending for sales invoices with sii+tbai when nothing was sent yet', () => {
      assert.deepEqual(
        getPendingSifTargets('sales-invoice', 'sii+tbai', {
          aeatsiiIssent: false,
          tbaiIssent: false,
          invoiceDate: '2026-01-01',
          accountingDate: '2026-01-01',
        }, null, TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: true, sendTbai: true },
      );
    });

    it('supports partial retry by keeping only the failed target pending', () => {
      assert.deepEqual(
        getPendingSifTargets('sales-invoice', 'sii+tbai', {
          aeatsiiIssent: true,
          tbaiIssent: false,
          invoiceDate: '2026-01-01',
          accountingDate: '2026-01-01',
        }, null, TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: false, sendTbai: true },
      );
    });

    it('treats Etendo Y values as already sent', () => {
      assert.deepEqual(
        getPendingSifTargets('sales-invoice', 'tbai', {
          tbaiIssent: 'Y',
          invoiceDate: '2026-01-01',
        }, null, TBAI_RECORD),
        { sendSii: false, sendTbai: false },
      );
    });

    // ETP-5122 — TBAI must not be offered on an invoice dated before the org's
    // TBAI adoption date, even when every other condition (profile, status,
    // not-yet-sent) says it should be pending.
    describe('TBAI adoption-date gate (ETP-5122)', () => {
      it('keeps TBAI pending when the invoice date is after the adoption date', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'tbai', {
            tbaiIssent: false,
            invoiceDate: '2026-06-15',
          }, null, { tbaisystemdate: '2026-01-01T00:00:00.000Z' }),
          { sendSii: false, sendTbai: true },
        );
      });

      // ETP-5700 — tbaisystemdate is an AD Date column, so it reaches the client as a bare
      // `yyyy-MM-dd`; the former UTC-midnight fixture only passed west of UTC.
      it('keeps TBAI pending when the invoice date equals the adoption date (inclusive)', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'tbai', {
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
          }, null, { tbaisystemdate: '2026-01-01' }),
          { sendSii: false, sendTbai: true },
        );
      });

      it('hides TBAI when the invoice date is before the adoption date', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'tbai', {
            tbaiIssent: false,
            invoiceDate: '2025-12-31',
          }, null, { tbaisystemdate: '2026-01-01T00:00:00.000Z' }),
          { sendSii: false, sendTbai: false },
        );
      });

      it('hides TBAI when no TBAI config (or adoption date) is available at all', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'tbai', {
            tbaiIssent: false,
            invoiceDate: '2026-06-15',
          }, null, null),
          { sendSii: false, sendTbai: false },
        );
      });
    });

    // ETP-5432 #3 — SII used to have NO date gate here at all, so "Enviar a SIF"
    // offered to send an invoice dated before the org was ever SII-enrolled
    // (live-tested on invoice 10000075: accountingDate 22/09/2026, fechaAcogidaSII
    // 24/09/2026). ETP-6598: the reference date is direction-specific, like Classic's
    // SendInvoicesGroupsToAEAT / FacturasEventHandler — sales compare `invoiceDate`,
    // purchases compare `accountingDate` — against the `siiCutoverDate` 6th parameter.
    describe('SII cutover-date gate (ETP-5432 #3, ETP-6598)', () => {
      it('keeps SII pending for a sale whose invoice date is after the cutover date', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-25',
          }, null, null, '2026-09-24T00:00:00.000Z'),
          { sendSii: true, sendTbai: false },
        );
      });

      // ETP-5700 — fechaAcogidaSII is an AD Date column, so it reaches the client as a bare
      // `yyyy-MM-dd`; the former UTC-midnight fixture only passed west of UTC.
      it('keeps SII pending for a sale whose invoice date equals the cutover date (inclusive)', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-24',
          }, null, null, '2026-09-24'),
          { sendSii: true, sendTbai: false },
        );
      });

      it('hides SII when the purchase accounting date is before the cutover date (ETP-5432 live case: invoice 10000075)', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii', {
            aeatsiiIssent: false,
            accountingDate: '2026-09-22',
          }, null, null, '2026-09-24T00:00:00.000Z'),
          { sendSii: false, sendTbai: false },
        );
      });

      it('hides SII when no SII cutover date is available at all (fail-safe)', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-25',
            accountingDate: '2026-09-25',
          }, null, null, null),
          { sendSii: false, sendTbai: false },
        );
      });

      it('ETP-6598: a sale invoiced before the cutover but accounted after it is NOT pending', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-22',
            accountingDate: '2026-09-25',
          }, null, null, '2026-09-24'),
          { sendSii: false, sendTbai: false },
        );
      });

      it('ETP-6598: a sale invoiced after the cutover but accounted before it IS pending', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-25',
            accountingDate: '2026-09-22',
          }, null, null, '2026-09-24'),
          { sendSii: true, sendTbai: false },
        );
      });

      it('purchases keep booking by accountingDate — invoiced before the cutover, accounted after it, IS pending', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-22',
            accountingDate: '2026-09-25',
          }, null, null, '2026-09-24'),
          { sendSii: true, sendTbai: false },
        );
      });

      it('purchases keep booking by accountingDate — invoiced after the cutover, accounted before it, stays hidden', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii', {
            aeatsiiIssent: false,
            invoiceDate: '2026-09-25',
            accountingDate: '2026-09-22',
          }, null, null, '2026-09-24T00:00:00.000Z'),
          { sendSii: false, sendTbai: false },
        );
      });
    });

    // ETP-5087: purchase-invoice TBAI eligibility follows the active TBAI config's territory.
    describe('TBAI territory gate (ETP-5087)', () => {
      it('includes TBAI for a purchase invoice when the TBAI territory is Bizkaia', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, 'BIZKAIA', TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: true },
        );
      });

      it('excludes TBAI for a purchase invoice when the TBAI territory is Alava', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, 'ARABA', TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('excludes TBAI for a purchase invoice when the TBAI territory is Gipuzkoa', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, 'GIPUZKOA', TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('keeps TBAI available for a sales invoice regardless of territory', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, 'ARABA', TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: true },
        );
      });

      it('does not break and excludes TBAI for a purchase invoice when no TBAI config exists (territory null)', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });
    });

    // ETP-5272: a registry-error correction (`aeatsiiErrorRegistral`) must reopen
    // the SII target even when `aeatsiiIssent` stays `true` forever (the classic
    // backend never resets it after the correction cycle). The two flags are
    // ORed independently — either one alone is enough to make sendSii pending.
    describe('registry-error correction gate (ETP-5272)', () => {
      it('reopens SII when already sent and a registral error correction is pending', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: true,
            aeatsiiErrorRegistral: true,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('reopens SII using the raw AD Y flags for both aeatsiiIssent and aeatsiiErrorRegistral', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: 'Y',
            aeatsiiErrorRegistral: 'Y',
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('keeps SII hidden when already sent and there is no pending registral error (false)', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: true,
            aeatsiiErrorRegistral: false,
            invoiceDate: '2026-01-01',
          }, null, TBAI_RECORD),
          { sendSii: false, sendTbai: false },
        );
      });

      it('keeps SII hidden when already sent and aeatsiiErrorRegistral is absent', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: true,
            invoiceDate: '2026-01-01',
          }, null, TBAI_RECORD),
          { sendSii: false, sendTbai: false },
        );
      });

      it('keeps SII pending when not yet sent and a registral error is also (independently) pending', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii', {
            aeatsiiIssent: false,
            aeatsiiErrorRegistral: true,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('does not let aeatsiiErrorRegistral affect the TBAI target', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii+tbai', {
            aeatsiiIssent: true,
            aeatsiiErrorRegistral: true,
            tbaiIssent: true,
            invoiceDate: '2026-06-15',
            accountingDate: '2026-06-15',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );

        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii+tbai', {
            aeatsiiIssent: true,
            aeatsiiErrorRegistral: true,
            tbaiIssent: false,
            invoiceDate: '2026-06-15',
            accountingDate: '2026-06-15',
          }, null, TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: true },
        );
      });

      it('reopens SII for a purchase invoice too (this module is shared, not sales-only)', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: true,
            aeatsiiErrorRegistral: true,
            tbaiIssent: false,
            invoiceDate: '2026-01-01',
            accountingDate: '2026-01-01',
          }, 'BIZKAIA', TBAI_RECORD, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: true },
        );
      });
    });

    // ETP-5122 + ETP-5087 combined: territory and date are independent gates,
    // ANDed together — TBAI is only pending when BOTH the territory qualifies
    // (Bizkaia, for a purchase document) AND the invoice date is on/after the
    // org's adoption date.
    describe('territory + date combined gate (ETP-5122 + ETP-5087)', () => {
      const ADOPTED = { tbaisystemdate: '2026-01-01T00:00:00.000Z' };

      it('shows TBAI for a purchase invoice in Bizkaia dated after adoption', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-06-15',
            accountingDate: '2026-06-15',
          }, 'BIZKAIA', ADOPTED, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: true },
        );
      });

      it('hides TBAI for a purchase invoice in Bizkaia dated before adoption', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2025-12-31',
            accountingDate: '2025-12-31',
          }, 'BIZKAIA', ADOPTED, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('hides TBAI for a purchase invoice outside Bizkaia even when dated after adoption', () => {
        assert.deepEqual(
          getPendingSifTargets('purchase-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2026-06-15',
            accountingDate: '2026-06-15',
          }, 'ARABA', ADOPTED, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });

      it('hides TBAI for a sales invoice (territory irrelevant) dated before adoption', () => {
        assert.deepEqual(
          getPendingSifTargets('sales-invoice', 'sii+tbai', {
            aeatsiiIssent: false,
            tbaiIssent: false,
            invoiceDate: '2025-12-31',
            accountingDate: '2025-12-31',
          }, null, ADOPTED, SII_CUTOVER_DATE),
          { sendSii: true, sendTbai: false },
        );
      });
    });
  });

  // ETP-6284 (CP-42/CP-43): an import invoice is sent as several SII records (forwarder F1 + one
  // F5 per DUA); `aeatsiiRecords` carries the latest state of each one.
  describe('per-record SII state (ETP-6284)', () => {
    const F5_OK = { type: 'F5', number: '26ES01', estado: 'CO', accepted: true, pending: false };
    const F1_KO = { type: 'F1', number: 'FWD-77', estado: 'IN', accepted: false, pending: true };
    const F1_OK = { type: 'F1', number: 'FWD-77', estado: 'CO', accepted: true, pending: false };
    const sentImport = records => ({
      aeatsiiIssent: true,
      aeatsiiErrorRegistral: false,
      aeatsiiEstado: 'IN',
      aeatsiiRecords: records,
      invoiceDate: '2026-01-01',
      accountingDate: '2026-01-01',
    });

    it('offers Send to SII on a sent invoice with a record the AEAT rejected', () => {
      assert.deepEqual(
        getPendingSifTargets('purchase-invoice', 'sii', sentImport([F5_OK, F1_KO]), null,
          TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: true, sendTbai: false },
      );
    });

    it('does not offer Send to SII once every record is accepted', () => {
      assert.deepEqual(
        getPendingSifTargets('purchase-invoice', 'sii',
          { ...sentImport([F5_OK, F1_OK]), aeatsiiEstado: 'CO' }, null, TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: false, sendTbai: false },
      );
    });

    it('does not treat a failed modification of an accepted record as pending', () => {
      const rejectedA1 = { ...F1_KO, pending: false };
      assert.equal(hasPendingSiiRecords(sentImport([F5_OK, rejectedA1])), false);
    });

    it('enables the registral flag when any record is accepted even if the header is IN', () => {
      assert.equal(isAnySiiRecordAccepted(sentImport([F5_OK, F1_KO])), true);
      assert.equal(isAnySiiRecordAccepted(sentImport([F1_KO])), false);
    });

    it('reads the stored pending flag of a list row, which carries no records', () => {
      assert.equal(hasPendingSiiRecords({ eTGOSiiPendingRecords: true }), true);
      assert.equal(hasPendingSiiRecords({ eTGOSiiPendingRecords: 'Y' }), true);
      assert.equal(hasPendingSiiRecords({ eTGOSiiPendingRecords: false }), false);
      assert.deepEqual(
        getPendingSifTargets('purchase-invoice', 'sii',
          { ...sentImport(undefined), eTGOSiiPendingRecords: true }, null, TBAI_RECORD, SII_CUTOVER_DATE),
        { sendSii: true, sendTbai: false },
      );
    });

    it('lets the records decide over the flag when both are present', () => {
      assert.equal(hasPendingSiiRecords({ ...sentImport([F5_OK, F1_OK]), eTGOSiiPendingRecords: true }), false);
    });

    it('falls back to the header status without per-record data', () => {
      assert.equal(isAnySiiRecordAccepted({ aeatsiiEstado: 'CO' }), true);
      assert.equal(isAnySiiRecordAccepted({ aeatsiiEstado: 'AE' }), true);
      assert.equal(isAnySiiRecordAccepted({ aeatsiiEstado: 'IN' }), false);
      assert.equal(isAnySiiRecordAccepted(null), false);
      assert.deepEqual(getSiiRecords({ aeatsiiRecords: 'bad' }), []);
      assert.equal(hasPendingSiiRecords({}), false);
    });
  });

  describe('getSifBodyKey', () => {
    it('uses the combined confirmation copy when both targets are pending (sales)', () => {
      assert.equal(getSifBodyKey('sales-invoice', { sendSii: true, sendTbai: true }), 'sendToSifBodyBoth');
    });

    it('uses the TBAI confirmation copy when only TBAI is pending (sales)', () => {
      assert.equal(getSifBodyKey('sales-invoice', { sendSii: false, sendTbai: true }), 'sendToSifBodyTbai');
    });

    it('uses the SII confirmation copy when SII is the only pending target', () => {
      assert.equal(getSifBodyKey('sales-invoice', { sendSii: true, sendTbai: false }), 'sendToSifBodySii');
    });

    it('uses the SII confirmation copy for purchase invoices too, when SII is the only pending target', () => {
      assert.equal(getSifBodyKey('purchase-invoice', { sendSii: true, sendTbai: false }), 'sendToSifBodySii');
    });

    // ETP-5027: purchase-invoice TBAI is always Batuz (fiscalTargets.js only ever
    // grants it under the Bizkaia territory — ETP-5087), so the confirmation copy
    // must say "Batuz", never the generic "TicketBAI" wording sales invoices use.
    it('uses the Batuz-specific copy when only TBAI is pending for a purchase invoice', () => {
      assert.equal(getSifBodyKey('purchase-invoice', { sendSii: false, sendTbai: true }), 'sendToSifBodyTbaiPurchase');
    });

    it('uses the combined SII + Batuz copy when both targets are pending for a purchase invoice', () => {
      assert.equal(getSifBodyKey('purchase-invoice', { sendSii: true, sendTbai: true }), 'sendToSifBodyBothPurchase');
    });

    it('keeps the generic TicketBAI wording for sales invoices even when both targets are pending', () => {
      assert.equal(getSifBodyKey('sales-invoice', { sendSii: true, sendTbai: true }), 'sendToSifBodyBoth');
      assert.equal(getSifBodyKey('sales-invoice', { sendSii: false, sendTbai: true }), 'sendToSifBodyTbai');
    });
  });

  // ETP-5087: the RESULT copy must follow the same purchase/sales split the
  // confirmation copy uses — the modal used to report "Enviado a TicketBAI
  // correctamente." for an invoice the user had just confirmed sending to Batuz.
  // ETP-5700 — the action caption names the system the invoice is pending for,
  // instead of the generic "Enviar a SIF".
  describe('getSifButtonLabelKey', () => {
    it('names SII alone on a sales invoice', () => {
      assert.equal(getSifButtonLabelKey('sales-invoice', { sendSii: true, sendTbai: false }), 'sendToSifLabelSii');
    });

    it('names TBAI alone on a sales invoice', () => {
      assert.equal(getSifButtonLabelKey('sales-invoice', { sendSii: false, sendTbai: true }), 'sendToSifLabelTbai');
    });

    it('names both systems on a sales invoice pending for SII and TBAI', () => {
      assert.equal(getSifButtonLabelKey('sales-invoice', { sendSii: true, sendTbai: true }), 'sendToSifLabelBoth');
    });

    it('names SII alone on a purchase invoice', () => {
      assert.equal(getSifButtonLabelKey('purchase-invoice', { sendSii: true, sendTbai: false }), 'sendToSifLabelSii');
    });

    it('names Batuz, not TBAI, on a purchase invoice (Bizkaia only — ETP-5087)', () => {
      assert.equal(getSifButtonLabelKey('purchase-invoice', { sendSii: false, sendTbai: true }), 'sendToSifLabelTbaiPurchase');
      assert.equal(getSifButtonLabelKey('purchase-invoice', { sendSii: true, sendTbai: true }), 'sendToSifLabelBothPurchase');
    });

    it('falls back to the SII caption when nothing is pending or targets are missing', () => {
      assert.equal(getSifButtonLabelKey('sales-invoice', { sendSii: false, sendTbai: false }), 'sendToSifLabelSii');
      assert.equal(getSifButtonLabelKey('sales-invoice'), 'sendToSifLabelSii');
    });
  });

  describe('getSifTbaiSuccessKey', () => {
    it('uses the Batuz-specific success copy for purchase invoices', () => {
      assert.equal(getSifTbaiSuccessKey('purchase-invoice'), 'sendToSifSuccessTbaiPurchase');
    });

    it('keeps the generic TicketBAI success copy for sales invoices', () => {
      assert.equal(getSifTbaiSuccessKey('sales-invoice'), 'sendToSifSuccessTbai');
    });

    it('falls back to the generic success copy for any other spec', () => {
      assert.equal(getSifTbaiSuccessKey('recurring-invoice'), 'sendToSifSuccessTbai');
      assert.equal(getSifTbaiSuccessKey(undefined), 'sendToSifSuccessTbai');
    });
  });

  describe('getSifTbaiErrorKey', () => {
    it('uses the Batuz-specific error copy for purchase invoices', () => {
      assert.equal(getSifTbaiErrorKey('purchase-invoice'), 'sendToSifErrorTbaiPurchase');
    });

    it('keeps the generic TicketBAI error copy for sales invoices', () => {
      assert.equal(getSifTbaiErrorKey('sales-invoice'), 'sendToSifErrorTbai');
    });

    it('falls back to the generic error copy for any other spec', () => {
      assert.equal(getSifTbaiErrorKey('recurring-invoice'), 'sendToSifErrorTbai');
      assert.equal(getSifTbaiErrorKey(undefined), 'sendToSifErrorTbai');
    });
  });
});
