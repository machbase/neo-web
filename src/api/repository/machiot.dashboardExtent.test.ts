import request from '@/api/core';
import { fetchMountTimeMinMax, fetchTimeMinMax } from './machiot';
import { fetchTimeMinMax as publicTime, fetchMountTimeMinMax as publicMountTime } from '@/public-dashboard/api/repository/machiot';
import { executeQuery } from '@/public-dashboard/api/repository/publicQuery';
import { createBlockBaseMinMaxFetcher, createBoardTimeMinMaxFetcher } from '@/utils/dashboardBaseMinMax';
import { boardTimeSourceKey, createBlockTimeMinMaxFetcher } from '@/utils/dashboardTimeMinMax';
import { parseDashboardSeries } from '@/utils/DashboardQueryParser';
import { buildFullTypingQuery } from '@/utils/fullTypingDateBin';
import { resetCurrentDatabase, setDatabases } from '@/utils/currentDatabaseState';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/public-dashboard/api/repository/publicQuery', () => ({ executeQuery: jest.fn() }));

const tag = {
    type: 'tag', table: 'T', userName: 'APP', time: 'TIME', timeType: 6, name: 'NAME', tag: 'A', alias: '', value: 'VALUE', aggregator: 'avg',
    filter: [], tableInfo: [['NAME', 5], ['TIME', 6], ['VALUE', 20]], customFullTyping: { use: false, text: '', dirty: false },
};
const panel = (block: object, id = 'first') => ({ id, type: 'Line', blockList: [block] });
const generated = (block: object) => ({ ...block, customFullTyping: { use: true, text: buildFullTypingQuery(block), dirty: false } });
const expanded = {
    ...tag, tag: '', useCustom: true, values: [{ value: 'VALUE', aggregator: 'avg', alias: 'first' }],
    filter: [{ useFilter: true, useTyping: true, typingValue: "NAME='A'" }],
};

