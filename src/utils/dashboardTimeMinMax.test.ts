import { filterValueSql } from './dashboardFilterOperators';
import { readDashboardExtent } from './dashboardExtentQuery';
import { createBlockBaseMinMaxFetcher } from './dashboardBaseMinMax';
import { resolvePanelStructure } from './dashboardExport';
import {
    blockTimeSource,
    boardTimeSourceChanged,
    boardTimeSourceKey,
    createBlockTimeMinMaxFetcher,
    createLogTimeMinMaxQuery,
    createTableScanTimeMinMaxQuery,
    filterTerms,
    pickBlockNameFilterValue,
    getPanelTimeMinMaxTarget,
    getPanelTimeMinMaxSource,
    hasResolvedTimeRange,
    isTableScanTimeMinMaxTarget,
    pickBoardTimeMinMaxPanel,
    pickBoardTimeSource,
    shouldFetchBlockTimeMinMax,
} from './dashboardTimeMinMax';
import { enterFullTyping, updateFullTypingText, usesGeneratedQuery } from './fullTypingDateBin';

const timePanel = (id: string) => ({ id, type: 'Line', blockList: [{ timeBaseTime: true, timeType: 6 }] });
const distancePanel = (id: string) => ({ id, type: 'Line', blockList: [{ timeBaseTime: true, timeType: 20 }] });
const tqlPanel = (id: string) => ({ id, type: 'Tql chart', blockList: [] });
const emptyPanel = (id: string) => ({ id, type: 'Line', blockList: [] });

