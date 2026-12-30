import { DashboardChartCodeParser } from './DashboardChartCodeParser';

/**
 * Build a parsed-query stub matching what DashboardQueryParser produces.
 */
const makeQuery = (alias: string, idx: number, dataType: 'TIME_VALUE' | 'NAME_VALUE' = 'TIME_VALUE') => ({
    query: `SELECT * FROM TAG WHERE NAME = '${alias}'`,
    idx,
    alias,
    dataType,
    time: { start: '1000', end: '2000' },
});

/**
 * Resolved fetch response helper.
 */
const makeSuccess = (rows: any[]) => ({
    success: true,
    data: { columns: ['TIME', 'VALUE'], rows },
});
const makeFailure = (reason = 'syntax error') => ({
    success: false,
    reason,
});
const makeNameValue = (value: number | null) => ({
    success: true,
    data: { columns: ['NAME', 'VALUE'], rows: value === null ? [[{ value: null }]] : [[{ value }]] },
});

/**
 * Run the generated TQL chart-code string inside a sandbox that mimics LineChart's runtime:
 *   - _chart / _chartOption are injected
 *   - sQuery.forEach kicks off fetch calls
 *
 * Returns the captured chartOption plus helpers to flush microtasks.
 */
const runGeneratedCode = async (generated: string, fetchImpl: jest.Mock, opts?: { seriesLen?: number; failAt?: string }) => {
    const seriesLen = opts?.seriesLen ?? 2;
    const chartOption: any = {
        series: Array.from({ length: seriesLen }, () => ({ data: [], name: '', label: { formatter: null }, detail: { formatter: null } })),
        graphic: undefined,
    };
    const chart = {
        setOption: jest.fn((next: any) => {
            if (opts?.failAt === 'value' && next?.series?.some((item: any) => item.data?.length)) throw new Error('value');
            if (opts?.failAt === 'threshold' && next?.graphic?.[0]?.id === 'threshold-line-0') throw new Error('threshold');
            if (next?.series) chartOption.series = next.series;
            if (Object.prototype.hasOwnProperty.call(next ?? {}, 'graphic')) chartOption.graphic = next.graphic;
        }),
        getWidth: () => 600,
        getModel: () => ({
            getComponent: () => ({
                coordinateSystem: { getRect: () => ({ x: 0, y: 0, width: 600, height: 400 }) },
            }),
        }),
        convertToPixel: () => [0, 0],
    };

    // Save originals
    const origFetch = (globalThis as any).fetch;
    (globalThis as any).fetch = fetchImpl;

    // The generated string is a bare block `{ let sQuery=...; ...; sQuery.forEach((aData, idx) => getData(...)) }`.
    // Wrap it in a function so we can inject _chart and _chartOption via the closure of a `new Function`.
    const runner = new Function('_chart', '_chartOption', 'aIdx', generated);
    // aIdx isn't set at the top level by the generator (it's set inside the forEach callback as `idx`),
    // but the generated body still references `aIdx` via the .then handler — the forEach exposes it.
    // We pass aIdx=0 only for any stray top-level access (defensive).
    runner(chart, chartOption, 0);

    // Drain microtasks: fetch().then().then() chains require multiple Promise.resolve flushes.
    for (let i = 0; i < 20; i += 1) {
        await Promise.resolve();
    }

    (globalThis as any).fetch = origFetch;

    return { chartOption, chart };
};

/**
 * Build a fetch mock keyed by alias substring. Async resolution emulates real network race.
 */
const fetchByAlias = (responses: Record<string, any>, delays: Record<string, number> = {}) =>
    jest.fn((_url: string, opts: any) => {
        const body: string = opts?.body ?? '';
        const matchedAlias = Object.keys(responses).find((alias) => body.includes(alias));
        const response = matchedAlias ? responses[matchedAlias] : { success: true, data: { columns: [], rows: [] } };
        const delay = matchedAlias ? delays[matchedAlias] ?? 0 : 0;
        // Use microtask-based delay so we can drain via Promise.resolve flush.
        // A "delay" of N means N additional Promise.resolve hops before resolving.
        let promise: Promise<any> = Promise.resolve({ json: () => Promise.resolve(response) });
        for (let i = 0; i < delay; i += 1) {
            promise = promise.then((v) => v);
        }
        return promise;
    });

