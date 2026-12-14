// @covers tools/app-shell/src/windows/custom/conversion-rates/conversionRatesModel.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
// @covers tools/app-shell/src/windows/custom/conversion-rates/conversionRatesModel.js
import {
  isOpenEnded, displayValidTo, formatWallClock, formatInZone, convertWallClock, createZoneView,
  zoneName, zoneHeaderLabel, overlapMessage, capitalizeZoneName, currencyFlagCode,
} from '../conversionRatesModel.js';

describe('currencyFlagCode', () => {
  for (const [iso, expected] of [
    ['EUR', 'eu'],
    ['ARS', 'ar'],
    ['usd', 'us'],
    ['ANG', 'an'],
    ['XOF', null],
    ['EU', null],
    [null, null],
  ]) {
    it(`${JSON.stringify(iso)} → ${expected}`, () => {
      assert.equal(currencyFlagCode(iso), expected);
    });
  }
});

describe('isOpenEnded', () => {
  for (const [validTo, expected] of [
    ['9999-12-31T00:00:00', true],
    ['2999-12-31T00:00:00', true],
    ['2998-12-31T23:59:00', false],
    ['2026-11-17T00:00:00', false],
    [null, true],
    ['', true],
  ]) {
    it(`${JSON.stringify(validTo)} → ${expected}`, () => {
      assert.equal(isOpenEnded(validTo), expected);
    });
  }
});

describe('displayValidTo', () => {
  for (const [label, row, expected] of [
    ['open range (9999) shows no end', { validFromDate: '2026-11-01T00:00:00', validToDate: '9999-12-31T00:00:00' }, null],
    ['open range (2999) shows no end', { validFromDate: '2026-11-01T00:00:00', validToDate: '2999-12-31T00:00:00', sMFCRSynced: true }, null],
    ['synced daily range closing at 00:00 shows 23:59 of that day',
      { validFromDate: '2026-11-17T00:00:00', validToDate: '2026-11-17T00:00:00', sMFCRSynced: true }, '17/11/2026 23:59'],
    ['synced range closing at another minute shows it as stored',
      { validFromDate: '2026-11-17T00:00:00', validToDate: '2026-11-17T10:15:00', sMFCRSynced: true }, '17/11/2026 10:15'],
    ['manual range closing at 00:00 keeps 00:00',
      { validFromDate: '2026-11-17T00:00:00', validToDate: '2026-11-18T00:00:00', sMFCRSynced: false }, '18/11/2026 00:00'],
    ['synced end at 00:00 before its start is not stretched',
      { validFromDate: '2026-11-18T09:00:00', validToDate: '2026-11-17T00:00:00', sMFCRSynced: true }, '17/11/2026 00:00'],
  ]) {
    it(label, () => {
      assert.equal(displayValidTo(row), expected);
    });
  }
});

describe('formatWallClock', () => {
  it('shows the stored wall clock as dd/MM/yyyy HH:mm, without timezone shift', () => {
    assert.equal(formatWallClock('2026-01-02T00:05:59'), '02/01/2026 00:05');
  });

  it('is empty for an unparseable value', () => {
    assert.equal(formatWallClock('not a date'), '');
  });
});

describe('convertWallClock (server zone ↔ viewer zone)', () => {
  for (const [label, raw, from, to, expected] of [
    ['UTC → Buenos Aires is 3 h earlier', '2026-11-20T10:00:00', 'UTC', 'America/Argentina/Buenos_Aires', '2026-11-20T07:00:00'],
    ['Buenos Aires → UTC crosses midnight', '2026-11-20T22:30:00', 'America/Argentina/Buenos_Aires', 'UTC', '2026-11-21T01:30:00'],
    ['UTC → Madrid in summer (CEST, +2)', '2026-07-15T12:00:00', 'UTC', 'Europe/Madrid', '2026-07-15T14:00:00'],
    ['UTC → Madrid in winter (CET, +1)', '2026-01-15T12:00:00', 'UTC', 'Europe/Madrid', '2026-01-15T13:00:00'],
    ['Madrid → UTC on the day DST ends', '2026-10-25T12:00:00', 'Europe/Madrid', 'UTC', '2026-10-25T11:00:00'],
    ['same zone: unchanged', '2026-11-20T10:00:59', 'UTC', 'UTC', '2026-11-20T10:00:59'],
    ['missing zone: unchanged', '2026-11-20T10:00:00', null, 'UTC', '2026-11-20T10:00:00'],
    ['open end: unchanged', '9999-12-31T00:00:00', 'UTC', 'America/Argentina/Buenos_Aires', '9999-12-31T00:00:00'],
    ['unparseable: unchanged', 'not a date', 'UTC', 'America/Argentina/Buenos_Aires', 'not a date'],
  ]) {
    it(label, () => {
      assert.equal(convertWallClock(raw, from, to), expected);
    });
  }
});

