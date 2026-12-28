import { chartColumns, chartData, firstSettings, numberText, pickSplit, pickX, toggleY, wallTime, zoneName } from './sqlChart';
import { init } from 'echarts';
import { roundTicks } from '@/components/screens/catalog/valueTicks';
import { barLayout, sqlChartOption, timeText, valueNear } from './sqlChartOption';

const at = (aMinute: number) => `2026-12-23 10:${String(aMinute).padStart(2, '0')}:00 +09:00`;
const TAGS = chartColumns({ columns: ['NAME', 'TIME', 'VALUE', 'N'], types: ['string', 'datetime', 'double', 'int32'] });
const ROWS = [
    ['b', at(1), 2, 1],
    ['a', at(0), 1, 1],
    ['b', at(0), 3, null],
];

test('a tag table is lines over time, a line for each name', () => {
    expect(firstSettings(TAGS, ROWS)).toEqual({ x: 1, split: 0, ys: [2], shape: 'line' });
    const { series, total, categories } = chartData(ROWS, TAGS, firstSettings(TAGS, ROWS));
    expect(series.map(({ name, points }) => [name, points.map(([, aValue]) => aValue)])).toEqual([
        ['b', [3, 2]],
        ['a', [1]],
    ]);
    expect([total, categories]).toEqual([2, undefined]);
});

test('without a time it is bars, not split, with every number', () => {
    const sColumns = chartColumns({ columns: ['NAME', 'AVG', 'MAX'], types: ['string', 'double', 'double'] });
    const sRows = [
        ['a', 1, 2],
        ['b', 3, 4],
    ];
    expect(firstSettings(sColumns, sRows)).toEqual({ x: 0, split: null, ys: [1, 2], shape: 'bar' });
    const sData = chartData(sRows, sColumns, firstSettings(sColumns, sRows));
    expect(sData.categories).toEqual(['a', 'b']);
    expect(sData.series.map(({ name }) => name)).toEqual(['AVG', 'MAX']);
});

test('without NAME it is split by the first text whose values come again', () => {
    const sColumns = chartColumns({ columns: ['T', 'ID', 'LINE', 'V'], types: ['datetime', 'string', 'string', 'double'] });
    const sRows = Array.from({ length: 6 }, (_, i) => [at(i), `id-${i}`, `line-${i % 2}`, i]);
    expect(firstSettings(sColumns, sRows).split).toBe(2);
});

test('a result of one number column draws it over itself', () => {
    const sColumns = chartColumns({ columns: ['COUNT(*)'], types: ['int64'] });
    expect(firstSettings(sColumns, [[3]])).toEqual({ x: 0, split: null, ys: [0], shape: 'bar' });
});

test('what the X axis took goes back when it moves on, and stays when it was picked since', () => {
    const sFirst = firstSettings(TAGS, ROWS);
    const sByName = pickX(sFirst, TAGS, 0);
    expect(sByName.split).toBeNull();
    expect(pickX(sByName, TAGS, 1)).toMatchObject({ x: 1, split: 0 });
    expect(pickX(pickSplit(sByName, null), TAGS, 1)).toMatchObject({ x: 1, split: null });
    const sByValue = pickX(sFirst, TAGS, 2);
    expect(sByValue.ys).toEqual([3]);
    expect(pickX(sByValue, TAGS, 1).ys).toEqual([2]);
    expect(pickX(toggleY({ ...sByValue, ys: [2, 3] }, 2), TAGS, 1).ys).toEqual([3]);
});

test('the last Y column cannot be taken off', () => {
    const sFirst = firstSettings(TAGS, ROWS);
    expect(toggleY(sFirst, 2)).toBe(sFirst);
    expect(toggleY(sFirst, 3).ys).toEqual([2, 3]);
});