test('keeps a variable placeholder in live and saved chart queries', () => {
    const text = '{{period}}';
    const parsed = makeQuery(text, 0);
    for (const saved of [false, true]) {
        const code = DashboardChartCodeParser({}, 'line', [parsed], '1.0.1', saved, 'p', []);
        const json = code.match(/let sQuery = (.*);/)![1];
        expect(JSON.parse(json)[0]).toMatchObject({ alias: text, query: parsed.query });
        expect(json).toContain(text);
    }
});

describe('DashboardChartCodeParser — static substring assertions', () => {
    test('preamble declares sEmptyFlags and sEmptyCount', () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('SENSOR_A', 0)], '1.0.1', false, 'panel-1', []);
        expect(code).toContain('let sEmptyFlags = [];');
        expect(code).toContain('let sEmptyCount = 0;');
    });

    test('NO_DATA_FINAL helper body is inlined in TimeValueFunc', () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('SENSOR_A', 0)], '1.0.1', false, 'panel-1', []);
        expect(code).toContain('No data available');
        expect(code).toContain('sCount >= sQuery.length && sEmptyCount >= sQuery.length');
    });

    test('NameValueFunc inlines NO_DATA_FINAL + sCount increment', () => {
        const code = DashboardChartCodeParser({ unit: '', digit: 0 }, 'pie', [makeQuery('NAME_A', 0, 'NAME_VALUE')], '1.0.1', false, 'panel-1');
        expect(code).toContain('No data available');
        expect(code).toContain('sCount += 1');
        expect(code).toContain('sEmptyFlags');
    });

    test('LiquidNameValueFunc inlines NO_DATA_FINAL + sCount increment', () => {
        const code = DashboardChartCodeParser({ unit: '', digit: 0, minData: 0, maxData: 100 }, 'liquidFill', [makeQuery('LIQ_A', 0, 'NAME_VALUE')], '1.0.1', false, 'panel-1');
        expect(code).toContain('No data available');
        expect(code).toContain('sCount += 1');
        expect(code).toContain('sEmptyFlags');
    });

    test('TimeValueFunc non-threshold branch contains sCount += 1', () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'panel-x', []);
        // The TimeValueFunc body should have sCount += 1 outside any threshold-only branch.
        // We count occurrences: the SYNTAX_ERR err-branch and the success path both increment.
        const matches = code.match(/sCount \+= 1/g) ?? [];
        expect(matches.length).toBeGreaterThanOrEqual(2); // success-path + SYNTAX_ERR + .catch
    });

    test('generated code never emits window.postMessage (badge UX removed)', () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'panel-x', []);
        expect(code).not.toContain('window.postMessage');
    });

    test('SYNTAX_ERR branch + .catch path both increment sCount', () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'panel-x', []);
        // SYNTAX_ERR err-branch: `_chartOption.series[aIdx].data = [];\n\tsCount += 1;`
        expect(code).toMatch(/_chartOption\.series\[aIdx\]\.data = \[\];[\s\S]*?sCount \+= 1/);
        // .catch path: `.catch((err) => { sCount += 1;`
        expect(code).toContain('.catch((err) => { sCount += 1;');
    });
});

describe('DashboardChartCodeParser — shared link draws the same chart script (#1566)', () => {
    test('the public board gets the same No-data notice as the editor', () => {
        const previous = window.location.href;
        const script = () => DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'panel-x', []);
        try {
            window.history.replaceState(null, '', '/web/ui/');
            const editor = script();
            window.history.replaceState(null, '', '/web/ui/board/A.dsh');
            const code = script();
            expect(code).toContain('/db/tql');
            expect(code).toBe(editor.replace('/web/api/tql', '/db/tql'));
            expect(code).toContain('sEmptyFlags');
            expect(code).toContain('No data available');
        } finally {
            window.history.replaceState(null, '', previous);
        }
    });

    test('a saved TQL script draws without the dashboard request owner or credentials', async () => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', true, 'panel', [], 7);
        expect(code).not.toMatch(/data-chart-request|chartSeries|AbortController|Authorization|X-Console-Id/);
        const request = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => makeSuccess([[1000, 0]]) });
        const { chartOption } = await runGeneratedCode(code, request, { seriesLen: 1 });
        expect(request).toHaveBeenCalledWith(window.location.origin + '/db/tql', expect.objectContaining({ method: 'POST' }));
        expect(chartOption.series[0].data).toEqual([[1000, 0]]);
    });

    test('the editor posts to /web/api/tql, a saved script and a shared link to /db/tql', () => {
        const sPath = window.location.pathname;
        try {
            window.history.replaceState(null, '', '/web/ui/');
            expect(DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'p', [])).toContain('/web/api/tql"');
            expect(DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', true, 'p', [])).toContain('/db/tql"');
            window.history.replaceState(null, '', '/web/ui/board/A.dsh');
            const sPublic = DashboardChartCodeParser({}, 'line', [makeQuery('A', 0)], '1.0.1', false, 'p', []);
            expect(sPublic).toContain('/db/tql"');
            // A viewer who is logged in still sends the session token, as the public copy did.
            expect(sPublic).toContain('"Authorization": "Bearer ');
        } finally {
            window.history.replaceState(null, '', sPath);
        }
    });
});

