import { convertDashboardMinMaxRows, repairDashboardBlockForTableColumns } from './dashboardBlockColumns';
import { isNumericBaseTimeBlock } from './timeFieldColumns';

const BASETIME_FLAG = 0x01000000;

describe('dashboard block column helpers', () => {
    test('the selected live column wins over a saved distance type, except for typed SQL', () => {
        const block = { timeType: 20, timeBaseTime: true, tableInfo: [['OD', 20, 0, 1, BASETIME_FLAG], ['TIME', 6]] };
        expect(isNumericBaseTimeBlock({ ...block, time: 'time' })).toBe(false);
        expect(isNumericBaseTimeBlock({ ...block, time: 'OD', timeType: 6 })).toBe(true);
        expect(isNumericBaseTimeBlock({ ...block, time: 'missing' })).toBe(true);
        expect(isNumericBaseTimeBlock({ ...block, time: 'OD', customFullTyping: { use: true } })).toBe(false);
        expect(isNumericBaseTimeBlock({ ...block, time: 'OD', useFullTyping: true })).toBe(false);
    });

    test('repairs stale tag columns when an edited block changes to a view table', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'tag',
                name: 'NAME',
                time: 'TIME',
                value: 'VALUE',
                jsonKey: '',
                useCustom: false,
                filter: [{ id: 'filter-1', column: 'NAME', operator: 'in', value: 'wave.sin', useFilter: true }],
                values: [{ id: 'value-1', value: 'VALUE', jsonKey: '', aggregator: 'avg', alias: '' }],
            },
            [
                ['EVENT_TIME', 6, 0, 0, 0],
                ['SPEED', 20, 0, 1, 0],
                ['STATUS', 5, 0, 2, 0],
            ],
            'view'
        );

        expect(repaired.type).toBe('view');
        expect(repaired.useCustom).toBe(true);
        expect(repaired.name).toBe('STATUS');
        expect(repaired.time).toBe('EVENT_TIME');
        expect(repaired.value).toBe('SPEED');
        expect(repaired.values[0].value).toBe('SPEED');
        expect(repaired.filter[0]).toMatchObject({ column: 'STATUS', value: '', useFilter: false, useTyping: false, typingValue: '' });
    });

    test('adds a default value when an edited block changes to a view table with empty values', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'tag',
                name: 'NAME',
                time: 'TIME',
                value: 'VALUE',
                jsonKey: '',
                useCustom: false,
                filter: [{ id: 'filter-1', column: 'NAME', operator: 'in', value: 'wave.sin', useFilter: true }],
                values: [],
                aggregator: 'max',
            },
            [
                ['EVENT_TIME', 6, 0, 0, 0],
                ['SPEED', 20, 0, 1, 0],
                ['STATUS', 5, 0, 2, 0],
            ],
            'view'
        );

        expect(repaired.useCustom).toBe(true);
        expect(repaired.values).toHaveLength(1);
        expect(repaired.values[0]).toMatchObject({ value: 'SPEED', jsonKey: '', aggregator: 'max' });
    });

    test('clears stale JSON key when the repaired value column is numeric', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'view',
                name: 'STATUS',
                time: 'EVENT_TIME',
                value: 'SPEED',
                jsonKey: 'metrics.temperature',
                useCustom: true,
                filter: [],
                values: [{ id: 'value-1', value: 'SPEED', jsonKey: 'metrics.temperature', aggregator: 'avg', alias: '' }],
            },
            [
                ['EVENT_TIME', 6, 0, 0, 0],
                ['SPEED', 20, 0, 1, 0],
                ['STATUS', 5, 0, 2, 0],
            ],
            'view'
        );

        expect(repaired.jsonKey).toBe('');
        expect(repaired.values[0].jsonKey).toBe('');
    });

    test('keeps numeric basetime min max in the original unit', () => {
        const rows = convertDashboardMinMaxRows([[0, 20.7]], {
            time: 'ODOMETER_M',
            tableInfo: [
                ['ODOMETER_M', 20, 0, 0, BASETIME_FLAG],
                ['VALUE', 20, 0, 1, 0],
            ],
        });

        expect(rows).toEqual({ min: 0, max: 20.7 });
    });

    test('converts datetime min max from nanoseconds to milliseconds', () => {
        const rows = convertDashboardMinMaxRows([[1745910581000000000, 1745914181000000000]], {
            time: 'TIME',
            tableInfo: [
                ['TIME', 6, 0, 0, 0],
                ['VALUE', 20, 0, 1, 0],
            ],
        });

        expect(rows).toEqual({ min: 1745910581000, max: 1745914181000 });
    });

    test('persists timeType/timeBaseTime for a distance (non-datetime) base column', () => {
        const repaired = repairDashboardBlockForTableColumns(
            { type: 'tag', name: 'NAME', time: 'ODOMETER_M', value: 'VALUE', jsonKey: '', useCustom: false, filter: [], values: [] },
            [
                ['NAME', 5, 0, 0, 0],
                ['ODOMETER_M', 20, 0, 1, BASETIME_FLAG],
                ['VALUE', 20, 0, 2, 0],
            ],
            'tag'
        );

        expect(repaired.time).toBe('ODOMETER_M');
        expect(repaired.timeType).toBe(20);
        expect(repaired.timeBaseTime).toBe(true);
    });

    test('persists timeType/timeBaseTime for a datetime base column', () => {
        const repaired = repairDashboardBlockForTableColumns(
            { type: 'tag', name: 'NAME', time: 'TIME', value: 'VALUE', jsonKey: '', useCustom: false, filter: [], values: [] },
            [
                ['NAME', 5, 0, 0, 0],
                ['TIME', 6, 0, 1, BASETIME_FLAG],
                ['VALUE', 20, 0, 2, 0],
            ],
            'tag'
        );

        expect(repaired.time).toBe('TIME');
        expect(repaired.timeType).toBe(6);
        expect(repaired.timeBaseTime).toBe(true);
    });

    test('resolves a numeric (distance) base from stored timeType/timeBaseTime without tableInfo', () => {
        const rows = convertDashboardMinMaxRows([[0, 20.7]], {
            time: 'ODOMETER_M',
            timeType: 20,
            timeBaseTime: true,
        });

        expect(rows).toEqual({ min: 0, max: 20.7 });
    });

    // A BASE DISTANCE column may be DOUBLE, LONG or ULONG — those three and no others. Their type
    // codes, read off M$SYS_COLUMNS on a live server, are 20, 12 and 112. All three have to read as
    // distance: the kind is what routes the block to MIN_DISTANCE / MAX_DISTANCE and what stops the
    // extent being divided by a million on its way to the axis.
    test.each([
        ['DOUBLE', 20, 999990],
        ['LONG', 12, 12345],
        // Past 2^53, written as the double JS actually holds: the server answers 9007199254740995
        // and both the stat view and the column scan arrive as this same rounded value, which is
        // the property the fallback between them depends on.
        ['ULONG', 112, 9007199254740996],
    ])('reads a %s base distance column as a distance', (_label, timeType, max) => {
        expect(convertDashboardMinMaxRows([[0, max]], { time: 'ODO', timeType, timeBaseTime: true })).toEqual({ min: 0, max });
    });

    // The one type that is *not* a distance, for contrast: a DATETIME base is nanoseconds, and the
    // same rows come back divided into milliseconds.
    test('a DATETIME base is still read as time', () => {
        expect(convertDashboardMinMaxRows([[1745910581000000000, 1745914181000000000]], { time: 'TIME', timeType: 6, timeBaseTime: true })).toEqual({
            min: 1745910581000,
            max: 1745914181000,
        });
    });

    test('converts a datetime base from stored timeType without tableInfo', () => {
        const rows = convertDashboardMinMaxRows([[1745910581000000000, 1745914181000000000]], {
            time: 'TIME',
            timeType: 6,
            timeBaseTime: true,
        });

        expect(rows).toEqual({ min: 1745910581000, max: 1745914181000 });
    });
});

