import { describe, expect, it } from 'vitest';
import { configurableAttributeTargetLabel } from '../configurableAttributeTargetLabel.js';

describe('configurableAttributeTargetLabel', () => {
  it('shows the AD label and table name when available', () => {
    expect(configurableAttributeTargetLabel({
      label: 'Product',
      tableName: 'M_PRODUCT',
      tableId: '208',
    })).toBe('Product · M_PRODUCT');
  });

  it('falls back to the NEO spec and entity when AD names are blank', () => {
    expect(configurableAttributeTargetLabel({
      label: '  ',
      tableName: '',
      spec: 'crm',
      entity: 'businessPartner',
      tableId: '291',
    })).toBe('crm/businessPartner · 291');
  });

  it('falls back to the stable table ID when all display metadata is missing', () => {
    expect(configurableAttributeTargetLabel({ tableId: 'table-123' })).toBe('table-123');
  });

  it('never renders an empty separator for an incomplete target', () => {
    expect(configurableAttributeTargetLabel({ label: '', tableName: null })).toBe('Unknown target');
  });
});
