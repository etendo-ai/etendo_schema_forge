// @covers tools/app-shell/src/components/contract-ui/AutoMatchSuggestionModal.jsx
// @covers tools/app-shell/src/components/contract-ui/AutoMatchBounceSection.jsx
// @covers tools/app-shell/src/components/contract-ui/AutoMatchCard.jsx
// @covers tools/app-shell/src/components/contract-ui/AutoMatchPairRow.jsx
// @covers tools/app-shell/src/components/contract-ui/AutoMatchCloseConfirmDialog.jsx
// @covers tools/app-shell/src/components/contract-ui/BouncePairPanel.jsx
// @covers tools/app-shell/src/components/contract-ui/ReconciliationSplitPanel.jsx
// @covers tools/app-shell/src/components/contract-ui/bouncePairs.js
// @covers tools/app-shell/src/components/contract-ui/bounceAi.js
// @covers tools/app-shell/src/components/contract-ui/useBouncePairReview.jsx
// @covers tools/app-shell/src/hooks/useAutoMatchReview.js
// @covers tools/app-shell/src/windows/custom/financial-account/index.jsx
// @covers tools/app-shell/src/hooks/useBouncePairActions.js
// @covers tools/app-shell/src/lib/bounceSuggestionsTelemetry.js
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';

/**
 * Bounce-pair suggestions (the modal's yellow "Posibles rechazos bancarios" card, the panel's
 * "Posibles rechazos" filter) in the bank reconciliation — mocked, one flow test per journey.
 *
 * The backend detects bounce pairs behind the per-account flag `bank-bounce-suggestions`; the SPA
 * never evaluates it and renders what the backend answers. With the flag on, `autoMatch` carries
 * `kind: "bouncePair"` groups and `kpis.bouncePairs`, and `pendingLines` puts `state: "bounce"` and
 * a `bouncePair` annotation on their lines. With it off, none of that exists and the UI must be
 * unchanged. Contract: com.etendoerp.go docs/neo-headless.md §4.12.1.1.
 *
 * Flows: R1 the main journey (modal, "Excluir", "Revisar en el panel", discard, Automatch reopen,
 * "Conciliar seleccionadas", Descartadas / restore); R2 "No es un rechazo" and "Volver a
 * considerar"; R3 the AI suggestion in the modal and the panel, with "Deshacer"; R4 the read-only
 * tier; R5 the flag off; R6 the layout at a narrow width. The rules of each component (row
 * selection, refusals, close confirmation, AI marks and ties, free picks, the pairing window) are
 * tested in Vitest (AutoMatchSuggestionModal.bounces, ReconciliationSplitPanel.bounces,
 * bouncePairs, bounceSuggestionsTelemetry): add a case there, or a step to one of these flows,
 * never a new test() for one component.
 *
 * Mock mode only (run against plain `make dev`, not `make dev-mock`). Every route is installed AFTER
 * `login()` so it beats the generic `**\/sws\/**` stub (Playwright matches in reverse order).
 */

const ACCOUNT_ID = 'acc-bounce';

const ACCOUNT = {
  id: ACCOUNT_ID,
  name: 'Banco Rechazos',
  type: 'B',
  currentBalance: 1000,
  currencyId: '102',
  currencyIso: 'EUR',
  iban: 'ES1212340000000000000009',
  isDefault: true,
  pendingCount: 7,
  bankConnected: false,
  amountTolerance: 0,
  glItemDifferenceId: '',
  glItemDifferenceName: '',
};

const SUMMARY = {
  totalBalance: 1000,
  byCurrency: [{ currencyIso: 'EUR', total: 1000 }],
  pending: { accountsWithPending: 1, suggestionsReady: 1, byRule: 0 },
};

// ── Lines ─────────────────────────────────────────────────────────────────────

const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

const TX_LINE = { id: 'bsl-tx', date: day(9), description: 'Cobro cliente ACME', amount: 300 };
const HIGH_ORIGINAL = { id: 'bsl-high-out', date: day(8), description: 'Pago proveedor Luz', amount: -120 };
const HIGH_BOUNCE = { id: 'bsl-high-in', date: day(8), description: 'DEVOLUCION RECIBO Luz', amount: 120 };
const REVIEW_ORIGINAL = { id: 'bsl-rev-out', date: day(7), description: 'Recibo gimnasio', amount: -45 };
const REVIEW_BOUNCE = { id: 'bsl-rev-in', date: day(4), description: 'RECIBO DEVUELTO gimnasio', amount: 45 };
// The candidates carry the bank reference that tells them apart; the first one's description is
// long enough to be clipped in the panel, so its full text is only on hover.
const AMB_LONG_DESC = 'TRANSFERENCIA INMEDIATA A FAVOR DE ACME SUMINISTROS INDUSTRIALES SL CONCEPTO PAGO FACTURA 10000268 100-1';
const AMB_CAND_1 = { id: 'bsl-amb-out-1', date: day(6), description: AMB_LONG_DESC, amount: -80, referenceNo: 'REF-AMB-OUT-1' };
const AMB_CAND_2 = { id: 'bsl-amb-out-2', date: day(5), description: 'Pago ACME factura 2', amount: -80, referenceNo: 'REF-AMB-OUT-2' };
const AMB_BOUNCE = { id: 'bsl-amb-in', date: day(3), description: 'Abono ACME', amount: 80, referenceNo: 'REF-AMB-IN' };

// Extra pairs some tests add (`extraPairs` of installMocks). FREE: an outflow of the same amount
// as the ambiguous pair's candidates that the detector did NOT offer for it (a free pick).
// ORPHAN: an outflow whose rejection came more than 60 days later, so no rejection can take it.
const FREE_ORIGINAL = { id: 'bsl-free-out', date: day(10), description: 'Pago ACME factura 3', amount: -80, referenceNo: 'REF-FREE-OUT' };
const FREE_BOUNCE = { id: 'bsl-free-in', date: day(2), description: 'RECIBO DEVUELTO ACME 3', amount: 80, referenceNo: 'REF-FREE-IN' };
const ORPHAN_ORIGINAL = { id: 'bsl-orph-out', date: day(100), description: 'Cuota anual', amount: -33 };
const ORPHAN_BOUNCE = { id: 'bsl-orph-in', date: day(2), description: 'CUOTA DEVUELTA', amount: 33 };

const TX_GROUP = {
  kind: 'transaction',
  groupKey: 'grp-tx',
  statementLine: TX_LINE,
  operations: [{ id: 'trx-1', documentNo: 'COB-0001', partnerName: 'ACME', amount: 300, isNew: false }],
  origin: 'standard',
  isNew: false,
  difference: 0,
};

const pair = (overrides) => ({
  kind: 'bouncePair', origin: 'bounce', operations: [], isNew: false, difference: 0, ambiguous: false, ...overrides,
});

const HIGH_PAIR = pair({
  groupKey: 'bp-high', confidence: 'high', signal: 'return_text', signals: ['return_text'],
  statementLine: HIGH_ORIGINAL, counterpartLine: HIGH_BOUNCE,
});
const REVIEW_PAIR = pair({
  groupKey: 'bp-review', confidence: 'review', signal: 'return_text', signals: ['return_text'],
  statementLine: REVIEW_ORIGINAL, counterpartLine: REVIEW_BOUNCE,
});
const AMB_PAIR = pair({
  groupKey: 'bp-amb', confidence: 'review', ambiguous: true, signal: 'counterparty', signals: ['counterparty'],
  statementLine: null, counterpartLine: AMB_BOUNCE,
  candidates: [
    { line: AMB_CAND_1, signals: ['counterparty'], signal: 'counterparty' },
    { line: AMB_CAND_2, signals: ['counterparty'], signal: 'counterparty' },
  ],
});