describe('v8.7 transaction blocks', () => {
    const TRANSACTION_COLUMNS = [
        ['TS', 6, 8, 0, 0],
        ['DEVICE', 5, 30, 1, 0],
        ['VAL', 20, 8, 2, 0],
    ];

    // A transaction table has no NAME column and no `_<TABLE>_META`, so the collapsed layout has
    // nothing to offer it — the block has to open expanded whatever the saved value said.
    test('a transaction block is forced expanded even when the saved block was collapsed', () => {
        const repaired = repairDashboardBlockForTableColumns(
            { type: 'tag', name: 'NAME', time: 'TIME', value: 'VALUE', useCustom: false, filter: [], values: [] },
            TRANSACTION_COLUMNS,
            'transaction'
        );

        expect(repaired.type).toBe('transaction');
        expect(repaired.useCustom).toBe(true);
        expect(repaired.time).toBe('TS');
        expect(repaired.value).toBe('VAL');
    });

    // The tag filter names a NAME column the new table does not have, so it goes rather than
    // riding along into a query that would fail.
    test("switching a tag block to a transaction table drops the tag filter", () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'tag',
                name: 'NAME',
                time: 'TIME',
                value: 'VALUE',
                useCustom: false,
                filter: [{ id: 'f1', column: 'NAME', operator: 'in', value: 'wave.sin', useFilter: true, useTyping: true, typingValue: "NAME = 'wave.sin'" }],
                values: [],
            },
            TRANSACTION_COLUMNS,
            'transaction'
        );

        expect(repaired.filter[0]).toMatchObject({ value: '', useFilter: false, useTyping: false, typingValue: '' });
    });

    // Re-opening a block on the table it already had must not wipe the filter the user set.
    test('re-repairing a transaction block against its own table keeps the filter', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'transaction',
                name: 'DEVICE',
                time: 'TS',
                value: 'VAL',
                useCustom: true,
                filter: [{ id: 'f1', column: 'DEVICE', operator: '=', value: 'dev-a', useFilter: true }],
                values: [{ id: 'v1', value: 'VAL', jsonKey: '', aggregator: 'avg', alias: '' }],
            },
            TRANSACTION_COLUMNS,
            'transaction'
        );

        expect(repaired.filter[0]).toMatchObject({ column: 'DEVICE', value: 'dev-a', useFilter: true });
    });

    // Every Default*TableOption used to seed `operator: ''`, and only the tag fold path ever wrote a
    // real one - so a board saved from an expand-only table carries the blank into the select.
    test('a blank filter operator is healed to the default', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'transaction',
                name: 'DEVICE',
                time: 'TS',
                value: 'VAL',
                useCustom: true,
                filter: [{ id: 'f1', column: 'DEVICE', operator: '', value: '', useFilter: false }],
                values: [],
            },
            TRANSACTION_COLUMNS,
            'transaction'
        );

        expect(repaired.filter[0].operator).toBe('=');
        // Healing the operator must not switch the filter on - that is the user's edit to make.
        expect(repaired.filter[0].useFilter).toBe(false);
    });

    test('an operator the user picked is left alone', () => {
        const repaired = repairDashboardBlockForTableColumns(
            {
                type: 'transaction',
                name: 'DEVICE',
                time: 'TS',
                value: 'VAL',
                useCustom: true,
                filter: [
                    { id: 'f1', column: 'DEVICE', operator: 'like', value: 'dev-%', useFilter: true },
                    { id: 'f2', column: 'VAL', operator: '>=', value: '3', useFilter: true },
                ],
                values: [],
            },
            TRANSACTION_COLUMNS,
            'transaction'
        );

        expect(repaired.filter.map((aFilter: any) => aFilter.operator)).toEqual(['like', '>=']);
    });

    // The same rule for view, which is the other expand-only type.
    test('a view block is forced expanded too', () => {
        const repaired = repairDashboardBlockForTableColumns(
            { type: 'view', name: '', time: '', value: '', useCustom: false, filter: [], values: [] },
            [
                ['DEVICE', 5, 30, 0, 0],
                ['TS', 6, 8, 1, 0],
                ['SPEED', 20, 8, 2, 0],
            ],
            'view'
        );

        expect(repaired.useCustom).toBe(true);
    });
});

test('an empty or partial extent cannot turn into a real zero on either axis', () => {
    for (const timeType of [6, 20]) {
        const block = { timeType, timeBaseTime: true };
        for (const rows of [[], [[null, null]], [[0, null]], [[null, 1]]]) {
            expect(convertDashboardMinMaxRows(rows, block)).toBeUndefined();
        }
        expect(convertDashboardMinMaxRows([[0, 0]], block)).toEqual({ min: 0, max: 0 });
    }
});
