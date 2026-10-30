function clean(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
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