const FREE_PAIR = pair({
  groupKey: 'bp-free', confidence: 'review', signal: 'return_text', signals: ['return_text'],
  statementLine: FREE_ORIGINAL, counterpartLine: FREE_BOUNCE,
});
const ORPHAN_PAIR = pair({
  groupKey: 'bp-orph', confidence: 'review', signal: 'return_text', signals: ['return_text'],
  statementLine: ORPHAN_ORIGINAL, counterpartLine: ORPHAN_BOUNCE,
});
// AMB2: a second AMBIGUOUS pair that shares the candidate AMB_CAND_2 with the first one.
const AMB_CAND_3 = { id: 'bsl-amb-out-3', date: day(4), description: 'Pago ACME factura 4', amount: -80, referenceNo: 'REF-AMB-OUT-3' };
const AMB2_BOUNCE = { id: 'bsl-amb2-in', date: day(2), description: 'Abono ACME 2', amount: 80, referenceNo: 'REF-AMB2-IN' };
const AMB2_PAIR = pair({
  groupKey: 'bp-amb2', confidence: 'review', ambiguous: true, signal: 'counterparty', signals: ['counterparty'],
  statementLine: null, counterpartLine: AMB2_BOUNCE,
  candidates: [
    { line: AMB_CAND_2, signals: ['counterparty'], signal: 'counterparty' },
    { line: AMB_CAND_3, signals: ['counterparty'], signal: 'counterparty' },
  ],
});
// Pairs for the window of a pairable outflow (opposite sign, exact amount, at most 60 days apart,
// in EITHER direction): AFTER is dated after the ambiguous rejection; D60 / D61 are the outflow 60 /
// 61 days BEFORE its own rejection, D60B / D61B the outflow 60 / 61 days AFTER it.
const windowPair = (key, amount, outflowDay, rejectionDay) => pair({
  groupKey: `bp-${key}`, confidence: 'review', signal: 'return_text', signals: ['return_text'],
  statementLine: { id: `bsl-${key}-out`, date: day(outflowDay), description: `Salida ${key}`, amount: -amount },
  counterpartLine: { id: `bsl-${key}-in`, date: day(rejectionDay), description: `RECHAZO ${key}`, amount },
});
const WINDOW_PAIRS = {
  after: windowPair('after', 80, 1, 0),
  d60: windowPair('d60', 61, 70, 10),
  d61: windowPair('d61', 62, 71, 10),
  d60b: windowPair('d60b', 63, 10, 70),
  d61b: windowPair('d61b', 64, 10, 71),
};
const EXTRA_PAIRS = { free: FREE_PAIR, orphan: ORPHAN_PAIR, amb2: AMB2_PAIR, ...WINDOW_PAIRS };

/** The `bouncePair` annotation `pendingLines` puts on each line of a pair. */
function annotate(group, role, counterpartLine, extra = {}) {
  return {
    groupKey: group.groupKey, role, ambiguous: !!group.ambiguous, confidence: group.confidence,
    signals: group.signals, signal: group.signal, counterpartLine, ...extra,
  };
}

const bounceLine = (line, annotation) => ({
  ...line, status: 'pending', state: 'bounce', bouncePair: annotation,
});

const PENDING_LINES = [
  { ...TX_LINE, status: 'pending', state: 'suggested' },
  bounceLine(HIGH_ORIGINAL, annotate(HIGH_PAIR, 'original', HIGH_BOUNCE)),
  bounceLine(HIGH_BOUNCE, annotate(HIGH_PAIR, 'bounce', HIGH_ORIGINAL)),
  bounceLine(REVIEW_ORIGINAL, annotate(REVIEW_PAIR, 'original', REVIEW_BOUNCE)),
  bounceLine(REVIEW_BOUNCE, annotate(REVIEW_PAIR, 'bounce', REVIEW_ORIGINAL)),
  bounceLine(AMB_CAND_1, annotate(AMB_PAIR, 'candidate', AMB_BOUNCE)),
  bounceLine(AMB_CAND_2, annotate(AMB_PAIR, 'candidate', AMB_BOUNCE)),
  bounceLine(AMB_BOUNCE, annotate(AMB_PAIR, 'bounce', null, { candidates: AMB_PAIR.candidates })),
];
const PENDING_COUNTS = {
  all: PENDING_LINES.length, pending: 0, suggested: 1, byRule: 0, difference: 0, reconciled: 0,
  bounce: PENDING_LINES.length - 1, discarded: 2, discardedPairs: 1,
};

const DISCARDED_AT = `${day(20)}T09:30:00Z`;
const DISCARDED_LINES = [
  {
    id: 'bsl-disc-out', date: day(25), description: 'Cuota seguro', amount: -60,
    status: 'discarded', state: 'discarded', discarded: true,
    bounceLink: { counterpartLineId: 'bsl-disc-in', discardedAt: DISCARDED_AT, signal: 'pis_link', confidence: 'high' },
  },
  {
    id: 'bsl-disc-in', date: day(22), description: 'Devolucion cuota seguro', amount: 60,
    status: 'discarded', state: 'discarded', discarded: true,
    bounceLink: { counterpartLineId: 'bsl-disc-out', discardedAt: DISCARDED_AT, signal: 'pis_link', confidence: 'high' },
  },
];

// ETP-6359 — when "No es un rechazo" was stored: the backend puts `bounceDismissedAt` on the pair's
// rejection line, which is a plain pending line from then on. MARKED_LINE is one such line.
const DISMISSED_MARK_AT = `${day(1)}T10:00:00Z`;
const MARKED_LINE = {
  id: 'bsl-marked-in', date: day(6), description: 'ABONO CLIENTE SIN RECHAZO', amount: 15,
  status: 'pending', state: 'pending', bounceDismissedAt: DISMISSED_MARK_AT,
};

/**
 * The answers once "No es un rechazo" is stored for the pair `statementLineId` belongs to: its group
 * leaves the automatch answer, its lines are plain pending lines and the rejection carries the mark.
 */
function withoutDismissedPair(data, statementLineId) {
  const key = data.lines.find((l) => l.id === statementLineId)?.bouncePair?.groupKey;
  if (!key) return data;
  const freed = data.lines.filter((l) => l.bouncePair?.groupKey === key).length;
  const lines = data.lines.map((l) => {
    if (l.bouncePair?.groupKey !== key) return l;
    const { bouncePair: annotation, ...plain } = l;
    return { ...plain, state: 'pending', ...(annotation.role === 'bounce' ? { bounceDismissedAt: DISMISSED_MARK_AT } : {}) };
  });
  return {
    groups: data.groups.filter((g) => g.groupKey !== key),
    kpis: { ...data.kpis, bouncePairs: data.kpis.bouncePairs - 1 },
    lines,
    counts: { ...data.counts, bounce: data.counts.bounce - freed, pending: data.counts.pending + freed },
  };
}

