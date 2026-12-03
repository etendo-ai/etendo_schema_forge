/**
 * The file name a report export downloads as (ETP-5013, moved out of ReportViewerPage by ETP-6417 so the interactive views import
 * it without importing the page).
 */
// Downloaded file name stamp (ETP-5013) — "<report-id>-DD-MM-YYYY.<ext>",
// mirroring Classic's own export naming (e.g. "Trial Balance-26-08-2026
// ...pdf") so a report downloaded twice in the same day no longer silently
// overwrites the earlier file. Local wall-clock time on purpose — this is a
// download-moment stamp for the person clicking the button, not a
// business/calendar date, so it deliberately does NOT go through
// parseCalendarDate/formatCalendarDate (dateOnly.js) — those are for
// timezone-safe business dates, a different problem.
export function buildReportFilename(reportId, format, suffix = '') {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${reportId}${suffix}-${dd}-${mm}-${yyyy}.${format}`;
}