describe('createZoneView', () => {
  const view = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-25T12:00:00Z'), 'es_ES');

  it('shows server wall clock in the viewer zone and sends it back, named as a region (QA CP-2/7/11)', () => {
    assert.equal(view.show('2026-11-20T10:00:00'), '2026-11-20T07:00:00');
    assert.equal(view.send('2026-11-20T07:00:00'), '2026-11-20T10:00:00');
    assert.equal(view.label, zoneName('America/Argentina/Buenos_Aires', { locale: 'es_ES' }));
    assert.match(view.label, /Argentina/);
    // The helper text under the dialog's date fields: the same name, capitalised; never an offset.
    assert.equal(view.fieldHint, view.label.charAt(0).toUpperCase() + view.label.slice(1));
    assert.doesNotMatch(view.label, /GMT/);
  });

  it('an unknown server zone converts nothing and labels nothing', () => {
    const off = createZoneView('Not/AZone', 'America/Argentina/Buenos_Aires');
    assert.equal(off.active, false);
    assert.equal(off.show('2026-11-20T10:00:00'), '2026-11-20T10:00:00');
    assert.equal(off.label, null);
  });

  it('displayValidTo stretches a synced 00:00 end to 23:59 of the server day, then converts it', () => {
    const row = { validFromDate: '2026-11-17T00:00:00', validToDate: '2026-11-17T00:00:00', sMFCRSynced: true };
    assert.equal(displayValidTo(row, view), '17/11/2026 20:59');
  });

  it('a downloaded rate at 00:00 server time is converted like any other (same instant)', () => {
    const madrid = createZoneView('Europe/Madrid', 'America/Argentina/Cordoba', new Date('2026-11-26T15:00:00Z'), 'es_ES');
    assert.equal(formatWallClock(madrid.show('2026-11-26T00:00:00')), '25/11/2026 20:00');
    assert.equal(formatInZone('2026-11-26T00:00:00', madrid, (k, p) => `${p.text} (${p.zone})`),
      `25/11/2026 20:00 (${madrid.label})`);
  });
});

describe('zoneName', () => {
  const epoch = Date.UTC(2026, 10, 25, 12);
  it('names UTC as UTC, never GMT', () => {
    assert.equal(zoneName('UTC', { epoch, locale: 'es_ES' }), 'UTC');
    assert.equal(zoneName('Etc/UTC', { epoch, locale: 'en_US' }), 'UTC');
  });
  it('never names a region by its offset when Intl has a readable name', () => {
    for (const zone of ['Europe/Madrid', 'America/Argentina/Buenos_Aires', 'Atlantic/Canary', 'Asia/Kolkata']) {
      for (const locale of ['es_ES', 'es_AR', 'en_US']) {
        assert.doesNotMatch(zoneName(zone, { epoch, locale }), /^GMT/, `${zone} ${locale}`);
      }
    }
  });
  it('capitalizeZoneName upper-cases the first letter only', () => {
    assert.equal(capitalizeZoneName('hora de Argentina', 'es_ES'), 'Hora de Argentina');
    assert.equal(capitalizeZoneName(null), null);
  });
  it('drops the word "estándar" / "Standard" from the long name', () => {
    assert.equal(zoneName('America/Argentina/Buenos_Aires', { epoch, locale: 'es_ES' }), 'hora de Argentina');
    assert.equal(zoneName('America/Argentina/Buenos_Aires', { epoch, locale: 'en_US' }), 'Argentina Time');
    assert.equal(zoneName('Europe/Madrid', { epoch, locale: 'es_ES' }), 'hora de Europa central');
    for (const locale of ['es_ES', 'es_AR', 'en_US']) {
      assert.doesNotMatch(zoneName('Europe/Madrid', { epoch, locale }), /est[aá]ndar|standard/i, locale);
    }
  });
  it('is a readable region name in full form', () => {
    assert.match(zoneName('Europe/Madrid', { epoch, locale: 'es_ES' }), /\p{Ll}/u);
  });
});