/** The flag-on answer, and the flag-off one (no kind, no bouncePairs, no bounce state). */
function answers(flagOn) {
  if (flagOn) {
    return {
      groups: [TX_GROUP, HIGH_PAIR, REVIEW_PAIR, AMB_PAIR],
      kpis: { pendingLines: PENDING_LINES.length, groupsFound: 1, opsToLink: 1, willCreate: 0, bouncePairs: 3 },
      lines: PENDING_LINES,
      counts: PENDING_COUNTS,
    };
  }
  const { kind: _kind, ...flagOffGroup } = TX_GROUP;
  const plain = [TX_LINE, HIGH_ORIGINAL, HIGH_BOUNCE].map((l, i) => ({
    ...l, status: 'pending', state: i === 0 ? 'suggested' : 'pending',
  }));
  return {
    groups: [flagOffGroup],
    kpis: { pendingLines: plain.length, groupsFound: 1, opsToLink: 1, willCreate: 0 },
    lines: plain,
    counts: { all: plain.length, pending: 2, suggested: 1, byRule: 0, difference: 0, reconciled: 0 },
  };
}

/**
 * What the backend answers after the FREE pick of the 'free' pair's original was discarded against
 * the ambiguous pair's rejection: both of those lines are gone, and the 'free' rejection is
 * re-detected against the candidates the ambiguous pair freed (a new ambiguous pair).
 */
function freeReloadAnswer() {
  const candidates = [AMB_CAND_1, AMB_CAND_2].map((line) => ({ line, signals: ['counterparty'], signal: 'counterparty' }));
  const reGroup = pair({
    groupKey: 'bp-free-re', confidence: 'review', ambiguous: true, signal: 'counterparty', signals: ['counterparty'],
    statementLine: null, counterpartLine: FREE_BOUNCE, candidates,
  });
  const lines = [
    { ...TX_LINE, status: 'pending', state: 'suggested' },
    bounceLine(HIGH_ORIGINAL, annotate(HIGH_PAIR, 'original', HIGH_BOUNCE)),
    bounceLine(HIGH_BOUNCE, annotate(HIGH_PAIR, 'bounce', HIGH_ORIGINAL)),
    bounceLine(REVIEW_ORIGINAL, annotate(REVIEW_PAIR, 'original', REVIEW_BOUNCE)),
    bounceLine(REVIEW_BOUNCE, annotate(REVIEW_PAIR, 'bounce', REVIEW_ORIGINAL)),
    bounceLine(AMB_CAND_1, annotate(reGroup, 'candidate', FREE_BOUNCE)),
    bounceLine(AMB_CAND_2, annotate(reGroup, 'candidate', FREE_BOUNCE)),
    bounceLine(FREE_BOUNCE, annotate(reGroup, 'bounce', null, { candidates })),
  ];
  return {
    groups: [TX_GROUP, HIGH_PAIR, REVIEW_PAIR, reGroup],
    kpis: { pendingLines: lines.length, groupsFound: 1, opsToLink: 1, willCreate: 0, bouncePairs: 3 },
    lines,
    counts: { ...PENDING_COUNTS, all: lines.length, bounce: lines.length - 1 },
  };
}

const MOVEMENTS_PAYLOAD = {
  response: {
    data: {
      transactions: [],
      totals: { balance: 1000, inflows: 0, outflows: 0, currency: 'EUR' },
      paymentMethods: [],
      trxTypes: [],
      enabledDimensions: [],
      headerDimensions: [],
    },
  },
};

const LONG_BANK_TEXT = `TRANSFERENCIA INMEDIATA A FAVOR DE ACME SUMINISTROS INDUSTRIALES SL CONCEPTO PAGO FACTURA 10000268 ${'ES9121000418450200051332'.repeat(6)} ${'OBSERVACIONES DEL BANCO '.repeat(8)}`;

const json = (route, body, status = 200) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
});

/**
 * Installs every route the account detail's reconciliation tab needs and records the POSTs.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ flagOn?: boolean, dismissPairStatus?: number, refusePairs?: string[],
 *   ai?: object|null, discardPairStale?: boolean }} [opts]
 *   `refusePairs`: `statementLineId`s of the bounce pairs `applySuggestions` refuses with the coded
 *   "has payment" refusal (HTTP 201, the reason travels in `results[]`), or `{ statementLineId,
 *   counterpartLineId?, code, key, times? }` for another coded refusal (stale AI, LINE_NOT_PENDING).
 *   `ai`: the `bounceAiAssessments` the autoMatch answer carries (ETP-6359); null = none, as with
 *   the backend-only AI flag off. `discardPairStale`: `discardPair` answers the 409 stale-AI refusal (true = always, N = the first N
 *   calls). `aiAfterReload`: the AI layer of the automatch answers after the first one.
 *   `longDescriptions`: the second candidate and the bounce carry a very long bank text.
 *   `discardRefusals`: refusals (`{ status, code, key }`) the first `discardPair` calls answer, in
 *   order (409 HAS_PAYMENT / AMOUNT_MISMATCH / DISCARD_NOT_ALLOWED). `reloadAfterDiscard`: 'free'
 *   = once a discard succeeds, the lines / groups the next reads answer are those of FREE_RELOAD
 *   (the discarded pair's lines are gone and the other pair is re-detected).
 *   `extraPairs`: 'free' and/or 'orphan', see EXTRA_PAIRS. `onlyPairs`: the answer holds possible
 *   rejections only (no transaction group). `markedLine`: the answer also holds MARKED_LINE.
 *   A successful `dismissPair` stores the dismissal (`withoutDismissedPair`), and a
 *   `restoreBounceSuggestion` clears the line's mark, for the reads that follow.
 * @returns {Promise<{ posts: Record<string, object[]>, pendingQueries: URLSearchParams[],
 *   autoMatchRequests: { count: number } }>}
 */
