import { renderHook } from '@testing-library/react';
import { useShortTime } from './shortTime';

afterEach(() => jest.useRealTimers());

it('names today and yesterday by the calendar, and gives the date of any other day', () => {
    jest.useFakeTimers();
    // the first of a month, just after midnight: yesterday is a minute ago, and in another month
    jest.setSystemTime(new Date(2026, 2, 1, 0, 1));
    const { result } = renderHook(() => useShortTime());
    expect(result.current(new Date(2026, 2, 1, 0, 0).getTime())).toBe('Today 00:00');
    expect(result.current(new Date(2026, 1, 28, 0, 0).getTime())).toBe('Yesterday 00:00');
    expect(result.current(new Date(2026, 1, 27, 23, 59).getTime())).toBe('Feb 27 23:59');
    expect(result.current(new Date(2025, 1, 28, 12, 0).getTime())).toBe('Feb 28 12:00');
});
