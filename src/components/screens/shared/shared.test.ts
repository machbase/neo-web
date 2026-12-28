import i18n from '@/i18n';
import { cellTime } from './cellTime';
import { columnStats } from './columnStats';
import { conditionLabel, filterRows, type RowCondition } from './rowFilter';

const rows = [
    ['motor_01', 2, '2026-12-21 14:20:00.500'],
    ['motor_02', 10, '2026-12-21 14:20:01'],
    [null, null, null],
    ['Oven', 7.5, '2026-12-21 14:20:02'],
];
const only = (aCondition: RowCondition) => filterRows(rows, [aCondition]).map((aRow) => aRow[0]);

test('conditions compare numbers as numbers and leave out empty cells', () => {
    expect(only({ column: 0, op: 'has', value: ' MOTOR ' })).toEqual(['motor_01', 'motor_02']);
    expect(only({ column: 1, op: 'ge', value: '7.5' })).toEqual(['motor_02', 'Oven']);
    expect(only({ column: 1, op: 'le', value: '7.5' })).toEqual(['motor_01', 'Oven']);
    expect(only({ column: 1, op: 'eq', value: '2.0' })).toEqual(['motor_01']);
    expect(only({ column: 1, op: 'ne', value: '2' })).toEqual(['motor_02', null, 'Oven']);
    expect(only({ column: 0, op: 'nul', value: '' })).toEqual([null]);
    expect(conditionLabel(['NAME', 'VALUE'], { column: 1, op: 'ge', value: '7' }, i18n.t.bind(i18n))).toBe('VALUE at least 7');
});

test('an address is compared part by part, and only with an address', () => {
    const sRows = [['10.0.3.9'], ['10.0.3.10'], ['10.0.3.100'], ['9.255.255.255'], ['10.0.3'], [null]];
    const left = (op: 'ge' | 'le' | 'eq' | 'ne', value: string) => filterRows(sRows, [{ column: 0, op, value }]).map(([aCell]) => aCell);
    expect(left('ge', '10.0.3.9')).toEqual(['10.0.3.9', '10.0.3.10', '10.0.3.100']);
    expect(left('le', '10.0.3.10')).toEqual(['10.0.3.9', '10.0.3.10', '9.255.255.255', '10.0.3']);
    expect(left('eq', '10.0.3.10')).toEqual(['10.0.3.10']);
    expect(left('ne', '10.0.3.10')).toEqual(['10.0.3.9', '10.0.3.100', '9.255.255.255', '10.0.3', null]);
    // a number is no address
    expect(filterRows([['10.0.3.9'], [12]], [{ column: 0, op: 'ge', value: '11' }])).toEqual([[12]]);
});

test('an empty cell does not equal 0', () => {
    const sRows = [[0], ['0'], [null], [''], [' '], [5]];
    const left = (op: 'eq' | 'ne', value: string) => filterRows(sRows, [{ column: 0, op, value }]).map(([aCell]) => aCell);
    expect(left('ne', '0')).toEqual([null, '', ' ', 5]);
    expect(left('eq', '0')).toEqual([0, '0']);
    expect(left('ne', 'x')).toHaveLength(6);
});

test('a DATETIME cell is read in whichever form the server wrote it', () => {
    const sAt = Date.UTC(2026, 11, 21, 14, 20, 0, 500);
    expect(cellTime('2026-12-21 14:20:00.500')).toBe(sAt);
    expect(cellTime('2026-12-21T14:20:00.5')).toBe(sAt);
    expect(cellTime(`${sAt}000000`)).toBe(sAt);
    expect(cellTime(sAt)).toBe(sAt);
    expect(cellTime(1797862800)).toBe(1797862800000);
    expect(cellTime('14:20:00')).toBeUndefined();
    expect(cellTime(null)).toBeUndefined();
});

test('every bar leaves exactly the rows it counted', () => {
    const [sName, sValue, sTime] = columnStats(['string', 'double', 'datetime'], rows);
    expect(sName).toMatchObject({ empty: 1, distinct: 3, more: 0 });
    expect(sName.min).toBeUndefined();
    expect(sValue).toMatchObject({ min: 2, max: 10, average: 6.5 });
    expect(sTime).toMatchObject({ min: '2026-12-21 14:20:00.500', max: '2026-12-21 14:20:02' });
    for (const aStats of [sName, sValue, sTime]) {
        expect(aStats.bars.reduce((aSum, aBar) => aSum + aBar.count, 0)).toBe(3);
        for (const aBar of aStats.bars) expect(filterRows(rows, [aBar.condition])).toHaveLength(aBar.count);
    }
});

test('a bar of text keeps to its own spelling', () => {
    const sRows = [['a'], ['A'], ['01'], ['1']];
    for (const aBar of columnStats(['string'], sRows)[0].bars) expect(filterRows(sRows, [aBar.condition])).toEqual([[aBar.label]]);
});

test('one value has one bar; no rows have none', () => {
    const [sSame] = columnStats(['int32'], [[5], [5]]);
    expect(sSame.bars).toMatchObject([{ label: '5', count: 2 }]);
    expect(columnStats(['int32'], [])).toEqual([{ empty: 0, distinct: 0, bars: [], more: 0, allDiffer: false }]);
});

test('only text whose values never repeat is said to differ', () => {
    const differ = (aType: string, aCells: unknown[]) =>
        columnStats(
            [aType],
            aCells.map((aCell) => [aCell]),
        )[0].allDiffer;
    expect(differ('string', ['a', 'b', null])).toBe(true);
    expect(differ('string', ['a', 'b', 'a'])).toBe(false);
    expect(differ('string', ['a'])).toBe(false);
    expect(differ('double', [1, 2])).toBe(false);
});

test('both ends of a bar are written alike', () => {
    const [sBytes] = columnStats(['int64'], [[19695], [8962357]]);
    expect(sBytes.bars[0].range).toEqual(['19,695', '764,917']);
    expect(sBytes.bars[11].range).toEqual(['8,217,135', '8,962,357']);
    const [sSmall] = columnStats(['double'], [[1000], [1006]]);
    expect(sSmall.bars[1].range).toEqual(['1,000.5', '1,001']);
});