test('eight series are drawn, in the order they come, and the rest are counted', () => {
    const sRows = Array.from({ length: 48 }, (_, i) => [`t${i % 24}`, at(i), i, i]);
    const { series, total } = chartData(sRows, TAGS, firstSettings(TAGS, sRows));
    expect(series.map(({ name }) => name)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']);
    expect(new Set(series.map(({ color }) => color)).size).toBe(8);
    expect(total).toBe(24);
});

test('two columns of one name are two series', () => {
    const sColumns = chartColumns({ columns: ['VALUE', 'VALUE', 'T'], types: ['double', 'double', 'datetime'] });
    const { series } = chartData([[1, 2, at(0)]], sColumns, firstSettings(sColumns, [[1, 2, at(0)]]));
    expect(series).toHaveLength(2);
});

test('a time is what the clock of its zone shows, to the microsecond', () => {
    expect(timeText(wallTime('2026-12-23 10:00:00.25 +09:00')!)).toBe('2026-12-23 10:00:00.250');
    expect(timeText(wallTime('2026-12-23 10:00:00 -05:00')!)).toBe('2026-12-23 10:00:00');
    expect(wallTime(null)).toBeNull();
    expect(zoneName('Asia/Seoul', TAGS, ROWS)).toBe('Asia/Seoul');
    expect(zoneName('LOCAL', TAGS, [['a', '2026-12-23 10:00:00 +13:45', 1, 1]])).toBe('UTC+13:45');
});

test('a value far from the pointer is not told as the value there', () => {
    const sPoints = [
        [0, 1],
        [100, 2],
    ] as const;
    expect(valueNear(sPoints, 99, 5)).toBe(2);
    expect(valueNear(sPoints, 50, 5)).toBeUndefined();
});

test('bars stand side by side until one would be under 2px', () => {
    const series = (aCount: number, aTimes: number) =>
        Array.from({ length: aCount }, (_, i) => ({ key: `${i}`, name: `${i}`, color: '#000000', points: Array.from({ length: aTimes }, (_x, j) => [j * 1000, 1] as const) }));
    expect(barLayout(series(2, 8), undefined, 600).isShared).toBe(false);
    expect(barLayout(series(3, 720), undefined, 600).isShared).toBe(true);
    expect(barLayout(series(1, 720), undefined, 600).isShared).toBe(false);
    expect(barLayout(series(2, 8), 8, 600).isShared).toBe(false);
});

test('a number keeps the figures that tell it', () => {
    expect([3, 2.123456, 0.0001234, -0.5].map(numberText)).toEqual(['3', '2.1235', '0.0001234', '-0.5']);
});

test('a value axis is in full until the billions, and from 0 to 1 with nothing but zeros', () => {
    expect([0, 0.3, 0.6].map(roundTicks(0, 0, 4))).toEqual(['0', '0.3', '0.6']);
    expect([300_000, 1_200_000].map(roundTicks(0, 1_100_000, 4))).toEqual(['300,000', '1,200,000']);
    expect([1e9, 5e9].map(roundTicks(1e9, 5e9, 4))).toEqual(['1e9', '5e9']);
});

test.each<['line' | 'bar' | 'dot', number[]]>([
    ['line', [1012.052, 1012.063]],
    ['dot', [1012.052, 1012.063]],
    ['line', [1_766_500_100, 1_766_501_800]],
    ['line', [500_000_001, 500_000_009]],
    ['line', [7.125]],
    ['line', [0]],
    ['line', [0, 1_200_000]],
    ['bar', [1012.052, 1012.063]],
    ['bar', [-0.00002, 0.00003]],
    ['bar', [2e12, 5e12]],
])('a %s of %j has a different number at every place of its axis', (aShape, aValues) => {
    const sChart = init(null as any, undefined, { renderer: 'svg', ssr: true, width: 600, height: 300 });
    const points = aValues.map((aValue, i): [number, number] => [i * 60_000, aValue]);
    sChart.setOption(sqlChartOption({ series: [{ key: 'a', name: 'a', color: '#6f93ff', points }] as any, categories: undefined }, aShape, 600) as any);
    const sLabels = ((sChart as any).getModel().getComponent('yAxis').axis.getViewLabels() as { formattedLabel: string }[]).map(({ formattedLabel }) => formattedLabel);
    sChart.dispose();
    expect(sLabels.length).toBeGreaterThan(1);
    expect(new Set(sLabels).size).toBe(sLabels.length);
});