describe('pickBoardTimeMinMaxPanel', () => {
    const source = { type: 'tag', table: 'SYS.T', time: 'TIME', timeType: 6, tag: 'A' };
    const next = { id: 'next', type: 'Line', blockList: [{ ...source, tag: 'B' }] };

    const withFilter = (row: object) => ({ id: 'a', type: 'Line', blockList: [{
        ...source, tag: '', name: 'NAME', useCustom: true, tableInfo: [['NAME', 5], ['READING', 20], ['NOTE', 5], ['TIME', 6]],
        filter: [{ useTyping: true, typingValue: "NAME = 'A'" }, row],
    }] });
    test.each([
        { useTyping: true, typingValue: 'READING >' },
        { useFilter: true, column: 'READING', operator: '=', value: '' },
        { useFilter: true, column: 'READING', operator: 'in', value: '' },
    ])('the clock skips A for B when a numeric condition is incomplete (%#)', row => {
        const first = withFilter(row);
        expect(pickBoardTimeMinMaxPanel([first, next])).toBe(next);
        expect(blockTimeSource(first.blockList[0])).toBeUndefined();
    });
    test.each([
        { useFilter: true, column: 'NOTE', operator: '=', value: '' },
        ...['', '   ', "NOTE = ''", 'VALUE IS NULL', 'VALUE IS NOT NULL', 'VALUE BETWEEN 1 AND 10', 'VALUE = -5',
            'VALUE = +5', 'NOT VALUE = 1', 'NOT (VALUE = 1)', "VALUE NOT LIKE '%a%'", 'VALUE NOT IN (1, 2)',
            "TO_NUMBER_SAFE(PAYLOAD->'$[temp]') > 0", "PAYLOAD->>'$[name]' = 'A'", 'CAST(READING AS DOUBLE) > 1',
            "CAST(TO_NUMBER_SAFE(PAYLOAD->'$[temp]') AS DOUBLE) > 0", '((READING) + 1) > 5',
            '(READING > 0 AND (READING BETWEEN 1 AND 2 AND VALUE IS NOT NULL))',
            'VALUE IN (1, 2)', 'ABS(VALUE) > 1', 'IS_VALID(READING)', 'VALUE = CURRENT_DATABASE()', 'VALUE = NOW()',
            "VALUE = RTRIM('abc')", 'VALUE = (1 + 2)', 'VALUE != -5', 'READING IN (-1, +2)', "READING IN (ABS(-1), 'a')",
            "VALUE IN ('idle', 'NAME')", '(READING BETWEEN 1 AND 2)', 'READING BETWEEN -10 AND -1', 'NOT (READING BETWEEN 1 AND 2)',
            'READING BETWEEN ABS(-1) AND (2 + 3)', 'READING IN (CURRENT_DATABASE(), (1 + 2))'].map(typingValue => ({ useTyping: true, typingValue })),
    ])('the clock keeps A for blank rows, string literals and valid predicates (%#)', row => {
        const first = withFilter(row);
        expect(pickBoardTimeMinMaxPanel([first, next])).toBe(first);
        expect(blockTimeSource(first.blockList[0])?.names).toBe('A');
    });

    test.each([
        { type: 'Unsupported', blockList: [source] },
        { type: 'Line', blockList: [source, null] },
        { type: 'Line', blockList: [{ ...source, table: '   ' }] },
        { type: 'Line', blockList: [{ ...source, table: 7 }] },
        { type: 'Line', blockList: [{ ...source, time: {} }] },
        { type: 'Line', blockList: [{ ...source, tableInfo: {} }] },
        { type: 'Line', blockList: [{ ...source, useCustom: true, filter: [] }] },
        { type: 'Line', blockList: [{ type: 'view', table: 'V', time: '' }] },
    ])('an unreadable panel or unusable block cannot mask the next source (%#)', panel => {
        const before = structuredClone(panel);
        expect(pickBoardTimeMinMaxPanel([panel, next])).toBe(next);
        expect(pickBoardTimeMinMaxPanel([panel])).toBeUndefined();
        expect(boardTimeSourceKey([panel, next])).toBe(boardTimeSourceKey([next]));
        expect(getPanelTimeMinMaxTarget(panel, [panel, next])).toBe(next);
        expect(panel).toEqual(before);
    });

    test('an explicit NAME predicate does not supply a missing table', () => {
        const block = { type: 'tag', useCustom: true, filter: [{ useTyping: true, typingValue: "NAME='A'" }] };
        const name = pickBlockNameFilterValue(block);
        expect(name).toBe('A');
        expect(shouldFetchBlockTimeMinMax(block, name)).toBe(false);
        expect(pickBoardTimeMinMaxPanel([{ type: 'Line', blockList: [block] }, next])).toBe(next);
    });

    test('an incomplete selection can never mask a saved source or reach either database transport', async () => {
        const pending = { type: 'Line', blockList: [{ type: 'tag', time: 'TIME', tag: 'draft' }] };
        const legacy = { type: 'Line', blockList: [{ tag: 'legacy' }] };
        const deps = { ensureCurrentDatabase: jest.fn(), fetchTimeMinMax: jest.fn(), fetchMountTimeMinMax: jest.fn() };
        const read = createBlockTimeMinMaxFetcher(deps);
        for (const panel of [pending, legacy, timePanel('axis')]) {
            expect(pickBoardTimeMinMaxPanel([panel])).toBe(panel);
            expect(pickBoardTimeMinMaxPanel([panel, next])).toBe(next);
            await expect(read(panel.blockList[0])).resolves.toBeUndefined();
        }
        expect(deps.ensureCurrentDatabase).not.toHaveBeenCalled();
        expect(deps.fetchTimeMinMax).not.toHaveBeenCalled();
        expect(deps.fetchMountTimeMinMax).not.toHaveBeenCalled();
    });

    test('a saved chart that fails axis repair cannot seed time even with a valid first block', () => {
        const panel = { type: 'Line', xAxisOptions: [null], blockList: [source] };
        expect(pickBoardTimeMinMaxPanel([panel, next])).toBe(next);
        expect(panel.xAxisOptions).toEqual([null]);
    });

    test.each([
        { tag: '{{tag}}' },
        { tag: 'pump.{{station}}.rpm' },
        { tag: 'A', useCustom: true, filter: [{ useFilter: true, column: 'NAME', operator: '=', value: '{{tag}}' }] },
        { tag: 'A', useCustom: true, filter: [{ useFilter: true, useTyping: true, typingValue: "NAME='{{tag}}'" }] },
        { tag: 'A', useCustom: true, filter: ['A', '{{tag}}'].map(value => ({ useFilter: true, column: 'NAME', operator: 'in', value })) },
    ])('a variable tag cannot displace a concrete time source ($tag, $filter)', selection => {
        const block = { ...source, name: 'NAME', value: 'VALUE', aggregator: 'avg', alias: '', tableInfo: [['NAME', 5], ['TIME', 6]],
            customFullTyping: { use: false, text: '', dirty: false }, ...selection };
        const next = { id: 'next', type: 'Line', blockList: [{ ...source, tag: 'B' }] };
        const typed = { ...block, customFullTyping: enterFullTyping(block) };
        const copy = structuredClone(typed);
        for (const item of [block, typed]) {
            const first = { id: 'first', type: 'Line', blockList: [item] };
            expect(pickBoardTimeMinMaxPanel([first, next])).toBe(next);
            expect(getPanelTimeMinMaxTarget(first, [first, next])).toBe(next);
            expect(shouldFetchBlockTimeMinMax(item, pickBlockNameFilterValue(item))).toBe(false);
            expect(boardTimeSourceKey([first, next])).toBe(boardTimeSourceKey([next]));
        }
        expect(typed).toEqual(copy);
    });

    test.each(["STATE = 'OR'", "STATE IN ('O''Reilly', 'name')", "STATE = 'x'' OR NAME = ''B'"])(
        'only tokens outside literal values can invalidate the selected tag in %s', async typingValue => {
            const first = (text: string) => ({ type: 'Line', blockList: [{ ...source, tag: '', name: 'NAME', useCustom: true, filter: [
                { column: 'NAME', operator: '=', value: 'A', useFilter: true },
                { column: 'STATE', useFilter: true, useTyping: true, typingValue: text },
            ] }] });
            const panel = first(typingValue);
            const before = structuredClone(panel);
            expect(pickBoardTimeMinMaxPanel([panel, next])).toBe(panel);
            const query = jest.fn(async () => ({ data: { rows: [[0, 10 * 3600e9]] } }));
            await readDashboardExtent(panel.blockList[0], false, query);
            expect(query).toHaveBeenCalledWith("select min(MIN_TIME) as mn, max(MAX_TIME) as mx from SYS.V$T_STAT where name in ('A')");
            for (const suffix of [" oR STATE = 'OK'", " AND NAME LIKE 'B%'", " AND STATE = 'unfinished"]) {
                expect(pickBoardTimeMinMaxPanel([first(typingValue + suffix), next])).toBe(next);
            }
            expect(panel).toEqual(before);
        }
    );

    test('a variable outside the time source does not hide a literal tag', () => {
        const block = { ...source, name: 'NAME', value: 'VALUE', aggregator: 'avg', alias: '{{label}}', tag: 'A, B',
            customFullTyping: { use: false, text: '', dirty: false } };
        const panel = { type: 'Line', blockList: [{ ...block, customFullTyping: enterFullTyping(block) }] };
        expect(pickBoardTimeMinMaxPanel([panel])).toBe(panel);
    });

    test('a stale clean flag cannot keep a previous tag as the board or preview source', () => {
        const block = { ...source, name: 'NAME', value: 'VALUE', aggregator: 'avg', alias: '',
            customFullTyping: { use: false, text: '', dirty: false } };
        const generated = enterFullTyping(block);
        const saved = { type: 'Line', id: 'saved', blockList: [{ ...block, customFullTyping: generated }] };
        const edited = { ...generated, text: generated.text.replace("'A'", "'B'") };
        const draft = { ...saved, id: 'preview', blockList: [{ ...block, customFullTyping: edited }] };
        expect(edited.dirty).toBe(false);
        expect(pickBoardTimeMinMaxPanel([saved, next])).toBe(saved);
        expect(pickBoardTimeMinMaxPanel([draft, next])).toBe(next);
        expect(getPanelTimeMinMaxTarget(draft, [saved, next], saved.id)).toBe(next);
        const custom = { ...draft, useCustomTime: true };
        expect(getPanelTimeMinMaxTarget(custom, [saved, next], saved.id)).toBe(custom);
        const panels = [{ ...draft, id: saved.id }, next];
        expect(boardTimeSourceChanged([saved, next], panels, { end: 'last' })).toBe(true);
        expect(boardTimeSourceChanged([saved, next], panels, { start: 0, end: 1000 })).toBe(false);
    });

    test('distance-first mixed board picks the TIME panel (the bug fix)', () => {
        const panels = [distancePanel('d'), timePanel('t')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[1]);
    });

    test('time-first mixed board picks the first time panel', () => {
        const panels = [timePanel('t'), distancePanel('d')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[0]);
    });

    test('unchanged generated SQL keeps its time source, edited SQL and distance columns do not', () => {
        const block = {
            table: 'EXAMPLE', type: 'tag', name: 'NAME', tag: 'wave.sin', value: 'VALUE', time: 'TIME', aggregator: 'avg', alias: "'SERIES(0)'",
            tableInfo: [['TIME', 6, 0, 1, 16777216]], customFullTyping: { use: false, text: '', dirty: false },
        };
        const typed = { ...block, customFullTyping: enterFullTyping(block) };
        const chart = { type: 'Line', blockList: [typed] };
        const next = timePanel('next');
        expect(pickBoardTimeMinMaxPanel([chart])).toBe(chart);
        expect(pickBoardTimeMinMaxPanel([chart, next])).toBe(chart);
        const saved = { ...chart, blockList: [{ ...typed, tableInfo: undefined, timeType: 6 }] };
        expect(pickBoardTimeMinMaxPanel([saved, next])).toBe(saved);
        const spaced = { ...typed, customFullTyping: updateFullTypingText(typed, `  ${typed.customFullTyping.text}\n`) };
        const formatted = { ...chart, blockList: [spaced] };
        expect(pickBoardTimeMinMaxPanel([formatted, next])).toBe(formatted);
        expect(spaced.customFullTyping.dirty).toBe(true);
        const edited = { ...typed, customFullTyping: updateFullTypingText(typed, 'SELECT TIME, VALUE FROM OTHER') };
        const unfiltered = { ...block, tag: '' };
        const generated = { ...unfiltered, customFullTyping: enterFullTyping(unfiltered) };
        expect(pickBoardTimeMinMaxPanel([{ ...chart, blockList: [generated] }, next])).toBe(next);
        const distance = { ...block, time: 'D', tableInfo: [['D', 20, 0, 1, 16777216]] };
        for (const skip of [edited, { ...typed, tableInfo: [], timeType: 20 }, { ...distance, customFullTyping: enterFullTyping(distance) }]) {
            expect(pickBoardTimeMinMaxPanel([{ ...chart, blockList: [skip] }, next])).toBe(next);
        }
    });

    test('pure-time board picks the first panel', () => {
        const panels = [timePanel('t1'), timePanel('t2')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[0]);
    });

    test('distance coordinates cannot seed the board clock on a distance and extension board', () => {
        const panels = [distancePanel('d1'), { id: 'note', type: 'Extension' }, distancePanel('d2')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBeUndefined();
    });

    test('skips Tql and blockList-less panels', () => {
        const panels = [tqlPanel('q'), emptyPanel('e'), distancePanel('d'), timePanel('t')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[3]);
    });

    test('returns undefined for tql-only / empty boards', () => {
        expect(pickBoardTimeMinMaxPanel([tqlPanel('q')])).toBeUndefined();
        expect(pickBoardTimeMinMaxPanel([])).toBeUndefined();
        expect(pickBoardTimeMinMaxPanel(undefined as any)).toBeUndefined();
    });
});

describe('dashboard time min max helpers', () => {
    test('treats zero as a valid resolved time value', () => {
        expect(hasResolvedTimeRange(0, 20.7)).toBe(true);
    });

    test('rejects missing resolved time values', () => {
        expect(hasResolvedTimeRange(undefined, 20.7)).toBe(false);
        expect(hasResolvedTimeRange(0, Number.NaN)).toBe(false);
    });

    test('prefers the currently edited panel as min max target', () => {
        const currentPanel = {
            id: 'edited',
            blockList: [{ table: 'NEW_VIEW' }],
        };
        const fallbackPanels = [
            { id: 'old-first', blockList: [{ table: 'OLD_TAG' }] },
            { id: 'edited', blockList: [{ table: 'OLD_VIEW' }] },
        ];

        expect(getPanelTimeMinMaxTarget(currentPanel, fallbackPanels, 'edited')).toBe(currentPanel);
    });

    test('a typed query uses the remaining board source even when the draft has a temporary ID', () => {
        const saved = timePanel('first');
        const sibling = timePanel('second');
        const draft = { id: 'preview', type: 'Line', blockList: [{ tag: 'old', customFullTyping: { use: true, dirty: true } }] };
        expect(getPanelTimeMinMaxTarget(draft, [saved, distancePanel('d'), sibling], saved.id)).toBe(sibling);
        expect(getPanelTimeMinMaxTarget(draft, [saved], saved.id)).toBeUndefined();
        expect(getPanelTimeMinMaxTarget(draft, [draft, sibling])).toBe(sibling);
        const custom = { ...draft, useCustomTime: true };
        expect(getPanelTimeMinMaxTarget(custom, [draft, sibling])).toBe(custom);
    });

    test('falls back to the saved edited panel before the first dashboard panel', () => {
        const fallbackPanels = [
            { id: 'old-first', blockList: [{ table: 'OLD_TAG' }] },
            { id: 'edited', blockList: [{ table: 'SAVED_EDITED' }] },
        ];

        expect(getPanelTimeMinMaxTarget(undefined, fallbackPanels, 'edited')).toBe(fallbackPanels[1]);
    });
});

describe('table-scan time extent (view and transaction)', () => {
    const block = (over: Record<string, any> = {}) => ({ type: 'view', time: 'TS', table: 'FACTORY_A.SYS.DEMO_VIEW', userName: 'SYS', tag: '', useCustom: true, ...over });

    // Neither type has a V$<TABLE>_STAT to read an extent from, so both scan their own time column.
    test('both expand-only types are scan targets', () => {
        expect(isTableScanTimeMinMaxTarget(block())).toBe(true);
        expect(isTableScanTimeMinMaxTarget(block({ type: 'transaction', table: 'MACHBASEDB.SYS.ORDERS' }))).toBe(true);
    });

    test('tag and log are not — they keep their own paths', () => {
        expect(isTableScanTimeMinMaxTarget(block({ type: 'tag', time: 'TIME' }))).toBe(false);
        expect(isTableScanTimeMinMaxTarget(block({ type: 'log', time: '_ARRIVAL_TIME' }))).toBe(false);
    });

    test('LOG reads its own time column without a tag, unlike an expanded tag table', () => {
        const log = block({ type: 'log', table: 'SYS.EVENTS', time: '_ARRIVAL_TIME', tag: 'old', filter: [] });
        expect(shouldFetchBlockTimeMinMax(log)).toBe(true);
        expect(createLogTimeMinMaxQuery(log)).toBe('select min(_ARRIVAL_TIME) as min_time, max(_ARRIVAL_TIME) as max_time from SYS.EVENTS');
        expect(shouldFetchBlockTimeMinMax({ ...log, type: 'tag' })).toBe(false);
        expect(shouldFetchBlockTimeMinMax({ ...log, time: '' }, 'old')).toBe(false);
        const panels = (over = {}) => [{ id: 'log', type: 'Line', blockList: [{ ...log, ...over }] }];
        const range = { start: 'last-1h', end: 'last' };
        expect(boardTimeSourceChanged(panels(), panels({ filter: [{ column: 'NAME', operator: '=', value: 'new', useFilter: true }] }), range)).toBe(false);
        expect(boardTimeSourceChanged(panels(), panels({ time: 'TS' }), range)).toBe(true);
    });

    // A view over a distance-based tag table loses the BASETIME flag and so resolves no time
    // column at all. Answering false here is what keeps `select min(), max()` from being built;
    // the panel falls back to the board range instead. Distance support for views is a known gap.
    test('a block with no resolved time column is not a scan target', () => {
        expect(isTableScanTimeMinMaxTarget(block({ time: '' }))).toBe(false);
        expect(isTableScanTimeMinMaxTarget(block({ time: undefined }))).toBe(false);
        expect(createTableScanTimeMinMaxQuery(block({ time: '' }))).toBeUndefined();
    });

    test('a transaction block asks for its extent without needing a tag', () => {
        expect(shouldFetchBlockTimeMinMax(block({ type: 'transaction', tag: '' }))).toBe(true);
    });

    test('the query scans the block time column on the qualified table', () => {
        expect(createTableScanTimeMinMaxQuery(block({ type: 'transaction', time: 'TS', table: 'MACHBASEDB.SYS.ORDERS' }))).toBe(
            'select min(TS) as min_time, max(TS) as max_time from MACHBASEDB.SYS.ORDERS'
        );
    });

    test('an unqualified table name is prefixed with the block owner', () => {
        expect(createTableScanTimeMinMaxQuery(block({ type: 'transaction', table: 'ORDERS', userName: 'SYS' }))).toBe(
            'select min(TS) as min_time, max(TS) as max_time from SYS.ORDERS'
        );
    });


    // Use only the names the chart actually includes in its WHERE clause.
    describe('pickBlockNameFilterValue', () => {
        const nameFilter = (aOverrides: Record<string, any> = {}) => ({
            filter: [{ id: 'f1', column: 'NAME', operator: 'in', value: 'wave.sin', useFilter: true, ...aOverrides }],
        });

        test('takes the value of an active NAME filter', () => {
            expect(pickBlockNameFilterValue(nameFilter())).toBe('wave.sin');
            expect(pickBlockNameFilterValue(nameFilter({ operator: '=' }))).toBe('wave.sin');
        });

        test.each([
            ["NAME='B'", 'B'], ["name IN ('o''brien')", "o'brien"], ['NAME = "B"', 'B'],
            ["NAME in ('a', 'b')", undefined], ["NAME = 'B' or VALUE > 1", undefined], ["SITE='NY'", undefined],
        ])('a typed filter uses the active condition %s instead of the previous tag', (typingValue, expected) => {
            const block = { ...nameFilter({ useTyping: true, typingValue }), useCustom: true, tag: '' };
            expect(pickBlockNameFilterValue(block)).toBe(expected);
        });

        test('ignores a filter the panel is not applying', () => {
            expect(pickBlockNameFilterValue(nameFilter({ useFilter: false }))).toBeUndefined();
        });

        test('ignores operators the extent query cannot express, and empty blocks', () => {
            expect(pickBlockNameFilterValue(nameFilter({ operator: 'like' }))).toBeUndefined();
            expect(pickBlockNameFilterValue(nameFilter({ value: '' }))).toBeUndefined();
            expect(pickBlockNameFilterValue(nameFilter({ column: 'DEVICE' }))).toBeUndefined();
            expect(pickBlockNameFilterValue({})).toBeUndefined();
            expect(pickBlockNameFilterValue(undefined)).toBeUndefined();
        });
    });
});

test('extension panels with leftover query blocks cannot seed the board window', () => {
    const stray = { ...timePanel('extension'), type: 'Extension' };
    const chart = timePanel('chart');
    expect(pickBoardTimeMinMaxPanel([stray, chart])).toBe(chart);
    expect(getPanelTimeMinMaxTarget(stray, [stray, chart])).toBe(chart);
});

test('custom SQL panels cannot leak stale distance table/column fields into board time', () => {
    const customWithLeftoverDistance = {
        id: 'custom-sql',
        type: 'Line',
        blockList: [{ customTable: true, table: 'DIST_TABLE', time: 'ODOMETER_M', timeType: 'double' }],
    };
    const fullTypingWithLeftoverDistance = {
        id: 'full-typing-sql',
        type: 'Line',
        blockList: [{ customFullTyping: { use: true, query: 'SELECT TIME, VALUE FROM T' }, table: 'DIST_TABLE', time: 'ODOMETER_M', timeType: 'double' }],
    };
    const chart = timePanel('chart');
    expect(pickBoardTimeMinMaxPanel([customWithLeftoverDistance, fullTypingWithLeftoverDistance])).toBeUndefined();
    expect(pickBoardTimeMinMaxPanel([customWithLeftoverDistance, fullTypingWithLeftoverDistance, chart])).toBe(chart);
});

describe('custom distance table', () => {
    const block = {
        type: 'tag', customTable: true, table: 'SYS.TRIPS', name: 'NAME', time: 'DIST', tag: 'TRUCK1',
        tableInfo: [['NAME', 5], ['DIST', 20, 8, 3, 16777216], ['VALUE', 20]],
    };
    test('only the distance reader measures first and last for the selected tag', async () => {
        const original = structuredClone(block);
        const query = jest.fn().mockResolvedValue({ success: true, data: { rows: [[0, 42]] } });
        const read = createBlockBaseMinMaxFetcher(createBlockTimeMinMaxFetcher({
            ensureCurrentDatabase: jest.fn(),
            fetchTimeMinMax: (target, empty) => readDashboardExtent(target, false, query, undefined, empty),
            fetchMountTimeMinMax: jest.fn(),
        }));
        expect(shouldFetchBlockTimeMinMax(block)).toBe(false);
        expect(blockTimeSource(block)).toBeUndefined();
        expect(pickBoardTimeSource([{ type: 'Line', blockList: [block] }])).toBeUndefined();
        await expect(read(block)).resolves.toEqual({ min: 0, max: 42 });
        expect(query).toHaveBeenCalledTimes(1);
        expect(query).toHaveBeenCalledWith("select min(MIN_DISTANCE) as mn, max(MAX_DISTANCE) as mx from SYS.V$TRIPS_STAT where name in ('TRUCK1')");
        expect(block).toEqual(original);
    });

    test('a stale axis flag or an unresolved tag cannot start a mounted scan', async () => {
        const fetch = jest.fn();
        const read = createBlockBaseMinMaxFetcher(fetch);
        for (const override of [
            { tag: '' }, { tag: '{{tag}}' }, { useCustom: true, filter: [] },
            { tableInfo: undefined }, { tableInfo: [] }, { tableInfo: [['NAME', 5]] },
            { tableInfo: [['DIST', 6, 8, 3, 16777216]] }, { tableInfo: [['DIST', 20]] },
        ]) {
            await expect(read({ ...block, table: 'MNT.SYS.TRIPS', timeType: 20, timeBaseTime: true, ...override })).resolves.toBeUndefined();
        }
        expect(fetch).not.toHaveBeenCalled();
    });
});

test.each(['inactive typed filter', 'stale tag', 'active typed filter'])('generated SQL probes only a tag in its WHERE clause (%s)', mode => {
    const active = mode === 'active typed filter';
    const block = {
        table: 'T', type: 'tag', tag: mode === 'stale tag' ? 'old' : '', name: 'NAME', time: 'TIME', useCustom: true,
        tableInfo: [['NAME', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216]], customFullTyping: { use: false, text: '', dirty: false },
        values: [{ value: 'VALUE', aggregator: 'avg', alias: 'first' }],
        filter: mode === 'stale tag' ? [] : [{ column: 'NAME', useFilter: active, useTyping: true, typingValue: "NAME = 'A'" }],
    };
    const generated = { ...block, customFullTyping: enterFullTyping(block) };
    expect(generated.customFullTyping.text.includes("'A'")).toBe(active);
    const panel = { type: 'Line', blockList: [generated] };
    const other = timePanel('second');
    expect(pickBoardTimeMinMaxPanel([panel, other])).toBe(active ? panel : other);
});

test.each(['in', '='])('the generated %s predicate preserves a backslash in the tag until edited', operator => {
    const value = String.raw`room\temp`;
    const literal = filterValueSql(value, true);
    const typingValue = operator === 'in' ? `NAME in (${literal})` : `NAME = ${literal}`;
    const filter = { column: 'NAME', value, operator, useTyping: true, useFilter: true, typingValue };
    expect(pickBlockNameFilterValue({ filter: [filter] })).toBe(value);
    expect(pickBlockNameFilterValue({ filter: [{ ...filter, typingValue: "NAME = 'B'" }] })).toBe('B');
    expect(pickBlockNameFilterValue({ filter: [{ ...filter, typingValue: 'VALUE > 0' }] })).toBeUndefined();
});

test('a single literal cannot hide a conflicting or dynamic NAME predicate in the same chart', () => {
    const form = (value: string, operator = '=') => ({ column: 'NAME', useFilter: true, operator, value });
    const typed = (typingValue: string) => ({ useFilter: true, useTyping: true, typingValue });
    const first = { ...form('A') };
    const source = { type: 'tag', table: 'MNT.APP.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'old', useCustom: true };
    const next = { type: 'Line', blockList: [{ type: 'tag', table: 'SYS.T', time: 'TIME', tag: 'B' }] };
    for (const row of [form('{{tag}}', 'in'), form('B'), typed("NAME = 'A' OR NAME = 'B'"), typed("NAME='{{tag}}'")]) {
        for (const filter of [[first, row], [row, first]]) {
            const panel = { type: 'Line', blockList: [{ ...source, filter }] };
            expect(pickBoardTimeMinMaxPanel([panel, next])).toBe(next);
        }
    }
    expect(pickBlockNameFilterValue({ ...source, filter: [form('A', 'in'), form('B', 'in'), typed("NAME='B'")] })).toBe('B');
    expect(pickBlockNameFilterValue({ ...source, filter: [typed('VALUE > 1'), first] })).toBe('A');
});

test('full SQL keeps double quotes in a typed predicate while the ordinary parser replaces them', () => {
    const filter = [{ useFilter: true, useTyping: true, typingValue: 'NAME = "A"' }];
    expect(pickBlockNameFilterValue({ filter })).toBe('A');
    expect(pickBlockNameFilterValue({ filter, customFullTyping: { use: true } })).toBeUndefined();
});

describe('tag name column and data time', () => {
    const source = {
        type: 'tag', table: 'SYS.T', time: 'TIME', timeType: 6, name: 'DEVICE', tag: 'first',
        tableInfo: [['DEVICE', 5], ['TIME', 6], ['VALUE', 20], ['NAME', 5]],
        values: [{ value: 'VALUE', aggregator: 'avg', alias: 'v' }],
        customFullTyping: { use: false, text: '', dirty: false },
    };
    const panel = (block: object, id = 'a') => ({ id, type: 'Line', blockList: [block] });
    const row = (value: string, column = source.name) => ({ column, operator: 'in', value, useFilter: true });
    const expanded = { ...source, useCustom: true, tag: 'stale', filter: [row('first')] };
    const first = panel(source);
    const second = panel({ ...source, tag: 'second' }, 'b');
    const last = { start: 'last-1h', end: 'last' };
    const fixed = { start: 3600000, end: 7200000 };
    const extentAt = (hour: number) => jest.fn(async () => ({ success: true, data: { rows: [[0, hour * 3600e9]] } }));

    test.each([
        ['>', '{{limit}}'], ['{{op}}', '{{limit}}'], ['>', 'CSV_LIMIT'],
    ])('a fixed tag supplies only the panel and draft clock with VALUE %s %s', (operator, value) => {
        const keys = ['{{limit}}', '{{op}}', 'CSV_LIMIT'];
        const block = { ...expanded, filter: [row('first'), { ...row(value, 'VALUE'), operator, useTyping: false }] };
        const own = { ...panel(block), useCustomTime: true, timeRange: last };
        const original = structuredClone(own);
        for (const current of [own, { blockList: [block] }]) {
            expect(getPanelTimeMinMaxSource(current, [second], undefined, keys)?.names).toBe('first');
        }
        expect(pickBlockNameFilterValue(block, keys)).toBeUndefined();
        expect(blockTimeSource(block, keys)).toBeUndefined();
        expect(pickBoardTimeSource([own, second], keys)?.panel).toBe(second);
        expect(own).toEqual(original);
    });

    test.each([
        row('{{tag}}'), { ...row('{{tag}}'), operator: '=' }, row('first', '{{col}}'),
        { ...row('first'), operator: '{{eq}}' }, { ...row('5', 'VALUE'), useTyping: true, typingValue: 'VALUE > {{limit}}' },
        { ...row('5', 'VALUE'), useTyping: true, typingValue: 'VALUE > {{missing}}' },
        { ...row('5 OR 1=1', 'VALUE'), operator: '>' }, { ...row('{{limit}} OR 1=1', 'VALUE'), operator: '>' },
        { ...row('{{limit}}', 'device'), operator: '=' },
    ])('a panel clock rejects dynamic tag predicates, typed variables and unsafe form rows (%#)', extra => {
        const variables = [['{{tag}}', 'first'], ['{{col}}', 'DEVICE'], ['{{eq}}', '='], ['{{limit}}', '5']]
            .map(([key, value]) => ({ key, use: { value } }));
        const current = { ...panel({ ...expanded, filter: [row('first'), extra] }), useCustomTime: true };
        for (const input of [current, resolvePanelStructure(current, variables)]) {
            expect(getPanelTimeMinMaxSource(input, [second], undefined, variables.map(item => item.key))).toBeUndefined();
        }
    });

    test('a selected tag column is still dynamic when it resolves to the saved filter column', () => {
        const current = { ...panel({ ...expanded, name: '{{col}}' }), useCustomTime: true };
        const resolved = resolvePanelStructure(current, [{ key: '{{col}}', use: { value: 'DEVICE' } }]);
        expect(getPanelTimeMinMaxSource(resolved, [second], undefined, ['{{col}}'])).toBeUndefined();
    });

    test.each([['> 0 OR VALUE >', '1'], ['>', '5 OR 1=1'], ['>', "5 AND DEVICE = 'second'"]])(
        'a selected threshold cannot add another predicate through %s %s', (operator, value) => {
            const filters = [row('first'), { ...row('{{limit}}', 'VALUE'), operator: '{{op}}' }];
            const current = { ...panel({ ...expanded, filter: filters }), useCustomTime: true };
            const vars = [{ key: '{{op}}', use: { value: operator } }, { key: '{{limit}}', use: { value } }];
            expect(getPanelTimeMinMaxSource(resolvePanelStructure(current, vars), [second], undefined, vars.map(v => v.key))).toBeUndefined();
        }
    );

    test.each([false, true])('resolved table and metric keep the generated time source (expanded %s)', useCustom => {
        const variables = [{ key: '{{table}}', use: { value: 'SYS.C2SENSOR' } }, { key: '{{metric}}', use: { value: 'VALUE' } }];
        const keys = variables.map(item => item.key);
        const form = { ...source, table: '{{table}}', tableInfo: [], value: '{{metric}}', aggregator: 'avg', alias: '', useCustom,
            values: [{ ...source.values[0], value: '{{metric}}' }], filter: [row("A'1")], tag: "A'1" };
        const generated = { ...form, customFullTyping: enterFullTyping(form) };
        const original = structuredClone(generated);
        const current = { ...panel(generated), useCustomTime: true, timeRange: last };
        const resolved = resolvePanelStructure(current, variables);
        const selection = getPanelTimeMinMaxSource(resolved, [], current.id, keys);
        expect(selection?.block.table).toBe('SYS.C2SENSOR');
        expect(selection?.names ?? selection?.block.tag).toBe("A'1");
        expect(blockTimeSource(resolved.blockList[0], keys)).toBeDefined();
        for (const partial of [variables.slice(0, 1), [variables[0], { key: '{{metric}}', use: { value: '' } }]]) {
            const missing = resolvePanelStructure(current, partial);
            expect(getPanelTimeMinMaxSource(missing, [], current.id, partial.map(item => item.key))).toBeUndefined();
        }
        expect(generated).toEqual(original);
    });

    test.each([['avg', '{{period_value}}'], ['count(*)', '']])('a generated %s query can use panel time without a metric column', (aggregator, value) => {
        const form = { ...source, value, aggregator, alias: '' };
        const current = { ...panel({ ...form, customFullTyping: enterFullTyping(form) }), useCustomTime: true };
        expect(getPanelTimeMinMaxSource(current)?.block.tag).toBe(form.tag);
    });

    test('resolving a table leaves edited SQL and dynamic tag selections alone', () => {
        const variables = [{ key: '{{table}}', use: { value: 'SYS.T' } }, { key: '{{tag}}', use: { value: 'T2' } }];
        const form = { ...source, table: '{{table}}', value: 'VALUE', aggregator: 'avg', alias: '' };
        const generated = enterFullTyping(form);
        for (const customFullTyping of [{ ...generated, dirty: true }, { ...generated, text: generated.text + ' LIMIT 1' }]) {
            const [copy] = resolvePanelStructure(panel({ ...form, customFullTyping }), variables).blockList;
            expect(copy.customFullTyping).toEqual(customFullTyping);
            expect(usesGeneratedQuery(copy)).toBe(false);
        }
        const dynamic = { ...form, tag: '{{tag}}' };
        const current = { ...panel({ ...dynamic, customFullTyping: enterFullTyping(dynamic) }), useCustomTime: true };
        expect(getPanelTimeMinMaxSource(resolvePanelStructure(current, variables))).toBeUndefined();
        for (const values of [variables.slice(1), [{ key: '{{table}}', use: { value: '' } }]]) {
            const missing = resolvePanelStructure(panel({ ...form, customFullTyping: generated }), values);
            expect(getPanelTimeMinMaxSource(missing)).toBeUndefined();
        }
    });

    test.each(['', undefined])('only generated SQL applies the default NAME column when name is %p', name => {
        const form = { ...source, name, tag: "'T2'", tableInfo: [], value: 'VALUE', alias: '', aggregator: 'avg' };
        const generated = { ...form, customFullTyping: enterFullTyping(form) };
        expect(generated.customFullTyping.text).toContain("NAME IN ('T2')");
        expect(getPanelTimeMinMaxSource(panel(form))?.block.tag).toBe("'T2'");
        expect(getPanelTimeMinMaxSource(panel(generated))?.block.tag).toBe('T2');
    });

    test.each(['1,2', 'T 1'])('identical values %s with different previews cannot pin statistics in either order', async value => {
        const generated = { ...row(value), typingValue: "DEVICE in ('" + value + "')" };
        const plain = { ...row(value), typingValue: '' };
        const query = extentAt(10);
        const blocks = [[generated, plain], [plain, generated]].map(filter => ({ ...expanded, tableInfo: undefined, filter }));
        for (const block of blocks) await readDashboardExtent(block, false, query);
        expect(query).not.toHaveBeenCalled();
        expect(blocks.map(block => pickBlockNameFilterValue(block))).toEqual([undefined, undefined]);
    });

    test.each([
        ["'T2'", 'T2'], ["'42'", '42'], ["'1,2'", '1,2'], ["'A''B'", "A'B"], ['TAG1', 'TAG1'], ["A'1", "A'1"],
        ['rack/a', 'rack/a'], ["'A','B'", undefined], ['{{tag}}', undefined],
    ] as const)('generated full SQL and the form select the same extent for %s', async (tag, name) => {
        for (const mounted of [false, true]) {
            const form = { ...source, table: mounted ? 'DB1.SYS.T' : 'SYS.T', tag, tableInfo: [], value: 'VALUE', alias: '', aggregator: 'avg' };
            const generated = { ...form, customFullTyping: enterFullTyping(form) };
            const manual = { ...form, customFullTyping: { use: true, dirty: true, text: 'SELECT 1' } };
            for (const block of [form, generated, manual]) {
                const current = { ...panel(block), useCustomTime: true };
                const before = structuredClone(block);
                const own = getPanelTimeMinMaxSource(current);
                const board = pickBoardTimeSource([current])?.source;
                const selected = block === manual && tag !== '{{tag}}' ? tag : name;
                expect(own?.block.tag).toBe(selected);
                expect(board?.block.tag).toBe(block === manual ? undefined : name);
                for (const target of [board, own]) {
                    if (!target) continue;
                    const query = extentAt(10);
                    await readDashboardExtent(target.block, mounted, query);
                    const where = 'where ' + (mounted ? 'DEVICE' : 'name') + " in ('" + selected!.replaceAll("'", "''") + "')";
                    expect(query).toHaveBeenCalledWith(expect.stringContaining(where));
                }
                expect(block).toEqual(before);
            }
        }
    });

    test('a legacy quoted tag selects its actual name for statistics', async () => {
        const filter = [{ ...row("'T2'"), typingValue: "DEVICE in ('''T2''')" }];
        const query = extentAt(10);
        await readDashboardExtent({ ...expanded, tableInfo: [], filter }, false, query);
        expect(query).toHaveBeenCalledWith(expect.stringContaining("SYS.V$T_STAT where name in ('T2')"));
    });

    test.each([false, true])('a custom window excludes a CSV tag key but resolves a literal (expanded %s)', async useCustom => {
        const custom = (tag: string) => ({ ...panel({ ...source, useCustom, tag, filter: [row(tag)] }), useCustomTime: true, timeRange: last });
        const query = extentAt(10);
        const lookup = async (tag: string) => {
            const current = custom(tag);
            const target = getPanelTimeMinMaxTarget(current, [current, second], current.id, ['CSV_TAG']);
            const selection = getPanelTimeMinMaxSource(current, [current, second], current.id, ['CSV_TAG']);
            if (selection) await readDashboardExtent(selection.block, false, query);
            return target;
        };
        expect(await lookup('CSV_TAG')).toBeUndefined();
        expect(query).not.toHaveBeenCalled();
        expect(await lookup('SENSOR_B')).toEqual(custom('SENSOR_B'));
        expect(query).toHaveBeenCalledWith(expect.stringContaining("SYS.V$T_STAT where name in ('SENSOR_B')"));
    });

    test.each([false, true])('unquoted device conditions must select just one SQL literal (expanded %s)', async useCustom => {
        const make = (tag: string) => ({ ...source, name: 'device', tableInfo: [['DEVICE', 20]], tag, useCustom,
            filter: [{ ...row(tag, 'device'), operator: '=' }] });
        const valid = make("'A'");
        const before = structuredClone(valid);
        const query = extentAt(10);
        const resolved = blockTimeSource(valid);
        expect(resolved).toBeDefined();
        await readDashboardExtent(resolved!.block, false, query);
        expect(query).toHaveBeenCalledWith(expect.stringContaining("SYS.V$T_STAT where name in ('A')"));
        const own = getPanelTimeMinMaxSource({ ...panel(valid), useCustomTime: true });
        expect(own?.block.tag).toBe(resolved?.block.tag);
        expect(own?.names).toEqual(resolved?.names);
        expect(valid).toEqual(before);
        for (const tag of ["'A') OR (VALUE>0", "'A' OR VALUE>0", "'A' || 'B'", "'A','B'"]) {
            const bad = make(tag);
            expect(blockTimeSource(bad)).toBeUndefined();
            expect(getPanelTimeMinMaxTarget({ ...panel(bad), useCustomTime: true })).toBeUndefined();
            expect(bad).toEqual(make(tag));
        }
    });

    test.each([
        ["DEVICE = 'rack\\\\a'", 'rack\\a'],
        ["DEVICE = 'rack\\/a'", 'rack/a'],
        ["DEVICE IN ('rack\\\\\\\\a')", 'rack\\\\a'],
        ["DEVICE='rack\\\\n'", 'rack\\n'],
        ["DEVICE='rack\\n'", 'rack\n'],
        ["DEVICE='O\\'Reilly\\\\a'", "O'Reilly\\a"],
        ["DEVICE in ('O''Reilly\\\\a')", "O'Reilly\\a"],
        ["DEVICE='x\\t\\r\\b\\f\\z'", 'x\t\r\b\f\\z'],
        ["DEVICE='tail\\'", undefined],
        ["DEVICE = 'x\\' OR DEVICE = 'B'", undefined],
    ])('reads one complete SQL string in a typed tag predicate %s', (typingValue, expected) => {
        const filter = [{ ...row('stale'), useTyping: true, typingValue }];
        const block = { ...expanded, filter };
        const before = structuredClone(block);
        expect(pickBlockNameFilterValue(block)).toBe(expected);
        expect(pickBlockNameFilterValue({ ...block, customFullTyping: enterFullTyping(block) })).toBe(expected);
        expect(block).toEqual(before);
    });

    test('only full SQL retains double quoted characters inside a tag literal', () => {
        const filter = [{ ...row('old'), useTyping: true, typingValue: "DEVICE = 'rack\"\"a'" }];
        expect(pickBlockNameFilterValue({ ...expanded, filter, customFullTyping: { use: true } })).toBe('rack"a');
        expect(pickBlockNameFilterValue({ ...expanded, filter })).toBe("rack'a");
    });

    test.each([false, true])('a typed tag and its plain form read the same time extent (mounted %s)', async mounted => {
        const typed = { ...expanded, filter: [{ ...row('old'), useTyping: true, typingValue: "DEVICE = 'rack\\\\a'" }] };
        const plain = { ...source, tag: 'rack\\a' };
        const sibling = { ...source, tag: 'rack\\\\a' };
        const key = (block: object) => boardTimeSourceKey([panel(block), second]);
        expect(key(typed)).toBe(key(plain));
        expect(key(typed)).not.toBe(key(sibling));
        const query = extentAt(10);
        for (const block of [plain, typed]) await readDashboardExtent(block, mounted, query);
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.calls[0]).toEqual(query.mock.calls[1]);
    });

    test('expansion and generated SQL keep the same source while the statistics view uses NAME', async () => {
        const typed = { ...expanded, customFullTyping: enterFullTyping(expanded) };
        const before = structuredClone(typed);
        const query = extentAt(10);
        for (const block of [expanded, typed]) {
            expect(boardTimeSourceKey([panel(block), second])).toBe(boardTimeSourceKey([first, second]));
            await readDashboardExtent(block, false, query);
            expect(query).toHaveBeenLastCalledWith("select min(MIN_TIME) as mn, max(MAX_TIME) as mx from SYS.V$T_STAT where name in ('first')");
        }
        expect(typed.customFullTyping.text).toContain("DEVICE in ('first')");
        const edited = { ...typed, customFullTyping: updateFullTypingText(typed, typed.customFullTyping.text.replace("'first'", "'second'")) };
        expect(pickBoardTimeMinMaxPanel([panel(edited), second])).toBe(second);
        expect(typed).toEqual(before);
    });

    test('the mounted scan and full SQL keep the real name column and the same list of literals', async () => {
        const block = { ...expanded, name: 'ID-X', table: 'MNT.APP.T', tableInfo: [['ID-X', 5], ['TIME', 6], ['VALUE', 20]],
            filter: [row('first', 'ID-X'), row("a,b'c", 'ID-X'), { ...row('off', 'ID-X'), useFilter: false }] };
        const typed = { ...block, customFullTyping: enterFullTyping(block) };
        const query = extentAt(14);
        await readDashboardExtent(typed, true, query);
        expect(query).toHaveBeenCalledWith(`select min(TIME), max(TIME) from MNT.APP.T where "ID-X" in ('first','a,b''c')`);
        expect(typed.customFullTyping.text).toContain(`"ID-X" in ('first','a,b''c')`);
        expect(pickBoardTimeMinMaxPanel([panel(typed), second])?.id).toBe('a');
    });

    test('a separate NAME filter stays separate from the tag list in generated SQL and a fallback scan', async () => {
        const block = { ...expanded, filter: [row('first'), row('west', 'NAME'), row('east', 'NAME')] };
        const typed = { ...block, customFullTyping: enterFullTyping(block) };
        expect(typed.customFullTyping.text).toContain("DEVICE in ('first') AND NAME in ('west','east')");
        const query = extentAt(10)
            .mockResolvedValueOnce({ success: false, data: { rows: [] } });
        await readDashboardExtent(typed, false, query);
        expect(query.mock.calls).toEqual([
            ["select min(MIN_TIME) as mn, max(MAX_TIME) as mx from SYS.V$T_STAT where name in ('first')"],
            ["select min(TIME), max(TIME) from SYS.T where DEVICE in ('first')"],
        ]);
    });

    test('only the selected name column can supply a tag, including in typed conditions', () => {
        const typed = (typingValue: string) => ({ ...row('stale'), useTyping: true, typingValue });
        const pick = (...filter: object[]) => pickBlockNameFilterValue({ ...expanded, filter });
        expect(pick(typed("device = 'a''b'"))).toBe("a'b");
        expect(pick(row('first'), typed('VALUE > 0'))).toBe('first');
        expect(pick(row('second', 'NAME'))).toBeUndefined();
        expect(pick(typed("NAME='second'"))).toBeUndefined();
        expect(pick(typed("DEVICE='first' OR VALUE>0"))).toBeUndefined();
        expect(pick(row('first'), typed("DEVICE='other'"))).toBeUndefined();
        expect(pick(row('first'), typed("DEVICE LIKE 's%'"))).toBeUndefined();
        expect(pick(row('{{tag}}'))).toBeUndefined();
    });

    test('source changes use the same relative clocks as time conversion', () => {
        const changed = (range: object) => boardTimeSourceChanged([first, second], [second], range);
        expect(changed({ start: ' LAST - 0.5h ', end: 'now' })).toBe(true);
        expect(changed({ start: 0, end: 'Last' })).toBe(true);
        expect(changed({ start: '', end: '' })).toBe(true);
        expect(changed({ start: 'last-1oops', end: 'blast' })).toBe(false);
        expect(changed({ start: 'now-1h', end: 'NOW' })).toBe(false);
        expect(changed(fixed)).toBe(false);
    });

    test('a duplicate panel or a reordered list of the same tags does not change the clock', () => {
        const a = panel({ ...expanded, filter: [row('z'), row('a')] });
        const b = panel({ ...expanded, filter: [row('a'), row('z')] }, 'b');
        const before = structuredClone(a);
        expect(boardTimeSourceChanged([a, b], [b], last)).toBe(false);
        expect(boardTimeSourceChanged([a], [panel({ ...expanded, filter: [row('a'), row('z')] })], last)).toBe(false);
        expect(a).toEqual(before);
    });

    test('on a fixed board only a custom window borrowing the board source depends on it', () => {
        const tql = { ...tqlPanel('q'), useCustomTime: true, timeRange: last };
        const changed = (extra: object) => boardTimeSourceKey([first, second, extra], extra) !== boardTimeSourceKey([second, extra], extra);
        expect(boardTimeSourceChanged([first, second, tql], [second, tql], fixed)).toBe(false);
        expect(changed(tql)).toBe(true);
        expect(changed({ ...tql, timeRange: fixed })).toBe(false);
        expect(changed({ ...tql, useCustomTime: false })).toBe(false);
        expect(changed({ ...tql, type: 'Extension' })).toBe(false);
        expect(changed({ ...tql, ...panel(source, 'own') })).toBe(false);
        expect(changed({ ...tql, ...distancePanel('d') })).toBe(false);
        expect(boardTimeSourceKey([first, second, tql], tql)).toBe(boardTimeSourceKey([first, tql], tql));
    });
});

describe('#5 mode-exact selection', () => {
    const tag = { column: 'NAME', operator: 'in', value: 'A', useFilter: true };
    const block = { type: 'tag', table: 'T', time: 'TIME', name: 'NAME', useCustom: true, tableInfo: [['NAME', 5], ['STATE', 5], ['VALUE', 20]] };
    const typed = (typingValue: string) => ({ ...block, filter: [tag, { useTyping: true, useFilter: true, typingValue }] });
    const single = (typingValue: string) => ({ ...block, filter: [{ ...tag, useTyping: true, typingValue }] });
    test.each(['', '   '])('only a blank ordinary typed row is ignored (%p)', typingValue => {
        const blank = { useFilter: false, useTyping: true, typingValue };
        const withRow = (row: object) => ({ ...block, filter: [tag, row] });
        expect(blockTimeSource(withRow(blank))?.names).toBe('A');
        expect(blockTimeSource(typed(typingValue))?.names).toBe('A');
        expect(blockTimeSource(withRow({ ...tag, value: typingValue }))).toBeUndefined();
        expect(blockTimeSource(withRow({ ...blank, typingValue: '{{empty}}' }), ['{{empty}}'])).toBeUndefined();
        expect(pickBlockNameFilterValue({ ...typed(typingValue), customFullTyping: { use: true } })).toBeUndefined();
    });
    test('BETWEEN, nested calls and quoted separators each remain in a single condition', () => {
        const parts = ["ABS(VALUE) BETWEEN 1 AND 10", "COALESCE(STATE, 'A AND B') = 'ok'", `"AND" > 0`, "NAME = 'A'"];
        expect(filterTerms(parts.join(' and '), 'NAME')?.map(term => term.text)).toEqual(parts);
    });
    const binary = ['=', '!=', '<>', '<', '<=', '>', '>=', '*', '/', '%', '||', 'LIKE', 'ILIKE', 'IN', 'IS', 'BETWEEN', ','];
    test.each([
        ...binary.map(op => op + ' 5'),
        ...[...binary, '+', '-', 'NOT'].map(op => 'READING ' + op),
        'READING', '5', "'abc'", '(READING)', 'NOT READING', 'READING IN ( )', 'READING IN (1,)', 'READING IN (,1)',
        'READING IN (1,,2)', '(READING >)', 'READING > ( )', 'READING BETWEEN 1 AND', 'READING = -',
        '(READING BETWEEN 1)', 'NOT (READING BETWEEN 1)', '(READING BETWEEN 1 AND)', '(READING BETWEEN 1) AND VALUE > 0',
        'READING BETWEEN 1 AND ()', 'READING IN (1 2)', 'READING NOT IN 1', 'READING IN 1', 'READING IN ((1 2))',
        'READING IN (ABS(-1) 2)', 'READING IN (ABS(-1),)', 'READING = ()', '()', 'NOT ()',
        "NAME='A' AND (READING > 0 AND READING)", "NAME='A' AND (READING BETWEEN 1 AND 2 AND 3)",
        "NAME='A' AND (READING AND VALUE > 1)", "NAME='A' AND (READING > 0 AND (VALUE))",
        'READING IS NOT NOT NULL', 'READING AS DOUBLE > 1', 'ABS(READING AS DOUBLE) > 1', 'CAST(READING AS) > 0',
        'CAST(READING AS DOUBLE AS INT) > 1', "TO_NUMBER_SAFE(PAYLOAD->) > 1",
        'READING BETWEEN 1 AND 2 NOT', 'READING IN (1, 2) NOT',
    ])('rejects incomplete filter terms before using a tag (%s)', sql => {
        expect(filterTerms(sql, 'NAME')).toBeUndefined();
    });
    test.each([
        "NAME = 'A' AND VALUE > 5", "VALUE > 5 AND NAME = 'A'", "NAME in ('A') AND VALUE > 5",
        "(NAME = 'A') AND (VALUE > 5)", "(NAME = 'A' AND VALUE > 5)", "((NAME = 'A'))",
        "((VALUE > 5 AND (NAME = 'A')) AND STATE = 'a'' AND b')",
        "ABS(VALUE) BETWEEN 1 AND 10 AND NAME = 'A'", "NAME='A' AND (VALUE BETWEEN ABS(1) AND 5 OR STATE='ok')",
        `"NAME"='A' AND "AND" = 'OR'`, "NAME = 'A' AND NAME IN ('A')",
    ])('selects the same tag from a single typed row with or without unrelated variables: %s', sql => {
        for (const keys of [[], ['{{other}}']]) expect(blockTimeSource(single(sql), keys)?.names).toBe('A');
    });
    test.each([
        "NAME = 'A' OR VALUE > 5", "NAME = 'A' AND VALUE > 0 OR 1=1", "(VALUE=0 OR NAME=1) AND NAME = 'A'",
        "NAME='A' AND (NAME='B' OR VALUE=1)", "NAME='A' AND NAME='B'", "NAME='A' AND VALUE = 2 -- tail",
        "NAME='A' AND VALUE /* test */ > 0", "NAME='A' AND VALUE > 0;", "NAME='A' UNION SELECT 1",
        "NAME='A' AND VALUE > (SELECT 1)", "NAME='A' AND STATE='unfinished", "NAME='A' AND (VALUE > 0", "NAME='A')",
        "NAME = ('A', 'B')", "NAME IN (('A'), ('B'))", "NAME = (('A') || ('B'))", "NAME IN (LOWER('A'))",
        "NAME='A' AND", "AND NAME='A'", "NAME='A' AND VALUE BETWEEN 1",
    ])('cannot extract a tag from an ambiguous or broken conjunction: %s', sql => {
        expect(blockTimeSource(single(sql))).toBeUndefined();
    });
    test.each(['(VALUE != -5 OR VALUE IS NOT NULL)', 'ABS(VALUE) BETWEEN 1 AND 10', 'VALUE < 1e-3', 'TIME >= FROM_TIMESTAMP(0)',
        "STATE IN ('OR','a--b','a;b','a/*b')", '(STATE = "OR" OR VALUE < 0)'])('accepts %s', sql => {
        expect(pickBlockNameFilterValue(typed(sql))).toBe('A');
    });
    test.each(['VALUE>0 OR 1=1', '(VALUE=0 OR NAME=1)', 'VALUE>0 --', 'VALUE>0 /*', 'VALUE>0;','`VALUE`=1', '(VALUE>0', 'VALUE>0)',
        'VALUE > (SELECT 1)', 'CASE WHEN 1=1 THEN 1 END = 1', 'VALUE=1 UNION ALL', "STATE='unfinished"])('declines %s', sql => {
        expect(pickBlockNameFilterValue(typed(sql))).toBeUndefined();
    });
    test('checks the complete grouped IN and joined conditions, including CSV keys', () => {
        const source = { ...block, filter: [tag, { ...tag, value: 'B' }, { ...tag, column: 'VALUE', operator: '>', value: '1' }] };
        const before = structuredClone(source);
        for (const key of ["A','B", "') AND VALUE", 'VALUE > 1']) expect(pickBlockNameFilterValue(source, [key])).toBeUndefined();
        expect(pickBlockNameFilterValue(source, ['{{alias}}'])).toEqual(['A','B']);
        expect(source).toEqual(before);
    });
    test.each([false, true])('only the form fields can supply word keys in generated filters (full SQL = %s)', use => {
        const row = { ...tag, column: 'STATE', operator: 'like', value: 'grid' };
        const pick = (keys: string[], first = tag) => pickBlockNameFilterValue({ ...block, customFullTyping: { use }, filter: [first, row] }, keys);
        expect(pick(['in', 'like', 'AND', 'id'])).toBe('A');
        for (const key of ['NAME', 'STATE', 'grid', 'A', "in ('A')", "') AND STATE"]) expect(pick([key])).toBeUndefined();
        expect(pick(['in'], { ...tag, value: 'in' })).toBeUndefined();
        expect(pick([], { ...tag, operator: '{{op}}' })).toBeUndefined();
    });
    test('typed SQL scans user-written words including the conjunction', () => {
        const source = single("NAME = 'device_id' AND STATE = 'grid'");
        expect(blockTimeSource(source, ['id'])?.names).toBe('device_id');
        for (const key of ['AND', 'STATE', 'grid', 'device_id']) expect(blockTimeSource(source, [key])).toBeUndefined();
    });
    test('scans the generated collapsed condition and leaves display aliases alone', () => {
        const collapsed = { ...block, useCustom: false, tag: 'A', alias: '{{alias}}', filter: [tag] };
        expect(blockTimeSource(collapsed, ["in ('A')"])).toBeUndefined();
        expect(blockTimeSource(collapsed, ['in'])?.block.tag).toBe('A');
        expect(blockTimeSource({ ...collapsed, tag: 'in' }, ['in'])).toBeUndefined();
        expect(blockTimeSource(collapsed, ['{{alias}}'])?.block.tag).toBe('A');
        const form = { ...collapsed, timeType: 6, aggregator: 'avg', value: 'VALUE', customFullTyping: { use: false, text: '' } };
        const generated = { ...form, customFullTyping: enterFullTyping(form) };
        expect(blockTimeSource(generated, ['IN'])?.block.tag).toBe('A');
        expect(blockTimeSource(generated, ["IN ('A')"])).toBeUndefined();
    });
    test('only a matching type-5 column quotes the form value', () => {
        const extra = { ...tag, column: 'STATE', operator: '=', value: 'OR 1=1' };
        const pick = (row: object) => pickBlockNameFilterValue({ ...block, filter: [tag, row] });
        expect(pick(extra)).toBe('A');
        expect(pick({ ...extra, column: 'state' })).toBe('A');
        expect(pick({ ...extra, column: 'value' })).toBeUndefined();
        expect(pick({ ...extra, column: 'unknown' })).toBeUndefined();
        expect(pick({ ...extra, operator: '= 1 OR' })).toBeUndefined();
    });
});

describe('private SQL statistics use only literal selections', () => {
    const block = { type: 'tag', table: 'SYS.T', time: 'TIME', name: 'ID', tag: 'B', timeType: 6, value: 'V', aggregator: 'avg', alias: '' };
    const lookup = (text: unknown, use = true) => getPanelTimeMinMaxSource({ type: 'Line', useCustomTime: true,
        blockList: [{ ...block, customFullTyping: { use, text } }] }, [], undefined, ['t', 'A', 'CSV_TAG']);
    test.each(['CSV_TAG', 'A', 't'])('rejects actual tag %s in edited SQL', tag => {
        expect(lookup(`select AVG(V) AS V FROM SYS.T WHERE ID='${tag}'`)).toBeUndefined();
    });
    test.each([
        ['unit_CSV_TAG_1', 'unit_CSV_TAG_1'], ['unit CSV_TAG 1', undefined], ['CSV_TAG', undefined], ['unit_{{tag}}_1', undefined],
    ])('tag and filter values match only whole word keys or explicit placeholders (%s)', (value, expected) => {
        expect(blockTimeSource({ ...block, tag: value }, ['CSV_TAG'])?.block.tag).toBe(expected);
        const expanded = { ...block, tableInfo: [['ID', 5]], useCustom: true,
            filter: [{ column: 'ID', operator: '=', value, useFilter: true }] };
        expect(pickBlockNameFilterValue(expanded, ['CSV_TAG'])).toBe(expected);
    });
    test('ignores comments, longer default keys, partial SQL tokens, missing and inactive SQL', () => {
        expect(lookup("select AVG(V) AS V FROM SYS.T WHERE TIME<{{to_ns}} /* CSV_TAG */ -- A")).toBeDefined();
        expect(lookup(undefined)).toBeDefined();
        expect(lookup("WHERE ID='CSV_TAG'", false)).toBeDefined();
        expect(lookup(enterFullTyping(block).text)).toBeDefined();
    });
    test.each([{ tableInfo: undefined }, { tableInfo: [['V', 20]] }])('rejects bare comma lists without a matching column (%#)', ({ tableInfo }) => {
        const read = (tag: string, info: unknown = tableInfo) => blockTimeSource({ ...block, tableInfo: info, tag })?.block.tag;
        expect(read('1,2')).toBeUndefined();
        expect(read("'1,2'")).toBe('1,2');
        expect(read('1,2', [['ID', 5]])).toBe('1,2');
    });
});