describe('DashboardChartCodeParser — runtime sandbox evaluation', () => {
    test('TimeValue mixed empty/non-empty does not render No-data overlay', async () => {
        const queries = [makeQuery('SENSOR_A', 0), makeQuery('SENSOR_B', 1)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-mix', []);
        const fetchMock = fetchByAlias({
            SENSOR_A: makeSuccess([[1, 10]]),
            SENSOR_B: makeSuccess([]), // empty
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 2 });
        // Mixed case: graphic should be cleared (empty array), not show 'No data available'
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).not.toContain('No data available');
    });

    test('TimeValue all-empty renders No-data overlay', async () => {
        const queries = [makeQuery('SENSOR_A', 0), makeQuery('SENSOR_B', 1)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-all-empty', []);
        const fetchMock = fetchByAlias({
            SENSOR_A: makeSuccess([]),
            SENSOR_B: makeSuccess([]),
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 2 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).toContain('No data available');
    });

    test('single-series TimeValue empty regression: still shows overlay', async () => {
        const queries = [makeQuery('SOLO_A', 0)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-solo', []);
        const fetchMock = fetchByAlias({
            SOLO_A: makeSuccess([]),
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 1 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).toContain('No data available');
    });

    test('async race: empty-first then non-empty — same final state (no overlay)', async () => {
        const queries = [makeQuery('ALPHA', 0), makeQuery('BETA', 1)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-race-1', []);
        const fetchMock = fetchByAlias(
            {
                ALPHA: makeSuccess([]), // empty resolves first
                BETA: makeSuccess([[1, 5]]),
            },
            { ALPHA: 0, BETA: 5 }
        );
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 2 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).not.toContain('No data available');
    });

    test('async race: non-empty-first then empty — same final state (no overlay)', async () => {
        const queries = [makeQuery('ALPHA', 0), makeQuery('BETA', 1)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-race-2', []);
        const fetchMock = fetchByAlias(
            {
                ALPHA: makeSuccess([[1, 5]]),
                BETA: makeSuccess([]),
            },
            { ALPHA: 0, BETA: 5 }
        );
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 2 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).not.toContain('No data available');
    });

    test('error response triggers SYNTAX_ERR path (sErr populated, no No-data overlay because sCount progresses)', async () => {
        const queries = [makeQuery('ERRQ', 0)];
        const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'panel-err', []);
        const fetchMock = fetchByAlias({
            ERRQ: makeFailure('boom'),
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 1 });
        // SYNTAX_ERR sets _chartOption.graphic to a text element with the error message
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).toContain('boom');
        // Should NOT show No-data overlay (the SYNTAX_ERR path returns early before NO_DATA_FINAL runs)
        expect(graphicText).not.toContain('No data available');
    });

    test('NameValue (pie): all empty renders No-data overlay', async () => {
        const queries = [makeQuery('PIE_A', 0, 'NAME_VALUE'), makeQuery('PIE_B', 1, 'NAME_VALUE')];
        const code = DashboardChartCodeParser({ unit: '', digit: 0 }, 'pie', queries, '1.0.1', false, 'panel-pie', []);
        const fetchMock = fetchByAlias({
            PIE_A: makeNameValue(null),
            PIE_B: makeNameValue(null),
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 1 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).toContain('No data available');
    });

    test('LiquidFill single empty series renders No-data overlay', async () => {
        const queries = [makeQuery('LIQ_A', 0, 'NAME_VALUE')];
        const code = DashboardChartCodeParser({ unit: '', digit: 0, minData: 0, maxData: 100 }, 'liquidFill', queries, '1.0.1', false, 'panel-liq', []);
        const fetchMock = fetchByAlias({
            LIQ_A: makeNameValue(null),
        });
        const { chartOption } = await runGeneratedCode(code, fetchMock, { seriesLen: 1 });
        const graphicText = JSON.stringify(chartOption.graphic ?? '');
        expect(graphicText).toContain('No data available');
    });

    // #1566: a value of 0 is data. The shared link drew it before it used this script; a count can be 0.
    test.each([['pie'], ['gauge']])('NameValue (%s): every series 0 draws 0, no No-data overlay', async (type) => {
        const queries = [makeQuery('Z_A', 0, 'NAME_VALUE'), makeQuery('Z_B', 1, 'NAME_VALUE')];
        const code = DashboardChartCodeParser({ unit: '', digit: 0 }, type, queries, '1.0.1', false, 'panel-zero', []);
        const { chartOption } = await runGeneratedCode(code, fetchByAlias({ Z_A: makeNameValue(0), Z_B: makeNameValue(0) }), { seriesLen: 1 });
        expect(JSON.stringify(chartOption.graphic ?? '')).not.toContain('No data available');
    });

    test('LiquidFill 0 fills to 0, no No-data overlay', async () => {
        const code = DashboardChartCodeParser({ unit: '', digit: 0, minData: 0, maxData: 100 }, 'liquidFill', [makeQuery('LZ', 0, 'NAME_VALUE')], '1.0.1', false, 'panel-lz', []);
        const { chartOption } = await runGeneratedCode(code, fetchByAlias({ LZ: makeNameValue(0) }), { seriesLen: 1 });
        expect(JSON.stringify(chartOption.graphic ?? '')).not.toContain('No data available');
        expect(chartOption.series[0].data).not.toBe('No-data');
    });
});

test('late series data cannot repaint a reused chart or start a stale script', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const chart = { getDom: () => root, getModel: () => ({}), getWidth: () => 600, setOption: jest.fn() };
    const pending: ((value: { json: () => unknown }) => void)[] = [];
    const fetchSeries = jest.fn(() => new Promise(resolve => pending.push(resolve)));
    const draw = (generation: number) => {
        const code = DashboardChartCodeParser({}, 'line', [makeQuery('value', 0)], '1.0.1', false, 'board-panel', [], generation);
        new Function('fetch', '_chart', '_chartOption', code)(fetchSeries, chart, { series: [{}], yAxis: [{}] });
    };
    const finish = async (index: number, value: number) => {
        pending[index]({ json: () => makeSuccess([[value, value]]) });
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    try {
        root.dataset.chartRequest = '1';
        draw(1);
        root.dataset.chartRequest = '2';
        draw(2);
        await finish(1, 3000);
        expect(chart.setOption).toHaveBeenCalledWith(expect.objectContaining({ series: [{ data: [[3000, 3000]] }] }));
        chart.setOption.mockClear();
        await finish(0, 1000);
        expect(chart.setOption).not.toHaveBeenCalled();
        draw(1);
        expect(fetchSeries).toHaveBeenCalledTimes(2);
    } finally { root.remove(); }
});

describe.each(['line', 'pie', 'gauge'])('%s preserves a query error until the next value paints', type => {
    const line = type === 'line';
    const code = DashboardChartCodeParser({ unit: '', digit: 0 }, type,
        ['BAD', 'GOOD'].map((name, i) => makeQuery(name, i, line ? 'TIME_VALUE' : 'NAME_VALUE')),
        '1.0.1', false, 'panel', [{ position: 'left', thresholds: [{ value: 1 }] }]);
    test.each(['success', 'value', 'last-error', ...(line ? ['threshold'] : [])])('%s', async failAt => {
        const { chart } = await runGeneratedCode(code, fetchByAlias({ BAD: makeFailure(), GOOD: line ? makeSuccess([[0, 42]]) : makeNameValue(42) },
            failAt === 'last-error' ? { BAD: 3 } : { GOOD: 3 }), { failAt });
        if (failAt === 'value' || failAt === 'threshold') {
            expect(chart.setOption.mock.results.some(result => result.type === 'throw' && result.value.message === failAt)).toBe(true);
        }
        const changes = chart.setOption.mock.calls.map(([next]) => next.graphic?.[0]?.$action ?? next.graphic?.[0]?.id ?? 'value');
        expect(changes.filter(change => change === 'remove')).toHaveLength(failAt === 'success' ? 1 : 0);
        if (failAt === 'success') {
            expect(changes[changes.length - 1]).toBe('remove');
            if (line) expect(changes).toContain('threshold-line-0');
        }
    });
});