describe.each([
    { surface: 'editor', ordinary: fetchTimeMinMax, mounted: fetchMountTimeMinMax },
    { surface: 'public', ordinary: publicTime, mounted: publicMountTime },
])('$surface dashboard extent', ({ ordinary, mounted }) => {
    const read = createBlockTimeMinMaxFetcher({
        ensureCurrentDatabase: async () => setDatabases([
            { id: '1', name: 'FACTORY', kind: 'ACTIVE', accessMode: 'READ_WRITE', isDefault: false },
            { id: '2', name: 'MNT', kind: 'MOUNTED', accessMode: 'READ_ONLY', isDefault: false },
        ]),
        fetchTimeMinMax: ordinary, fetchMountTimeMinMax: mounted,
    });
    const bounds = createBlockBaseMinMaxFetcher(read);
    const board = createBoardTimeMinMaxFetcher(read);
    const queries: string[] = [];
    function respond(rows?: unknown[][]) {
        const reply = (sql: string) => {
            queries.push(sql);
            // SYS.T A ends at 10. The other owner and the unfiltered mount
            // (including B) both extend to 14.
            const hour = sql.includes('from APP.V$T_STAT') || sql.endsWith('from MNT.SYS.T') ? 14 : 10;
            return Promise.resolve({ success: true, data: { rows: rows ?? [[0, hour * 3600e9]] } });
        };
        (request as unknown as jest.Mock).mockImplementation(({ url }) => reply(decodeURIComponent(url.split('?q=')[1])));
        (executeQuery as jest.Mock).mockImplementation(reply);
    }
    beforeEach(() => {
        queries.length = 0;
        respond();
    });
    afterEach(resetCurrentDatabase);

    const gauge = {
        ...expanded, table: 'FACTORY.APP.V$SENSOR_STAT', time: '', value: '',
        filter: [{ useFilter: true, column: 'NAME', operator: '=', value: '', useTyping: true, typingValue: "NAME = 'A'" }],
    };
    const gaugePanel = (block: object) => ({ ...panel(block), type: 'Gauge' });
    const next = panel({ ...tag, tag: 'B' }, 'second');

    test.each(['MIN_DISTANCE', 'MAX_DISTANCE', 'RECENT_ROW_DISTANCE'])('a stat view with %s cannot supply board time', async column => {
        const first = gaugePanel({ ...gauge, tableInfo: [['NAME', 5], ['ROW_COUNT', 12], [column, 20]] });
        const before = structuredClone(first);
        await expect(board([first, next])).resolves.toEqual({ min: 0, max: 10 * 3600e3 });
        expect(queries).toEqual(["select min(MIN_TIME) as mn, max(MAX_TIME) as mx from SYS.V$T_STAT where name in ('B')"]);
        expect(boardTimeSourceKey([first, next])).toBe(boardTimeSourceKey([next]));
        expect(first).toEqual(before);
    });

    test('a time stat view aggregates the selected tag in that view, keeping its database and owner', async () => {
        const first = gaugePanel({ ...gauge, time: 'MIN_TIME', tableInfo: [['NAME', 5], ['MIN_TIME', 6], ['MAX_TIME', 6]] });
        await expect(board([first, next])).resolves.toEqual({ min: 0, max: 10 * 3600e3 });
        expect(queries).toEqual(["select min(MIN_TIME) as mn, max(MAX_TIME) as mx from FACTORY.APP.V$SENSOR_STAT where name in ('A')"]);
    });

    test('a distance retry on an older stat view skips to the next clock but direct reads return the distance', async () => {
        const first = gaugePanel({ ...gauge, tableInfo: [] });
        const reply = async (sql: string) => {
            queries.push(sql);
            if (sql.includes('SYS.V$T_STAT')) return { success: true, data: { rows: [[0, 14 * 3600e9]] } };
            if (sql.includes('MIN_TIME')) return { status: 500, data: { success: false, reason: 'MACHCLI-ERR-2056, Column name (MIN_TIME) not found.' } };
            return { success: true, data: { rows: [[0, 999990]] } };
        };
        (request as unknown as jest.Mock).mockImplementation(({ url }) => reply(decodeURIComponent(url.split('?q=')[1])));
        (executeQuery as jest.Mock).mockImplementation(reply);
        await expect(ordinary(first.blockList[0])).resolves.toEqual([[0, 999990]]);
        await expect(board([first, next])).resolves.toEqual({ min: 0, max: 14 * 3600e3 });
        expect(queries.at(-1)).toContain("from SYS.V$T_STAT where name in ('B')");
        const edited = panel({ ...tag, tag: 'C' }, 'second');
        expect(boardTimeSourceKey([first, next])).not.toBe(boardTimeSourceKey([first, edited]));
    });

    test('only a successful empty aggregate can release a new selection, even on a mount', async () => {
        for (const table of ['SYS.T', 'MNT.APP.T']) {
            const panels = [panel({ ...tag, table }), next];
            for (const rows of [[], [[null, null]]]) {
                respond(rows);
                await expect(board(panels, 'reportEmpty')).resolves.toBe('empty');
                await expect(board(panels)).resolves.toBeUndefined();
            }
            for (const rows of [[[0, null]], [[null, 1]], [[]]]) {
                respond(rows);
                await expect(board(panels, 'reportEmpty')).resolves.toBeUndefined();
            }
            const failure = { status: 500, data: { success: false, reason: 'Failed', rows: [] } };
            (request as unknown as jest.Mock).mockResolvedValue(failure);
            (executeQuery as jest.Mock).mockResolvedValue(failure);
            await expect(board(panels, 'reportEmpty')).resolves.toBeUndefined();
        }
    });

    test.each([true, false])('the extent comes from the table in the chart SQL (generated %s)', async full => {
        const block = full ? generated(tag) : tag;
        const panels = [panel(block), panel({ ...tag, table: 'SYS.T', userName: 'SYS' }, 'second')];
        const before = structuredClone(panels);
        const time = { start: 0, end: 10 * 3600e3, interval: { IntervalType: 'sec', IntervalValue: 1 } };
        const { slots } = parseDashboardSeries('line', 'TIME_VALUE', [block], [], [], [{ useBlockList: [0] }], time);
        expect(slots[0].query.sql).toMatch(/from SYS\.T where/i);
        await expect(board(panels)).resolves.toEqual({ min: 0, max: 10 * 3600e3 });
        expect(queries).toEqual(["select min(MIN_TIME) as mn, max(MAX_TIME) as mx from SYS.V$T_STAT where name in ('A')"]);
        expect(boardTimeSourceKey(panels)).toBe(boardTimeSourceKey([panel({ ...tag, table: 'SYS.T', userName: 'SYS' })]));
        expect(panels).toEqual(before);
    });

    test('an explicit owner survives in generated SQL and in a scan of a non-default time column', async () => {
        const block = generated({ ...tag, table: 'APP.T', userName: 'SYS', time: 'T-S' });
        await board([panel(block)]);
        expect(queries).toEqual([`select min("T-S"), max("T-S") from APP.T where NAME in ('A')`]);
    });

    test.each(['SYS.T', 'MNT.APP.T'])('only a measured range on %s can supply the board clock', async table => {
        const block = { ...tag, table };
        const now = 18 * 3600e3;
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
        try {
            const hour = [[17 * 3600e9, 18 * 3600e9]];
            respond([[null, null]]);
            await expect(board([panel(block)])).resolves.toBeUndefined();
            await expect((table === 'SYS.T' ? ordinary : mounted)(block)).resolves.toEqual(hour);
            respond(hour);
            await expect(board([panel(block)])).resolves.toEqual({ min: 17 * 3600e3, max: now });
        } finally {
            clock.mockRestore();
        }
    });

    test.each([20, 12, 112])('an empty expanded distance (%i) has no first or last value', async timeType => {
        const block = { ...expanded, time: 'DIST', timeBaseTime: true, timeType };
        const before = structuredClone(block);
        for (const rows of [[], [[null, null]], [[null, 4]], [[0, null]]]) {
            respond(rows);
            await expect(bounds(block)).resolves.toBeUndefined();
        }
        respond([[0, 42]]);
        await expect(bounds(block)).resolves.toEqual({ min: 0, max: 42 });
        expect(queries).toEqual(Array(5).fill("select min(MIN_DISTANCE) as mn, max(MAX_DISTANCE) as mx from SYS.V$T_STAT where name in ('A')"));
        expect(block).toEqual(before);
    });

    test.each([
        { block: generated({ ...tag, table: 'MNT.SYS.T' }), where: "NAME in ('A')" },
        { block: generated({ ...expanded, table: 'MNT.SYS.T' }), where: "NAME in ('A')" },
        { block: { ...tag, table: 'MNT.SYS.T', name: 'ID-X', tag: "a'b" }, where: `"ID-X" in ('a''b')` },
        { block: { ...expanded, table: 'MNT.SYS.T', tag: 'old', filter: ['A', "x,y'z", 'off'].map(value =>
            ({ column: 'NAME', operator: 'in', useFilter: value !== 'off', value })) }, where: "NAME in ('A','x,y''z')" },
    ])('a mounted tag scan uses only the chart names ($where)', async ({ block, where }) => {
        const before = structuredClone(block);
        await expect(board([panel(block)])).resolves.toEqual({ min: 0, max: 10 * 3600e3 });
        expect(queries).toEqual(['select min(TIME), max(TIME) from MNT.SYS.T where ' + where]);
        expect(block).toEqual(before);
    });

    test.each(['log', 'view', 'transaction'])('a mounted %s scans its own time without a tag', async type => {
        await board([panel({ ...expanded, type, table: 'MNT.APP.T', time: 'EVENT_TS' })]);
        expect(queries).toEqual(['select min(EVENT_TS), max(EVENT_TS) from MNT.APP.T']);
    });

    test('unknown names and variable sources cannot become a scan of every mounted row', async () => {
        const block = { ...expanded, table: 'MNT.SYS.T' };
        for (const other of [
            { ...block, customTable: true }, { ...block, table: '{{database}}.SYS.T' }, { ...block, time: '{{axis}}' },
            { ...block, filter: [{ useTyping: true, typingValue: "NAME='A' OR NAME='B'" }] },
            { ...block, filter: [{ useTyping: true, typingValue: "NAME='{{tag}}'" }] },
            { ...block, customFullTyping: { use: true, text: 'SELECT TIME, VALUE FROM MNT.APP.T', dirty: false } },
        ]) {
            await expect(bounds(other)).resolves.toBeUndefined();
        }
        expect(queries).toEqual([]);
    });
});
