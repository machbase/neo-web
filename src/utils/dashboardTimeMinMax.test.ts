import {
    createTableScanTimeMinMaxQuery,
    pickBlockNameFilterValue,
    getPanelTimeMinMaxTarget,
    hasResolvedTimeRange,
    isTableScanTimeMinMaxTarget,
    pickBoardTimeMinMaxPanel,
    shouldFetchBlockTimeMinMax,
} from './dashboardTimeMinMax';

const timePanel = (id: string) => ({ id, type: 'Line', blockList: [{ timeBaseTime: true, timeType: 6 }] });
const distancePanel = (id: string) => ({ id, type: 'Line', blockList: [{ timeBaseTime: true, timeType: 20 }] });
const tqlPanel = (id: string) => ({ id, type: 'Tql chart', blockList: [] });
const emptyPanel = (id: string) => ({ id, type: 'Line', blockList: [] });

describe('pickBoardTimeMinMaxPanel', () => {
    test('distance-first mixed board picks the TIME panel (the bug fix)', () => {
        const panels = [distancePanel('d'), timePanel('t')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[1]);
    });

    test('time-first mixed board picks the first time panel', () => {
        const panels = [timePanel('t'), distancePanel('d')];
        expect(pickBoardTimeMinMaxPanel(panels)).toBe(panels[0]);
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


    // The probe reads the extent of one tag. Which tag comes from the block's own NAME filter -
    // but only from a filter that is switched on, since an off filter is not in the chart's WHERE
    // clause either, and a probe narrower than the data it labels is worse than no probe.
    describe('pickBlockNameFilterValue', () => {
        const nameFilter = (aOverrides: Record<string, any> = {}) => ({
            filter: [{ id: 'f1', column: 'NAME', operator: 'in', value: 'wave.sin', useFilter: true, ...aOverrides }],
        });

        test('takes the value of an active NAME filter', () => {
            expect(pickBlockNameFilterValue(nameFilter())).toBe('wave.sin');
            expect(pickBlockNameFilterValue(nameFilter({ operator: '=' }))).toBe('wave.sin');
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
