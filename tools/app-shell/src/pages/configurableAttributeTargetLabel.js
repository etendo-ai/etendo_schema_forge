function clean(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

/** Validate the target DTO contract before its URL can be used for authenticated requests. */
export function isConfigurableAttributeTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return false;

  const tableId = clean(target.tableId);
  const url = clean(target.url);
  const route = url.split('/');
  const hasNeoEntityUrl = route.length === 5
    && route[1] === 'sws'
    && route[2] === 'neo'
    && Boolean(route[3] && route[4])
    && !url.includes('?')
    && !url.includes('#');

  return Boolean(tableId && hasNeoEntityUrl && (clean(target.spec) || clean(target.entity)));
}

/** Build a readable target option label even when optional AD display names are absent. */
export function configurableAttributeTargetLabel(target) {
  const label = clean(target?.label);
  const tableName = clean(target?.tableName);
  const entity = clean(target?.entity);
  const spec = clean(target?.spec);
  const tableId = clean(target?.tableId);
  const specEntity = [spec, entity].filter(Boolean).join('/');
  const parts = [...new Set([label, tableName, specEntity, tableId].filter(Boolean))];

  return parts.slice(0, 2).join(' · ') || 'Unknown target';
}