describe('overlapMessage (QA CP-13)', () => {
  const view = createZoneView('UTC', 'America/Argentina/Cordoba', new Date('2026-11-26T15:00:00Z'), 'es_ES');
  const ui = (key, p) => (key === 'convRateWithZone' ? `${p.text} (${p.zone})` : `${key}${JSON.stringify(p ?? {})}`);
  const details = {
    conflictFrom: '2026-11-26T12:00:00', conflictTo: null, conflictOpen: true,
    suggestedFrom: '2026-11-26T12:01:00', timeZone: 'UTC',
  };

  it('words the server instants in the viewer zone, naming it once', () => {
    const text = overlapMessage(details, { fromIso: 'EUR', toIso: 'CHF' }, view, ui);
    assert.match(text, /"start":"26\/11\/2026 09:00"/);
    assert.match(text, /"end":"convRateNoEndDate\{\}"/);
    assert.ok(text.includes(`"suggested":"26/11/2026 09:01 (${view.label})"`), text);
    assert.ok(!text.includes('12:00'), text);
  });

  it('without a zone view it keeps server time and names the server zone', () => {
    const off = createZoneView(null);
    const text = overlapMessage(details, { fromIso: 'EUR', toIso: 'CHF' }, off, ui);
    assert.ok(text.includes('"suggested":"26/11/2026 12:01 (UTC)"'), text);
  });

  it('answers null without details, so the server text is kept', () => {
    assert.equal(overlapMessage(null, { fromIso: 'EUR', toIso: 'CHF' }, view, ui), null);
  });
});

describe('zoneHeaderLabel', () => {
  const summer = Date.UTC(2026, 6, 15, 12);
  const winter = Date.UTC(2026, 10, 25, 12);
  it('names the region and the offset with a real minus sign', () => {
    assert.equal(zoneHeaderLabel('America/Argentina/Buenos_Aires', { epoch: winter, locale: 'es_ES' }), 'Argentina \u00b7 UTC\u221203:00');
    assert.equal(zoneHeaderLabel('America/Argentina/Buenos_Aires', { epoch: winter, locale: 'en_US' }), 'Argentina \u00b7 UTC\u221203:00');
  });
  it('keeps DST honest: Madrid is +02:00 in summer and +01:00 in winter', () => {
    assert.match(zoneHeaderLabel('Europe/Madrid', { epoch: summer, locale: 'es_ES' }), /^Europa central \u00b7 UTC\+02:00$/);
    assert.match(zoneHeaderLabel('Europe/Madrid', { epoch: winter, locale: 'es_ES' }), /^Europa central \u00b7 UTC\+01:00$/);
  });
  it('shows half-hour offsets', () => {
    assert.match(zoneHeaderLabel('Asia/Kolkata', { epoch: winter, locale: 'es_ES' }), /UTC\+05:30$/);
  });
  it('UTC is just UTC', () => {
    assert.equal(zoneHeaderLabel('UTC', { epoch: winter, locale: 'es_ES' }), 'UTC');
  });
  it('an unknown zone has no header label', () => {
    assert.equal(zoneHeaderLabel('Not/AZone', { epoch: winter }), null);
    assert.equal(createZoneView('Not/AZone', 'America/Argentina/Buenos_Aires').headerLabel, null);
  });
});
