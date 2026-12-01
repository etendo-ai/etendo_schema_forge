/**
 * @covers tools/app-shell/src/components/CurrentWindowContext.jsx
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { CurrentWindowProvider, useCurrentWindowContext } from '../CurrentWindowContext';

const wrapper = ({ children }) => <CurrentWindowProvider>{children}</CurrentWindowProvider>;

describe('CurrentWindowContext.register', () => {
  it('keeps isNew, the labels of the empty mandatory fields and the line count', () => {
    const { result } = renderHook(() => useCurrentWindowContext(), { wrapper });
    act(() => result.current.register({
      spec: 'sales-order', tabTitle: 'Header', selectedRecords: [{ documentNo: '<1000044>' }],
      isFormEditing: true, isNew: true, missingRequired: ['Contacto', 'Dirección', 42, ''], lineCount: 0,
    }));
    expect(result.current.current).toMatchObject({ isNew: true, missingRequired: ['Contacto', 'Dirección'], lineCount: 0 });
  });

  it('defaults to a saved record with nothing missing and unknown lines', () => {
    const { result } = renderHook(() => useCurrentWindowContext(), { wrapper });
    act(() => result.current.register({ spec: 'sales-order', tabTitle: 'Header' }));
    expect(result.current.current).toMatchObject({ isNew: false, missingRequired: [], lineCount: null });
  });
});
