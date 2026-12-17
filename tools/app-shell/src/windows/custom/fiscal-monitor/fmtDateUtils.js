export function fmtDate(raw) {
  if (!raw) return '—';
  const parts = String(raw).split(/[-/]/);
  if (parts.length !== 3) return raw;
  const [a, b, c] = parts.map(p => p.trim());
  return a.length === 4 ? `${c}/${b}/${a}` : `${a}/${b}/${c}`;
}

// CSV exports share the grid's date format (DD/MM/YYYY) so every monitor section exports the
// same text; missing dates export as an empty cell instead of the grid's dash (ETP-6598).
export function csvDate(raw) {
  if (!raw || raw === '—') return '';
  return fmtDate(raw);
}
