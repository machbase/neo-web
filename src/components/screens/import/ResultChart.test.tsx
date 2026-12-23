import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { ResultChart, type ChartChoice } from './ResultChart';

let mockOption: any;
jest.mock('@/components/chart/EChart', () => ({
    EChart: ({ option }: any) => {
        mockOption = option;
        return null;
    },
}));

const show = (aRows: unknown[][], aChoice: ChartChoice = {}) =>
    render(
        <ResultChart data={{ columns: ['tag', 'at', 'value'], types: ['varchar', 'datetime', 'double'], rows: aRows }} choice={aChoice} onChoose={jest.fn()} />,
    );

test('the legend takes a line away with the dot at its end', () => {
    show([
        ['a', '2026-12-20 21:40:00', 1],
        ['b', '2026-12-20 21:40:00', 9000],
        ['a', '2026-12-20 21:40:01', 2],
        ['b', '2026-12-20 21:40:01', 9001],
    ]);
    expect(mockOption.legend.show).toBe(true);
    expect(mockOption.series.map(({ name, type }: any) => `${name} ${type}`)).toEqual(['a line', 'b line', 'a scatter', 'b scatter']);
    expect(screen.getByTestId('sql-chart-last')).toHaveTextContent('2a9,001b');
});

test('a small value is not cut to 0.00', () => {
    show([
        ['a', '2026-12-20 21:40:00', 0.0031],
        ['a', '2026-12-20 21:40:01', 0.001484],
    ]);
    expect(mockOption.legend.show).toBe(false);
    expect(screen.getByTestId('sql-chart-last')).toHaveTextContent('0.0015');
    // at the pointer it is whole
    expect(mockOption.tooltip.formatter([{ seriesName: 'a', color: '#fff', value: [0, 0.001484] }])).toHaveTextContent('0.001484a');
});

test('bars over time say that they are the last ones, and a line without a name has a dash for it', () => {
    const sRows = [...Array(70)].map((_, i) => [i % 2 ? 'a' : '', `2026-12-20 21:${String(i % 60).padStart(2, '0')}:00`, -i]);
    const { rerender } = show([...sRows, ...sRows], { kind: 'bar' });
    expect(screen.getByRole('heading')).toHaveTextContent('last 60 bars');
    expect(mockOption.series.map(({ name }: any) => name)).toEqual(['–', 'a']);
    // the axis stays under the values that are below 0
    expect(mockOption.xAxis.axisLine.onZero).toBe(false);
    rerender(<div />);
    show(sRows);
    expect(screen.getByRole('heading')).not.toHaveTextContent('last');
});

test('the days on the axis are in the words of the language', async () => {
    show([['a', '2026-12-20 21:40:00', 1]]);
    expect(mockOption.xAxis.axisLabel.formatter.day).toBe('{MMM} {d}');
    try {
        await act(async () => void (await i18n.changeLanguage('ko')));
        expect(mockOption.xAxis.axisLabel.formatter.day).toBe('{M}월 {d}일');
    } finally {
        await act(async () => void (await i18n.changeLanguage('en')));
    }
});

test('a list of bars shows the digits a small value has', () => {
    show(
        [
            ['a', '2026-12-20 21:40:00', 0.0031],
            ['b', '2026-12-20 21:40:00', 0.000000101],
        ],
        { x: 'tag' },
    );
    expect(screen.getByText('0.0031')).toBeInTheDocument();
    expect(screen.getByText('1.01e-7')).toBeInTheDocument();
});
