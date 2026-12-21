// @covers tools/app-shell/src/windows/custom/calendar/yearPeriodStatus.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import {
  YEAR_PERIOD_STATUS_LABELS,
  YEAR_PERIOD_STATUS_VARIANTS,
  YEAR_PERIODS_CHANGED_EVENT,
  YearPeriodStatusTag,
  isYearClosed,
} from '../yearPeriodStatus.jsx';

describe('isYearClosed', () => {
  it.each([[true, true], ['Y', true], [false, false], ['N', false], [undefined, false]])(
    'etgoIsClosed %j -> %s', (v, expected) => {
      expect(isYearClosed({ etgoIsClosed: v })).toBe(expected);
    });

  it('is false without a year', () => {
    expect(isYearClosed(undefined)).toBe(false);
  });
});

describe('year period status definitions', () => {
  it('maps N/O/C/P/M to their label keys', () => {
    expect(YEAR_PERIOD_STATUS_LABELS).toEqual({
      N: 'calendarYearStatusAllNeverOpened',
      O: 'calendarYearStatusAllOpened',
      C: 'calendarYearStatusAllClosed',
      P: 'calendarYearStatusAllPermanentlyClosed',
      M: 'calendarPeriodStatusMixed',
    });
  });

  it('maps N/O/C/P/M to their tone variants', () => {
    expect(YEAR_PERIOD_STATUS_VARIANTS).toEqual({ N: 'neutral', O: 'green', C: 'yellow', P: 'red', M: 'neutral' });
  });

  it('exposes the periods-changed window event name', () => {
    expect(YEAR_PERIODS_CHANGED_EVENT).toBe('calendar:yearPeriodsChanged');
  });
});

describe('YearPeriodStatusTag', () => {
  it.each(Object.entries(YEAR_PERIOD_STATUS_LABELS))('renders %s with its label key', (code, key) => {
    render(<YearPeriodStatusTag status={code} />);

    expect(screen.getByTestId(`year-period-status-${code}`)).toHaveTextContent(key);
  });

  it('falls back to the raw code for an unknown status', () => {
    render(<YearPeriodStatusTag status="Z" />);

    expect(screen.getByTestId('year-period-status-Z')).toHaveTextContent('Z');
  });

  it('renders nothing without a status', () => {
    const { container } = render(<YearPeriodStatusTag status="" />);

    expect(container).toBeEmptyDOMElement();
  });
});
