import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { timePresetLabel } from './timePresets';
import { TIME_RANGE, TIME_RANGE_NOW } from '@/utils/constants';
import { TIME_RANGE as PUBLIC_RANGE, TIME_RANGE_NOW as PUBLIC_NOW } from '@/public-dashboard/utils/constants';
import { TIME_RANGE_PRESETS } from '@/components/tagAnalyzer/panel/rangeControl/rangePresets';
import { DistanceQuickWindows } from '@/components/modal/DistanceRangeTab';
import { QuickTimeRange } from '@/design-system/components';
import { QuickTimeRange as TagQuickTimeRange } from '@/components/tagAnalyzer/ui/QuickTimeRange';
import { SelectTimeRanges } from '@/public-dashboard/components/SelectTimeRanges';

test('all built-in time presets translate while their original values remain unchanged', async () => {
    const groups = [...TIME_RANGE, TIME_RANGE_NOW, ...PUBLIC_RANGE, PUBLIC_NOW, ...TIME_RANGE_PRESETS];
    const before = JSON.stringify(groups);
    try {
        await act(async () => { await i18n.changeLanguage('en'); });
        for (const option of groups.flat()) expect(timePresetLabel(option, i18n.t)).toBe(option.name);
        await act(async () => { await i18n.changeLanguage('ko'); });
        for (const option of groups.flat()) expect(timePresetLabel(option, i18n.t)).toMatch(/[가-힣]/);
        expect(timePresetLabel({ name: 'custom user value' }, i18n.t)).toBe('custom user value');
        expect(JSON.stringify(groups)).toBe(before);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('selecting a translated preset returns the original range object', async () => {
    const onSelect = jest.fn();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        render(<QuickTimeRange options={TIME_RANGE} translatePresets onSelect={onSelect} />);
        fireEvent.click(screen.getByRole('button', { name: '데이터의 최근 5초' }));
        expect(onSelect).toHaveBeenCalledWith(TIME_RANGE[1][0]);
        expect(onSelect.mock.calls[0][0].value).toEqual(TIME_RANGE[1][0].value);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('public and tag analyzer shortcuts use metadata and pass the original option back', async () => {
    const custom = { key: 'custom', name: 'Last 5 seconds of data', value: ['user', 'range'] };
    const onSelect = jest.fn();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        render(<>
            <SelectTimeRanges onClick={onSelect} />
            <TagQuickTimeRange translatePresets options={[[custom], TIME_RANGE_PRESETS[2]]} onSelect={onSelect} />
        </>);
        fireEvent.click(screen.getByText('데이터의 최근 5초'));
        fireEvent.click(screen.getByText(custom.name));
        fireEvent.click(screen.getByText(i18n.t('time-presets.1.first.label')));
        expect(onSelect.mock.calls[0][0]).toBe(PUBLIC_RANGE[1][0]);
        expect(onSelect.mock.calls[1][0]).toBe(custom);
        expect(onSelect.mock.calls[2][0]).toBe(TIME_RANGE_PRESETS[2][0]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('a focused distance shortcut keeps its identity and range as its label changes', async () => {
    const select = jest.fn();
    const bounds = { min: 0, max: 1000 };
    render(<DistanceQuickWindows pBounds={bounds} pOnSelect={select} />);
    const shortcut = screen.getByTestId('last-25');
    shortcut.focus();
    fireEvent.click(shortcut);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('last-25')).toHaveFocus();
        expect(shortcut).not.toHaveTextContent('Last 25%');
        fireEvent.click(shortcut);
        expect(select).toHaveBeenCalledTimes(2);
        expect(select.mock.calls[1]).toEqual(select.mock.calls[0]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

// Frozen from the original three declarations, including the legacy English plurals.
test('preserves every key, name and value in 60 dashboard entries and 10 first-data shortcuts', () => {
    const now = [
        [1, 'Last 5 seconds', ['now-5s', 'now']],
        [2, 'Last 10 seconds', ['now-10s', 'now']],
        [3, 'Last 5 minutes', ['now-5m', 'now']],
        [4, 'Last 10 minutes', ['now-10m', 'now']],
        [5, 'Last 1 hour', ['now-1h', 'now']],
        [6, 'Last 3 hour', ['now-3h', 'now']],
        [7, 'Last 1 days', ['now-1d', 'now']],
        [8, 'Last 3 days', ['now-3d', 'now']],
        [9, 'Last 1 months', ['now-1M', 'now']],
        [10, 'Last 1 year', ['now-1y', 'now']],
    ];
    const last = [
        [50, 'Last 5 seconds of data', ['last-5s', 'last']],
        [51, 'Last 10 seconds of data', ['last-10s', 'last']],
        [52, 'Last 5 minutes of data', ['last-5m', 'last']],
        [53, 'Last 10 minutes of data', ['last-10m', 'last']],
        [54, 'Last 1 hour of data', ['last-1h', 'last']],
        [55, 'Last 3 hour of data', ['last-3h', 'last']],
        [56, 'Last 1 days of data', ['last-1d', 'last']],
        [57, 'Last 3 days of data', ['last-3d', 'last']],
        [58, 'Last 1 months of data', ['last-1M', 'last']],
        [59, 'Last 1 year of data', ['last-1y', 'last']],
    ];
    const first = [
        ['first+5s', 'First 5 seconds of data', ['first', 'first+5s']],
        ['first+10s', 'First 10 seconds of data', ['first', 'first+10s']],
        ['first+5m', 'First 5 minutes of data', ['first', 'first+5m']],
        ['first+10m', 'First 10 minutes of data', ['first', 'first+10m']],
        ['first+1h', 'First 1 hour of data', ['first', 'first+1h']],
        ['first+3h', 'First 3 hours of data', ['first', 'first+3h']],
        ['first+1d', 'First 1 day of data', ['first', 'first+1d']],
        ['first+3d', 'First 3 days of data', ['first', 'first+3d']],
        ['first+1M', 'First 1 month of data', ['first', 'first+1M']],
        ['first+1y', 'First 1 year of data', ['first', 'first+1y']],
    ];

    const firstNumKey: number = TIME_RANGE_NOW[0].key;
    const secondNumKey: number = TIME_RANGE[1][0].key;
    expect([firstNumKey, secondNumKey]).toEqual([1, 50]);
    const tuples = (options: { key: number | string; name: string; value: string[] }[]) =>
        options.map(({ key, name, value }) => [key, name, value]);
    expect([TIME_RANGE_NOW, ...TIME_RANGE, PUBLIC_NOW, ...PUBLIC_RANGE].map(tuples)).toEqual([now, now, last, now, now, last]);
    expect(TIME_RANGE_PRESETS.map(tuples)).toEqual([now, last, first]);
});