async function installMocks(page, {
  flagOn = true, dismissPairStatus = 200, refusePairs = [], ai = null, discardPairStale = false,
  longDescriptions = false, aiAfterReload, extraPairs = [], onlyPairs = false, discardRefusals = [], reloadAfterDiscard = null,
  markedLine = false,
} = {}) {
  let data = answers(flagOn);
  if (markedLine) {
    data = {
      ...data,
      lines: [...data.lines, MARKED_LINE],
      counts: { ...data.counts, all: data.counts.all + 1, pending: data.counts.pending + 1 },
    };
  }
  if (onlyPairs) {
    // A run that found only possible rejections: no transaction group, and its line is not pending.
    data = {
      ...data,
      groups: data.groups.filter((g) => g.kind === 'bouncePair'),
      kpis: { ...data.kpis, groupsFound: 0, opsToLink: 0 },
      lines: data.lines.filter((l) => l.id !== TX_LINE.id),
      counts: { ...data.counts, all: data.counts.all - 1, suggested: 0 },
    };
  }
  for (const key of extraPairs) {
    const group = EXTRA_PAIRS[key];
    const extraLines = group.ambiguous ? [
      bounceLine(AMB_CAND_3, annotate(group, 'candidate', group.counterpartLine)),
      bounceLine(group.counterpartLine, annotate(group, 'bounce', null, { candidates: group.candidates })),
    ] : [
      bounceLine(group.statementLine, annotate(group, 'original', group.counterpartLine)),
      bounceLine(group.counterpartLine, annotate(group, 'bounce', group.statementLine)),
    ];
    data = {
      ...data,
      groups: [...data.groups, group],
      kpis: { ...data.kpis, bouncePairs: data.kpis.bouncePairs + 1, pendingLines: data.kpis.pendingLines + 2 },
      lines: [...data.lines, ...extraLines],
      counts: { ...data.counts, all: data.counts.all + 2, bounce: data.counts.bounce + 2 },
    };
  }
  if (longDescriptions) {
    // The bank text of the second candidate and of the bounce, as very long strings (one with an
    // unbroken IBAN-like token), in the groups and in the panel's lines alike.
    data = JSON.parse(JSON.stringify(data)
      .replaceAll(AMB_CAND_2.description, LONG_BANK_TEXT)
      .replaceAll(AMB_BOUNCE.description, LONG_BANK_TEXT));
  }
  // `discardPairStale`: true = every discardPair is refused as stale; a number = the first N only.
  let staleLeft = discardPairStale === true ? Infinity : Number(discardPairStale) || 0;
  const refusalsLeft = [...discardRefusals];
  let reloadPending = reloadAfterDiscard;
  const posts = {
    discardPair: [], restorePair: [], applySuggestions: [], dismissPair: [], restoreBounceSuggestion: [],
  };
  const pendingQueries = [];
  const autoMatchRequests = { count: 0 };

  await page.route(/\/sws\/neo\/financial-account\/account\?/, async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    await json(route, { response: { data: [ACCOUNT], totalRows: 1, summary: SUMMARY } });
  });
  await page.route('**/sws/neo/financial-accounts-page', (route) => json(route, {
    response: { data: { accounts: [ACCOUNT], summary: SUMMARY } },
  }));
  const transactions = (route) => json(route, MOVEMENTS_PAYLOAD);
  await page.route('**/sws/neo/financial-account-transactions/**', transactions);
  await page.route('**/sws/neo/financial-account-transactions**', transactions);

  await page.route(/\/sws\/neo\/bank-reconciliation\?/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const action = url.searchParams.get('action');

    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() ?? '{}');
      if (action === 'discardPair') {
        posts.discardPair.push(body);
        const refusal = refusalsLeft.shift();
        if (refusal) {
          await json(route, {
            error: { status: refusal.status ?? 409, code: refusal.code, message: 'Refused', messageKeys: [refusal.key] },
          }, refusal.status ?? 409);
          return;
        }
        if (staleLeft > 0) {
          staleLeft -= 1;
          const message = 'The AI suggestion is stale';
          await json(route, {
            error: { status: 409, code: 'BOUNCE_AI_SUGGESTION_STALE', message, messageKeys: ['ETGO_BounceAiSuggestionStale'] },
          }, 409);
          return;
        }
        if (reloadPending === 'free') { data = freeReloadAnswer(); reloadPending = null; }
        await json(route, { response: { data: { discarded: true, ...body, signal: 'counterparty', confidence: 'review' } } });
        return;
      }
      if (action === 'dismissPair') {
        posts.dismissPair.push(body);
        if (dismissPairStatus !== 200) {
          await json(route, { error: { status: dismissPairStatus, message: 'Internal error' } }, dismissPairStatus);
          return;
        }
        data = withoutDismissedPair(data, body.statementLineId);
        await json(route, { response: { data: { ok: true, dismissedLineId: body.statementLineId, bounceDismissedAt: DISMISSED_MARK_AT } } });
        return;
      }
      if (action === 'restoreBounceSuggestion') {
        posts.restoreBounceSuggestion.push(body);
        data = {
          ...data,
          lines: data.lines.map((l) => {
            if (l.id !== body.statementLineId) return l;
            const { bounceDismissedAt: _mark, ...unmarked } = l;
            return unmarked;
          }),
        };
        await json(route, { response: { data: { restored: true, statementLineId: body.statementLineId } } });
        return;
      }
      if (action === 'restorePair') {
        posts.restorePair.push(body);
        await json(route, { response: { data: { restored: ['bsl-disc-out', 'bsl-disc-in'], lineId: body.lineId, counterpartLineId: 'bsl-disc-in' } } });
        return;
      }
      if (action === 'applySuggestions') {
        posts.applySuggestions.push(body);
        const results = (body.groups ?? []).map((g) => {
          if (g.kind !== 'bouncePair') return { statementLineId: g.statementLineId, reconciliationId: 'rec-1' };
          const base = { kind: 'bouncePair', statementLineId: g.statementLineId, counterpartLineId: g.counterpartLineId };
          // `refusePairs`: a plain statementLineId (HAS_PAYMENT) or `{ statementLineId, counterpartLineId?,
          // code, key, times? }` (e.g. the stale-AI refusal, answered the first `times` calls only).
          const refusal = refusePairs.map((r) => (typeof r === 'string'
            ? { statementLineId: r, code: 'HAS_PAYMENT', key: 'ETGO_BounceHasPayment' } : r))
            .find((r) => r.statementLineId === g.statementLineId
              && (r.counterpartLineId == null || r.counterpartLineId === g.counterpartLineId)
              && (r.times == null || (r.used = (r.used ?? 0) + 1) <= r.times));
          if (!refusal) return { ...base, discarded: true };
          const message = 'Refused';
          return {
            ...base, code: refusal.code, message,
            error: { message, status: 409, code: refusal.code, messageKeys: [refusal.key] },
          };
        });
        await json(route, { response: { data: { results } } }, 201);
        return;
      }
      await route.fallback();
      return;
    }

    if (action === 'autoMatch') {
      autoMatchRequests.count += 1;
      // `aiAfterReload` (when given) is the AI layer of every automatch after the first one: the
      // fresh answer the host fetches after a write (null = the fresh answer carries no AI).
      const aiNow = autoMatchRequests.count > 1 && aiAfterReload !== undefined ? aiAfterReload : ai;
      await json(route, {
        response: { data: { groups: data.groups, kpis: data.kpis, ...(aiNow ? { bounceAiAssessments: aiNow } : {}) } },
      });
      return;
    }
    if (action === 'pendingLines') {
      pendingQueries.push(url.searchParams);
      const discarded = url.searchParams.get('status') === 'discarded';
      const lines = discarded ? DISCARDED_LINES : data.lines;
      const counts = discarded ? { discarded: DISCARDED_LINES.length, discardedPairs: 1 } : data.counts;
      await json(route, { response: { data: { lines, total: lines.length, counts, draftReconciliationCount: 0 } } });
      return;
    }
    if (action === 'candidates') {
      await json(route, { response: { data: { candidates: [], counts: {} } } });
      return;
    }
    await route.fallback();
  });

  return { posts, pendingQueries, autoMatchRequests };
}

/** Opens the reconciliation tab; the automatch modal pops once the suggestions land. */
async function openReconciliation(page) {
  await page.goto(`/financial-account/${ACCOUNT_ID}?tab=reconciliation`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('detail-tab-reconciliation')).toBeVisible();
}

const modal = (page) => page.getByTestId('automatch-suggestion-modal');
// The ONE outflow an ambiguous pair's row shows in the modal (its left side), and that row's AI mark.
const shownOutflow = (page, key = 'bp-amb') => page.getByTestId(`automatch-bounce-original-${key}`);
const rowPct = (page, key = 'bp-amb') => page.getByTestId(`automatch-bounce-ai-pct-${key}`);
const pairCheck = (page, key) => page.getByTestId(`automatch-bounce-check-${key}`);
// The shared Checkbox puts the test id on its <label>; the state lives on the input inside it.
const pairInput = (page, key) => pairCheck(page, key).getByRole('checkbox');
const excludeButton = (page) => page.getByTestId('automatch-bounce-exclude');
const applyButton = (page) => page.getByTestId('automatch-modal-apply');
const closeConfirm = (page) => page.getByTestId('automatch-close-confirm');
const confirmClose = (page) => page.getByTestId('automatch-close-confirm-action');
const requestsOf = (page, action) => page.waitForRequest(
  (r) => r.method() === 'POST' && r.url().includes(`action=${action}`));

/**
 * A deterministic barrier for "nothing else happened" assertions (instead of a fixed sleep): two
 * animation frames let any pending render / handler run, then a round trip through the page's own
 * routes (answered in order) guarantees every request the page made before it has already been
 * seen by the route handlers and the `request` listeners.
 */
async function settle(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await fetch('/sws/neo/bank-reconciliation?action=candidates').then((r) => r.text());
  });
}


/** The X of the modal's own dialog (the close-confirmation dialog has its own, and is not open). */
// The dialog's X is named by the translated 'close' label (core ui/dialog).
const modalX = (page) => modal(page).getByRole('button', { name: t('close'), exact: true });

/**
 * Closes the modal while rows are checked: `via` triggers the close, the confirmation appears and
 * "Cerrar" confirms it.
 */
async function closeThroughConfirmation(page, via) {
  await via();
  await expect(closeConfirm(page)).toBeVisible();
  await confirmClose(page).click();
  await expect(modal(page)).toHaveCount(0);
}

const FINANCIAL_ACCOUNT_WINDOW_ID = '94EAA455D2644E04AB25D93BE5157B6D';

/** Records every `dismissPair` request the page attempts, whatever its answer. */
function recordDismissPairRequests(page) {
  const seen = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('action=dismissPair')) seen.push(req.url());
  });
  return seen;
}

/** Switches the panel to the "Posibles rechazos" entry of the status filter (the two tables). */
async function openPairView(page) {
  await page.getByRole('button', { name: /^Pendientes \(/ }).click();
  await page.getByRole('option', { name: /^Posibles rechazos/ }).click();
}

/**
 * Selects a rejection in the panel: in the pair view the rejection rows only exist once an outflow
 * is chosen, so the user clicks the outflow first, which selects the rejection it can be paired with.
 */
async function selectBounceLineInPanel(page, bounceId, outflowId) {
  await openPairView(page);
  await page.getByTestId(`recon-outflow-row-${outflowId}`).click();
  await page.getByTestId(`recon-line-row-${bounceId}`).click();
}

/**
 * "Revisar en el panel" on the pair `key` of the open modal: the modal closes and the panel shows
 * the pair's rejection. Returns the panel.
 */
async function reviewPairInPanel(page, key) {
  await expect(modal(page)).toBeVisible();
  await page.getByTestId(`automatch-bounce-review-${key}`).click();
  await expect(modal(page)).toHaveCount(0);
  const panel = page.getByTestId('recon-bounce-panel');
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * The panel opened from the modal on `outflow`, the one the modal row showed (ETP-6359): its radio
 * checked and `other` not, the footer naming it and "Descartar par" enabled. A preselection, not a
 * pick: the notice does not ask to choose.
 */
async function expectOpensOn(panel, outflow, other) {
  await expect(panel.getByTestId(`recon-bounce-radio-${outflow.id}`)).toBeChecked();
  await expect(panel.getByTestId(`recon-bounce-radio-${other.id}`)).not.toBeChecked();
  await expect(panel.getByTestId('recon-bounce-total-other-meta')).toContainText(`Ref. ${outflow.referenceNo}`);
  await expect(panel.getByTestId('recon-bounce-notice')).not.toContainText('Elige la salida original');
  await expect(panel.getByTestId('recon-bounce-discard')).toBeEnabled();
}

/** How many times the page has read the lines and the suggestions so far. */
const readsOf = (pendingQueries, autoMatchRequests) => ({
  lines: pendingQueries.length, autoMatch: autoMatchRequests.count,
});

/** Waits until both the lines and the suggestions were read again after `before`. */
async function expectReloaded(pendingQueries, autoMatchRequests, before) {
  await expect.poll(() => pendingQueries.length).toBeGreaterThan(before.lines);
  await expect.poll(() => autoMatchRequests.count).toBeGreaterThan(before.autoMatch);
}

/** Reopens the automatch modal with its button. */
async function reopenAutomatch(page) {
  await page.getByTestId('financial-account-automatch').click();
  await expect(modal(page)).toBeVisible();
}

// ── AI second layer (ETP-6359): bounceAiAssessments on the autoMatch answer ────
//
// The existing backend-only flag `bank-bounce-suggestions` decides whether the answer carries the AI layer; the SPA
// only reads it. The candidates keep the backend order (CAND_1, CAND_2); the SPA sorts for display.

const AI_85_10 = { [AMB_BOUNCE.id]: { probabilities: { [AMB_CAND_1.id]: 10, [AMB_CAND_2.id]: 85 }, none: 5, recommendedLineId: AMB_CAND_2.id } };

// The left list is DATE ordered (oldest first), never sorted by the AI.
const DATE_ORDERED_OUTFLOWS = [HIGH_ORIGINAL, REVIEW_ORIGINAL, AMB_CAND_1, AMB_CAND_2].map((l) => `recon-outflow-row-${l.id}`);
const outflowOrder = (page) => page.locator('[data-testid^="recon-outflow-row-"]')
  .evaluateAll((els) => els.map((el) => el.dataset.testid));

/** Sends the ambiguous pair to the panel, as "Revisar en el panel" does. */
async function reviewAmbiguousInPanel(page) {
  return reviewPairInPanel(page, 'bp-amb');
}

/**
 * Measures the ambiguous pair's row: its own box and scroll width, the shown outflow's description
 * (how many characters are actually visible, from the clipped width against the width of the
 * whole text), the width of its amount column, and the AI mark's box, plus the scroll widths of
 * the modal body and the page.
 */
async function measureRow(page) {
  return modal(page).evaluate((dialog) => {
    const row = dialog.querySelector('[data-testid="automatch-bounce-row-bp-amb"]');
    const rb = row.getBoundingClientRect();
    const side = dialog.querySelector('[data-testid="automatch-bounce-original-bp-amb"]');
    const desc = dialog.querySelector('[data-testid="automatch-bounce-original-bp-amb-desc"]');
    const text = desc.textContent.trim();
    const range = document.createRange();
    range.selectNodeContents(desc);
    const full = range.getBoundingClientRect().width;
    const pct = dialog.querySelector('[data-testid="automatch-bounce-ai-pct-bp-amb"]')?.getBoundingClientRect();
    const body = dialog.querySelector('.overflow-y-auto');
    return {
      row: { scroll: row.scrollWidth, client: row.clientWidth, left: rb.left, right: rb.right, top: rb.top, bottom: rb.bottom },
      length: text.length,
      visibleChars: full > 0 ? text.length * Math.min(1, desc.clientWidth / full) : 0,
      amountColumn: side.lastElementChild.getBoundingClientRect().width,
      pct: pct ? { left: pct.left, right: pct.right, top: pct.top, bottom: pct.bottom } : null,
      body: [body.scrollWidth, body.clientWidth],
      page: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
    };
  });
}

/** The filter of the panel's left list, whichever entry it shows now. */
const statusFilter = (page) => page.getByRole('button', { name: /^(Pendientes|Posibles rechazos|Descartadas) \(/ });

test.describe('Reconciliation — bounce-pair suggestions (mocked)', () => {
  test('main journey: the modal, "Excluir", "Revisar en el panel" and discard, Automatch reopen, "Conciliar seleccionadas", Descartadas and restore', async ({ page }) => {
    await login(page);
    const { posts, pendingQueries, autoMatchRequests } = await installMocks(page);
    await openReconciliation(page);
    const section = modal(page).getByTestId('automatch-bounce-section');
    const kpi = () => modal(page).getByText('Posibles rechazos', { exact: true });

    await test.step('the modal opens with the yellow card above the green one and the default checks', async () => {
      await expect(modal(page)).toBeVisible();
      const statements = modal(page).getByTestId('automatch-statements-section');
      await expect(section).toBeVisible();
      await expect(statements).toBeVisible();
      const [sectionBox, statementsBox] = [await section.boundingBox(), await statements.boundingBox()];
      expect(sectionBox.y).toBeLessThan(statementsBox.y);
      await expect(section).toContainText('Posibles rechazos bancarios');
      await expect(statements).toContainText('Líneas del extracto bancario');
      await expect(section.getByTestId('automatch-bounce-count')).toHaveText('3');
      await expect(section).toContainText('Detectamos movimientos que el banco rechazó');
      await expect(section.locator('h3')).not.toContainText(/rebote|devoluci[oó]n/i);
      await expect(kpi()).toHaveCount(1);
      await expect(kpi().locator('xpath=following-sibling::span')).toHaveText('3');
      // No global footer: each card owns its info sentence and its button.
      await expect(page.getByTestId('automatch-modal-cancel')).toHaveCount(0);
      await expect(excludeButton(page)).toHaveText('Excluir de la conciliación (1)');
      await expect(applyButton(page)).toHaveText('Conciliar seleccionadas (1)');
      await expect(pairInput(page, 'bp-high')).toHaveAttribute('aria-checked', 'true');
      await expect(pairInput(page, 'bp-review')).toHaveAttribute('aria-checked', 'false');
      await expect(pairInput(page, 'bp-amb')).toHaveAttribute('aria-checked', 'false');
      await expect(page.getByTestId('automatch-bounce-tag-review-bp-review')).toHaveText('Revisar');
      await expect(page.getByTestId('automatch-bounce-reason-bp-review')).toContainText('rechazo 3 día(s) después');
      await expect(page.getByTestId('automatch-bounce-line-meta-bp-amb')).toContainText(`Ref. ${AMB_BOUNCE.referenceNo}`);
      await expect(page.getByTestId('automatch-bounce-reason-bp-amb')).toHaveText('2 salidas posibles');
      await expect(page.getByTestId('automatch-bounce-row-bp-amb').getByRole('radio')).toHaveCount(0);
    });

    await test.step('"Excluir de la conciliación" is immediate: one call with only the pairs, the rows leave without a refetch', async () => {
      const autoMatchBefore = autoMatchRequests.count;
      const post = requestsOf(page, 'applySuggestions');
      await excludeButton(page).click();
      await post;
      expect(posts.applySuggestions).toEqual([{
        financialAccountId: ACCOUNT_ID,
        groups: [{ kind: 'bouncePair', statementLineId: HIGH_ORIGINAL.id, counterpartLineId: HIGH_BOUNCE.id }],
      }]);
      await expect(page.getByTestId('automatch-bounce-row-bp-high')).toHaveCount(0);
      await expect(modal(page).getByTestId('automatch-bounce-count')).toHaveText('2');
      await expect(kpi().locator('xpath=following-sibling::span')).toHaveText('2');
      await expect(page.locator('[data-type="success"]').first()).toContainText('1 rechazo(s) excluido(s) de la conciliación');
      await expect(applyButton(page)).toHaveText('Conciliar seleccionadas (1)');
      expect(autoMatchRequests.count).toBe(autoMatchBefore);
      await expect(excludeButton(page)).toHaveText('Excluir de la conciliación (0)');
      await expect(excludeButton(page)).toBeDisabled();
    });

    await test.step('"Revisar en el panel" on the ambiguous pair opens the panel on the outflow the modal showed; "Descartar par" sends discardPair', async () => {
      const panel = await reviewPairInPanel(page, 'bp-amb');
      await expect(page.getByTestId('recon-bounce-review-banner')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Posibles rechazos \(3\)/ })).toBeVisible();
      await expect(page.getByTestId('recon-right-empty')).toHaveCount(0);
      await expect(page.getByTestId(`recon-line-radio-${AMB_BOUNCE.id}`)).toBeChecked();
      await expectOpensOn(panel, AMB_CAND_1, AMB_CAND_2);
      await expect(panel.getByTestId(`recon-bounce-ref-${AMB_CAND_2.id}`)).toHaveText(`Ref. ${AMB_CAND_2.referenceNo}`);
      await expect(panel.getByTestId('recon-bounce-total-selected-meta')).toContainText(`Ref. ${AMB_BOUNCE.referenceNo}`);
      // The clipped description reveals its full text on hover.
      await panel.getByTestId(`recon-bounce-desc-${AMB_CAND_1.id}`).hover();
      await expect(page.getByTestId(`recon-bounce-desc-${AMB_CAND_1.id}-tooltip`)).toContainText(AMB_LONG_DESC);
      await panel.getByTestId(`recon-bounce-radio-${AMB_CAND_2.id}`).check();
      await expect(panel.getByTestId('recon-bounce-total-other-meta')).toContainText(`Ref. ${AMB_CAND_2.referenceNo}`);
      const post = requestsOf(page, 'discardPair');
      await panel.getByTestId('recon-bounce-discard').click();
      await post;
      expect(posts.discardPair).toEqual([{
        financialAccountId: ACCOUNT_ID, statementLineId: AMB_CAND_2.id, counterpartLineId: AMB_BOUNCE.id, choiceSource: 'user',
      }]);
      await expect(page.locator('[data-type="success"]').first()).toBeVisible();
      // A discard reloads the suggestions, but never pops the modal again on its own.
      await expect(modal(page)).toHaveCount(0);
    });

    await test.step('the Automatch button reopens the modal with the checks kept; "Conciliar seleccionadas" sends the groups plus the bounceDecisions', async () => {
      await reopenAutomatch(page);
      await pairCheck(page, 'bp-review').click();
      await expect(pairInput(page, 'bp-review')).toHaveAttribute('aria-checked', 'true');
      await page.getByTestId('automatch-bounce-review-bp-amb').click();
      await expect(modal(page)).toHaveCount(0);
      await reopenAutomatch(page);
      await expect(pairInput(page, 'bp-high')).toHaveAttribute('aria-checked', 'true');
      await expect(pairInput(page, 'bp-review')).toHaveAttribute('aria-checked', 'true');
      await expect(excludeButton(page)).toHaveText('Excluir de la conciliación (2)');
      const post = requestsOf(page, 'applySuggestions');
      await applyButton(page).click();
      await post;
      expect(posts.applySuggestions.at(-1)).toEqual({
        financialAccountId: ACCOUNT_ID,
        groups: [{ statementLineId: TX_LINE.id, operationIds: ['trx-1'] }],
        bounceDecisions: [
          { groupKey: 'bp-high', decision: 'unchecked' },
          { groupKey: 'bp-review', decision: 'unchecked' },
          { groupKey: 'bp-amb', decision: 'sent_to_panel' },
        ],
      });
      await expect(modal(page)).toHaveCount(0);
    });

    await test.step('"Descartadas" lists one row per discarded pair and "Restaurar par" sends restorePair', async () => {
      await statusFilter(page).click();
      await page.getByRole('option', { name: /^Descartadas \(1\)/ }).click();
      const discardedRow = page.getByTestId('recon-line-row-bsl-disc-out');
      await expect(discardedRow).toBeVisible();
      await expect(page.getByTestId('recon-line-row-bsl-disc-in')).toHaveCount(0);
      expect(pendingQueries.some((q) => q.get('status') === 'discarded')).toBe(true);
      await discardedRow.click();
      const panel = page.getByTestId('recon-bounce-panel');
      await expect(panel.getByTestId('recon-bounce-row-bsl-disc-in')).toBeVisible();
      await expect(panel.getByTestId('recon-bounce-dismiss')).toHaveCount(0);
      await expect(panel.getByTestId('recon-bounce-total-selected')).toContainText('Salida descartada');
      await expect(panel.getByTestId('recon-bounce-total-other')).toContainText('Rechazo');
      const post = requestsOf(page, 'restorePair');
      await panel.getByTestId('recon-bounce-restore').click();
      await post;
      expect(posts.restorePair).toEqual([{ financialAccountId: ACCOUNT_ID, lineId: 'bsl-disc-out' }]);
    });
  });

  test('"No es un rechazo" is stored and the pair is gone; a marked line offers "Volver a considerar"', async ({ page }) => {
    await login(page);
    const { posts, pendingQueries, autoMatchRequests } = await installMocks(page, { markedLine: true });
    await openReconciliation(page);

    await test.step('"No es un rechazo" posts dismissPair with both lines, then the lines and the suggestions reload without the pair', async () => {
      const panel = await reviewPairInPanel(page, 'bp-review');
      await expect(page.getByTestId(`recon-line-radio-${REVIEW_BOUNCE.id}`)).toBeChecked();
      const before = readsOf(pendingQueries, autoMatchRequests);
      const post = requestsOf(page, 'dismissPair');
      await panel.getByTestId('recon-bounce-dismiss').click();
      await post;
      expect(posts.dismissPair).toEqual([{ financialAccountId: ACCOUNT_ID, statementLineId: REVIEW_BOUNCE.id, counterpartLineId: REVIEW_ORIGINAL.id }]);
      await expect(page.locator('[data-type="success"]', { hasText: 'Marcada como no rechazo. No se volverá a sugerir.' })).toBeVisible();
      await expectReloaded(pendingQueries, autoMatchRequests, before);
      await expect(page.getByTestId(`recon-line-row-${REVIEW_BOUNCE.id}`)).toHaveCount(0);
      await expect(page.getByTestId(`recon-outflow-row-${REVIEW_ORIGINAL.id}`)).toHaveCount(0);
      await expect(page.getByTestId(`recon-outflow-row-${HIGH_ORIGINAL.id}`)).toBeVisible();
      await reopenAutomatch(page);
      await expect(pairCheck(page, 'bp-high')).toBeVisible();
      await expect(pairCheck(page, 'bp-review')).toHaveCount(0);
      await closeThroughConfirmation(page, () => modalX(page).click());
    });

    await test.step('a line marked "No es un rechazo" shows its notice; "Volver a considerar" posts restoreBounceSuggestion and reloads', async () => {
      await statusFilter(page).click();
      await page.getByRole('option', { name: /^Pendientes/ }).click();
      await page.getByTestId(`recon-line-row-${MARKED_LINE.id}`).click();
      await expect(page.getByTestId(`recon-line-radio-${MARKED_LINE.id}`)).toBeChecked();
      const notice = page.getByTestId('recon-bounce-dismissed-notice');
      await expect(notice).toContainText('Marcada como no rechazo el');
      await expect(page.getByTestId('recon-bounce-panel')).toHaveCount(0);
      const before = readsOf(pendingQueries, autoMatchRequests);
      const post = requestsOf(page, 'restoreBounceSuggestion');
      await notice.getByTestId('recon-bounce-restore-suggestion').click();
      await post;
      expect(posts.restoreBounceSuggestion).toEqual([{ financialAccountId: ACCOUNT_ID, statementLineId: MARKED_LINE.id }]);
      await expect(page.locator('[data-type="success"]', { hasText: 'La línea vuelve a considerarse como posible rechazo.' })).toBeVisible();
      await expectReloaded(pendingQueries, autoMatchRequests, before);
      await expect(page.getByTestId(`recon-line-radio-${MARKED_LINE.id}`)).toBeChecked();
      await expect(notice).toHaveCount(0);
    });
  });

  test('AI suggestion: the modal row shows the recommended outflow, the panel pre-checks it, discards as "ai" and "Deshacer" restores', async ({ page }) => {
    await login(page);
    const { posts } = await installMocks(page, { ai: AI_85_10 });
    await openReconciliation(page);

    await test.step('the modal row shows the AI-recommended outflow with its percentage, unchecked but tickable', async () => {
      await expect(modal(page)).toBeVisible();
      await expect(shownOutflow(page)).toContainText(AMB_CAND_2.description);
      await expect(shownOutflow(page)).not.toContainText(AMB_CAND_1.description);
      await expect(rowPct(page)).toHaveText('85 %');
      await expect(modal(page).locator('[data-testid^="automatch-bounce-ai-pct-"]')).toHaveCount(1);
      await expect(page.getByTestId('automatch-bounce-reason-bp-amb')).toHaveText('2 salidas posibles');
      await expect(pairInput(page, 'bp-amb')).toBeEnabled();
      await expect(pairInput(page, 'bp-amb')).toHaveAttribute('aria-checked', 'false');
      await expect(excludeButton(page)).toHaveText('Excluir de la conciliación (1)');
    });

    await test.step('the panel keeps the date order, pre-checks the recommended outflow with its notice and discards with choiceSource "ai"', async () => {
      const panel = await reviewAmbiguousInPanel(page);
      expect(await outflowOrder(page)).toEqual(DATE_ORDERED_OUTFLOWS);
      await expect(panel.getByTestId(`recon-bounce-ai-pct-${AMB_CAND_2.id}`)).toHaveText('85 %');
      await expect(panel.getByTestId(`recon-bounce-ai-pct-${AMB_CAND_1.id}`)).toHaveText('10 %');
      await expect(panel.getByTestId(`recon-bounce-radio-${AMB_CAND_2.id}`)).toBeChecked();
      await expect(panel.getByTestId(`recon-bounce-radio-${AMB_CAND_1.id}`)).not.toBeChecked();
      await expect(panel.locator('[data-testid^="recon-bounce-ai-badge-"]')).toHaveCount(0);
      await expect(panel.getByTestId('recon-bounce-notice')).toContainText('La IA sugiere la salida marcada (85 %)');
      const post = requestsOf(page, 'discardPair');
      await panel.getByTestId('recon-bounce-discard').click();
      await post;
      expect(posts.discardPair).toEqual([{
        financialAccountId: ACCOUNT_ID, statementLineId: AMB_CAND_2.id, counterpartLineId: AMB_BOUNCE.id, choiceSource: 'ai',
      }]);
    });

    await test.step('"Deshacer" on the success toast POSTs restorePair', async () => {
      const undo = page.locator('[data-type="success"]').getByRole('button', { name: 'Deshacer' });
      await expect(undo).toBeVisible();
      const post = requestsOf(page, 'restorePair');
      await undo.click();
      await post;
      expect(posts.restorePair).toEqual([{ financialAccountId: ACCOUNT_ID, lineId: AMB_BOUNCE.id }]);
    });
  });

  test('read-only tier: the modal never opens, and "Descartar par" and "No es un rechazo" are disabled and post nothing', async ({ page }) => {
    await login(page, { windowAccessOverrides: { [FINANCIAL_ACCOUNT_WINDOW_ID]: 'read-only' } });
    const { posts } = await installMocks(page);
    const dismissRequests = recordDismissPairRequests(page);
    await openReconciliation(page);
    await selectBounceLineInPanel(page, REVIEW_BOUNCE.id, REVIEW_ORIGINAL.id);
    const panel = page.getByTestId('recon-bounce-panel');
    await expect(panel).toBeVisible();
    await expect(modal(page)).toHaveCount(0);
    await expect(page.getByTestId('financial-account-automatch')).toHaveCount(0);
    await expect(panel.getByTestId('recon-bounce-discard')).toBeDisabled();
    await expect(panel.getByTestId('recon-bounce-dismiss')).toBeDisabled();
    await panel.getByTestId('recon-bounce-dismiss').click({ force: true });
    await panel.getByTestId('recon-bounce-discard').click({ force: true });
    await panel.getByTestId('recon-bounce-discard').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`recon-line-row-${REVIEW_BOUNCE.id}`)).toBeVisible();
    await settle(page);
    expect(dismissRequests).toEqual([]);
    expect(posts.dismissPair).toEqual([]);
    expect(posts.discardPair).toEqual([]);
    await expect(page.locator('[data-type="success"]')).toHaveCount(0);
  });

  test('flag off: no yellow card, no bounce KPI and the original apply payload', async ({ page }) => {
    await login(page);
    const { posts, pendingQueries } = await installMocks(page, { flagOn: false });
    await openReconciliation(page);

    await expect(modal(page)).toBeVisible();
    await expect(page.getByTestId('automatch-bounce-section')).toHaveCount(0);
    await expect(modal(page)).not.toContainText('Posibles rechazos');
    await expect(page.getByTestId('automatch-bounce-exclude')).toHaveCount(0);
    // The green card is the whole modal, with its own button.
    await expect(modal(page).getByTestId('automatch-statements-section')).toContainText('Líneas del extracto bancario');
    await expect(applyButton(page)).toHaveText('Conciliar seleccionadas (1)');

    const post = requestsOf(page, 'applySuggestions');
    await applyButton(page).click();
    await post;
    expect(posts.applySuggestions).toEqual([{
      financialAccountId: ACCOUNT_ID,
      groups: [{ statementLineId: TX_LINE.id, operationIds: ['trx-1'] }],
    }]);
    await expect(modal(page)).toHaveCount(0);

    // The panel offers neither of the bounce entries, and never asks for status=discarded.
    await page.getByRole('button', { name: /^Pendientes \(/ }).click();
    await expect(page.getByRole('option', { name: /^Conciliadas/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /^Posibles rechazos/ })).toHaveCount(0);
    await expect(page.getByRole('option', { name: /^Descartadas/ })).toHaveCount(0);
    expect(pendingQueries.every((q) => !q.has('status'))).toBe(true);
  });

  test('narrow layout at 768px with long bank text: the modal row and the panel keep the AI mark inside, nothing scrolls sideways', async ({ page }) => {
    // The long-text candidate is the most probable one.
    const AI_LONG = { [AMB_BOUNCE.id]: { probabilities: { [AMB_CAND_1.id]: 5, [AMB_CAND_2.id]: 90 }, none: 3, recommendedLineId: AMB_CAND_2.id } };
    await page.setViewportSize({ width: 768, height: 900 });
    await login(page);
    await installMocks(page, { ai: AI_LONG, longDescriptions: true });
    await openReconciliation(page);
    await expect(modal(page)).toBeVisible();

    await test.step('modal at 768px: the row does not overflow, the outflow stays readable and its mark inside the modal', async () => {
      await expect(rowPct(page)).toHaveText('90 %');
      await expect(shownOutflow(page)).toContainText('TRANSFERENCIA INMEDIATA');
      const box = await rowPct(page).boundingBox();
      const modalBox = await modal(page).boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(modalBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(modalBox.x + modalBox.width + 1);
      const narrow = await measureRow(page);
      expect(narrow.row.scroll).toBeLessThanOrEqual(narrow.row.client);
      expect(narrow.body[0]).toBeLessThanOrEqual(narrow.body[1]);
      expect(narrow.page[0]).toBeLessThanOrEqual(narrow.page[1]);
      expect(narrow.length).toBeGreaterThan(40);
      expect(narrow.visibleChars).toBeGreaterThanOrEqual(20);
      expect(narrow.amountColumn).toBeLessThan(160);
      expect(narrow.pct.left).toBeGreaterThanOrEqual(narrow.row.left - 1);
      expect(narrow.pct.right).toBeLessThanOrEqual(narrow.row.right + 1);
      expect(narrow.pct.top).toBeGreaterThanOrEqual(narrow.row.top - 1);
      expect(narrow.pct.bottom).toBeLessThanOrEqual(narrow.row.bottom + 1);

      // The same modal at 1248 px keeps the wide layout: the 160 px amount column and more text.
      await page.setViewportSize({ width: 1248, height: 900 });
      await expect.poll(async () => Math.round((await measureRow(page)).amountColumn)).toBe(160);
      const wide = await measureRow(page);
      expect(wide.row.scroll).toBeLessThanOrEqual(wide.row.client);
      expect(wide.page[0]).toBeLessThanOrEqual(wide.page[1]);
      expect(wide.visibleChars).toBeGreaterThan(narrow.visibleChars);
      expect(wide.pct.right).toBeLessThanOrEqual(wide.row.right + 1);
      await page.setViewportSize({ width: 768, height: 900 });
    });

    await test.step('panel at 768px: the row keeps its mark inside the panel and the row, the footer fits, no sideways scroll', async () => {
      const panel = await reviewAmbiguousInPanel(page);
      const pct = panel.getByTestId(`recon-bounce-ai-pct-${AMB_CAND_2.id}`);
      await expect(pct).toHaveText('90 %');
      await expect(panel.locator('[data-testid^="recon-bounce-ai-badge-"]')).toHaveCount(0);
      const panelBox = await panel.boundingBox();
      const rowBox = await panel.getByTestId(`recon-outflow-row-${AMB_CAND_2.id}`).boundingBox();
      const box = await pct.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(panelBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      expect(box.x + box.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(rowBox.y + rowBox.height + 1);
      const footerBox = await panel.getByTestId('recon-bounce-footer').boundingBox();
      expect(footerBox.x + footerBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(pageOverflow).toBeLessThanOrEqual(0);
    });
  });
});
