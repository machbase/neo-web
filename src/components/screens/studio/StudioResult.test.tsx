import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { bucketRowsSql, DRILL_LIMIT, readBucketRows, type BucketRowsResult, type StudioSource } from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { formatDateTime } from '../catalog/catalogModel';
import { DataGrid } from '../catalog/DataGrid';
import { SeriesChart } from '../catalog/SeriesChart';
import { GRID } from '../catalog/seriesOption';
import { StudioPreview } from './StudioPreview';
import { StudioResult, type StudioResultProps } from './StudioResult';
import { emptySetup } from './studioModel';
import * as studioDataHook from './useStudioData';
import type { StudioView } from './useStudioData';

jest.mock('@/components/chart/EChart', () => ({ EChart: () => null }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: () => null }));
jest.mock('@/api/repository/studio', () => ({ ...jest.requireActual('@/api/repository/studio'), readBucketRows: jest.fn() }));

const read = jest.mocked(readBucketRows);
const START = 1_700_000_000_000;
const RANGE = [START, START + 2000] as const;
const BIG = '9007199254740993';
const BIG_TEXT = '9,007,199,254,740,993';
const sources: StudioSource[] = ['A', 'gone', 'B', 'C'].map((value) => ({ user: 'SYS', database: 'MACHBASEDB', table: 'Meter', value, time: 'T' }));
const available = [0, 2, 3].map((at) => {
    const source = sources[at];
    const value = source.value!;
    const info = {
        value,
        time: 'T',
        values: ['A', 'B', 'C'],
        times: ['T'],
        range: RANGE,
        sql: { from: 'Meter', t: 'T', v: value, where: '' },
        unit: at === 3 ? undefined : 'V',
    };
    return { source, at, info };
});
const stat = (rawAverage: string, rawMax = rawAverage) => ({
    average: Number(rawAverage),
    min: 0,
    max: Number(rawMax),
    count: 42,
    rawAverage,
    rawMin: '0',
    rawMax,
});
const view: StudioView = {
    sources: available,
    range: RANGE,
    step: 1000,
    auto: 1000,
    choices: [1000],
    ms: 1,
    sql: 'SELECT ...',
    rows: [
        { at: START, values: [stat('1', '5'), stat('1.0000004', '2'), undefined] },
        { at: START + 1000, values: [stat('0.0000004'), undefined, stat(BIG)] },
    ],
    diff: { base: 1, targets: [0, 2], metric: 'avg' },
    difference: { fine: [], step: 1000 },
};

const props = (tab: StudioResultProps['tab'] = 'chart', data = view): StudioResultProps => ({
    setup: { ...emptySetup(), sources },
    tab,
    tabs: null,
    onChange: jest.fn(),
    onZoom: jest.fn(),
    onAdd: jest.fn(),
    onOpenSql: jest.fn(),
    data: {
        described: [],
        base: 0,
        isReading: false,
        filled: available,
        shared: { range: RANGE, whole: RANGE, endsBy: 0 },
        view: { data, loading: false, reload: jest.fn(), error: undefined },
        cancel: jest.fn(),
        cancelled: false,
        refresh: jest.fn(),
        allow: jest.fn(),
        cost: undefined,
        retry: jest.fn(),
    },
});
const result = (aProps: StudioResultProps) => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 28 }}>
        <StudioResult {...aProps} />
    </VirtuosoMockContext.Provider>
);
const id = (aId: string) => screen.getByTestId('studio-' + aId);
const click = (aId: string) => fireEvent.click(id(aId));
const choose = async (aId: string, value: string) => {
    click(aId);
    fireEvent.click(await screen.findByTestId('option-' + value));
};

beforeEach(() => read.mockReset());

it('keeps unselectable catalog rows and click behavior when no selection handlers are provided', async () => {
    const pick = jest.fn();
    render(
        <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 28 }}>
            <DataGrid columns={['Name']} types={['string']} schema={[]} rows={[['Meter']]} />
            <SeriesChart axis="time" range={RANGE} series={[]} onPick={pick} />
        </VirtuosoMockContext.Provider>,
    );
    const row = (await screen.findByText('Meter')).closest('tr')!;
    expect(row).not.toHaveAttribute('tabindex');
    expect(row).not.toHaveAttribute('aria-selected');
    const plot = screen.getByTestId('catalog-chart');
    Object.defineProperty(plot, 'clientWidth', { value: 400 });
    plot.getBoundingClientRect = () => ({ left: 0, width: 400 }) as DOMRect;
    plot.setPointerCapture = jest.fn();
    fireEvent(plot, new MouseEvent('pointerdown', { bubbles: true, clientX: 100 }));
    fireEvent(plot, new MouseEvent('pointerup', { bubbles: true, clientX: 100 }));
    expect(pick).not.toHaveBeenCalled();
});

it('keeps the missing policy available when dropping gaps leaves no common period', async () => {
    const p = props();
    p.setup.missing = 'drop';
    p.data.shared = { endsBy: 0 };
    p.data.view.data = undefined;
    render(result(p));
    click('missing');
    fireEvent.click(await screen.findByTestId('option-all'));
    expect(p.onChange).toHaveBeenCalledWith({ missing: 'all' });
});

it.each(['all', 'drop', 'keep'] as const)('changes the missing intervals policy to %s', async (missing) => {
    const p = props();
    p.setup.missing = missing === 'all' ? 'keep' : 'all';
    render(result(p));
    click('missing');
    fireEvent.click(await screen.findByTestId('option-' + missing));
    expect(p.onChange).toHaveBeenCalledWith({ missing });
});

it('chooses each layout, names the columns and labels mixed units only beside the matching values', () => {
    const p = props();
    const { rerender } = render(result(p));
    for (const layout of ['auto', 'single', 'split'] as const) {
        click('layout-' + layout);
        expect(p.onChange).toHaveBeenLastCalledWith({ layout });
        rerender(result({ ...p, setup: { ...p.setup, layout } }));
        expect(id('layout-' + layout)).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getAllByTestId('catalog-chart')).toHaveLength(layout === 'split' ? 4 : 2);
    }
    rerender(result(p));
    const values = within(screen.getByRole('region', { name: 'Values' }));
    expect(values.getByText('Meter · A', { selector: 'li span' }).parentElement).toHaveTextContent('0.0000004 V');
    expect(values.getByText('Meter · C', { selector: 'li span' }).parentElement).toHaveTextContent(BIG_TEXT);
    expect(values.getByText('Meter · C', { selector: 'li span' }).parentElement).not.toHaveTextContent(' V');
    expect(id('difference')).toHaveTextContent('−0.0000004');
    expect(id('largest')).toHaveTextContent('−0.0000004');
});

it('tells the last value of a source that ends before the others, and none only for one without any', () => {
    const p = props('chart', { ...view, rows: view.rows.map(({ at, values }) => ({ at, values: [values[0], values[1], undefined] })) });
    render(result(p));
    const values = within(screen.getByRole('region', { name: 'Values' }));
    const told = (aName: string) => values.getByText(aName, { selector: 'li span' }).parentElement;
    expect(told('Meter · B')).toHaveTextContent('1.00 V');
    expect(told('Meter · C')).toHaveTextContent('–');
});

it('maps the baseline diff back to setup positions, skipping a failed source', async () => {
    const p = props();
    render(result(p));
    await choose('diff-base', '2');
    await choose('diff-base', '0');
    await choose('diff-metric', 'max');
    expect(jest.mocked(p.onChange).mock.calls.map(([part]) => part.diff)).toEqual([
        { base: 3, metric: 'avg' },
        { base: 0, metric: 'avg' },
        { base: 2, metric: 'max' },
    ]);
});

it('keeps a conflicting baseline visible so the base source can be changed', async () => {
    const blocked = available.map((s, i) => (i === 2 ? { ...s, info: { ...s.info, unit: 'A' } } : s));
    const p = props('chart', { ...view, sources: blocked, diff: undefined, difference: undefined, diffBlocked: true });
    p.setup.diff = { base: 3, metric: 'max' };
    render(result(p));
    expect(within(id('difference')).getByRole('note')).toBeVisible();
    expect(within(id('difference')).queryByTestId('catalog-chart')).toBeNull();
    expect(id('diff-base')).toHaveTextContent('Meter · C');
    expect(id('diff-metric')).toHaveTextContent('Maximum');
    await choose('diff-base', '0');
    expect(p.onChange).toHaveBeenCalledWith({ diff: { base: 0, metric: 'max' } });
});

it('keeps the integer difference exact and displays no shared unit for a unitless source', async () => {
    const p = props('table', {
        ...view,
        diff: { base: 0, targets: [2], metric: 'max' },
        rows: [{ at: START, values: [stat('0'), undefined, stat(BIG)] }],
    });
    const { rerender } = render(result(p));
    const cells = await screen.findAllByText(BIG_TEXT);
    expect(cells).toHaveLength(2);
    fireEvent.keyDown(cells[1].closest('tr')!, { key: 'Enter' });
    expect(within(id('detail')).getByText('Meter · C (Maximum) − Meter · A (Maximum) = ' + BIG_TEXT)).toBeVisible();
    rerender(result({ ...p, tab: 'chart' }));
    expect(within(id('difference')).getByText('+' + BIG_TEXT)).toBeVisible();
});

it.each([true, false])('cancels the request and offers to run again (first read %s)', (first) => {
    const p = props();
    if (first) p.data.view.data = undefined;
    p.data.view.loading = true;
    const { rerender } = render(result(p));
    click('cancel');
    expect(p.data.cancel).toHaveBeenCalledTimes(1);
    rerender(result({ ...p, data: { ...p.data, view: { ...p.data.view, loading: false }, cancelled: true } }));
    expect(id('cancelled')).toBeVisible();
    expect(screen.queryByTestId('studio-cancel')).toBeNull();
    expect(screen.queryByText('Reading the sources…')).toBeNull();
    if (!first) expect(id('charts')).toBeVisible();
    click('retry-cancelled');
    expect(p.data.refresh).toHaveBeenCalledTimes(1);
});

it('shows exact cells and interval evidence, then reads the requested raw rows and opens their SQL', async () => {
    const p = props('table');
    const sql = bucketRowsSql(available[0].info.sql, [START, START + 1000]);
    const rows = Array.from({ length: DRILL_LIMIT }, (_, i) => ({
        timeNs: String(BigInt(START + i) * 1000000n + 123n),
        at: START + i,
        value: i ? 4e-7 : Number(BIG),
        raw: i ? '0.0000004' : BIG,
    }));
    read.mockResolvedValue({ rows, truncated: true, sql, ms: 2 });
    render(result(p));
    const grid = within(id('rows'));
    const row = (await grid.findByText('−0.0000004')).closest('tr')!;
    expect(grid.getByText('Meter · B')).toBeVisible();
    expect(grid.getByText(BIG_TEXT)).toBeVisible();
    expect(grid.getByText('0.0000004')).toBeVisible();
    // as short as the others of its column, and in full under the pointer
    expect(within(row).getByTitle('1.0000004')).toHaveTextContent('1.00');
    expect(row).toHaveTextContent('–');
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-selected', 'true');
    expect(id('detail')).toHaveTextContent(`[${formatDateTime(START)}, ${formatDateTime(START + 1000)})`);
    expect(id('detail')).toHaveTextContent('Meter · A (Average) − Meter · B (Average) = −0.0000004 V');
    expect(id('detail')).toHaveTextContent('1.0000004');
    expect(id('detail')).toHaveTextContent('42');
    expect(id('detail')).toHaveTextContent('—');
    expect(id('detail')).toHaveTextContent('5');
    expect(screen.queryByTestId('studio-drill-source-2')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    click('drill-load');
    expect(read).toHaveBeenCalledWith(available[0].info.sql, [START, START + 1000], 200, expect.any(AbortSignal));
    const raw = await screen.findByTestId('studio-drill-rows');
    expect(raw).toHaveTextContent('.000000123');
    expect(raw).toHaveTextContent(BIG);
    expect(raw).toHaveTextContent('0.0000004');
    expect(id('drill-truncated')).toBeVisible();
    click('drill-sql');
    expect(p.onOpenSql).toHaveBeenCalledWith(sql);
    click('detail-close');
    expect(screen.queryByTestId('studio-detail')).toBeNull();
});

it('aborts stale reads on source and bucket changes, explicit cancellation and close, and retries errors', async () => {
    let done!: (result: BucketRowsResult) => void;
    read.mockImplementation(
        () =>
            new Promise((resolve) => {
                done = resolve;
            }),
    );
    render(result(props('table')));
    fireEvent.click(await screen.findByText('−0.0000004'));
    click('drill-load');
    click('drill-source-1');
    expect(read.mock.calls[0][3]?.aborted).toBe(true);
    await act(async () => done({ rows: [], truncated: false, ms: 1, sql: 'stale' }));
    expect(screen.queryByTestId('studio-drill-sql')).toBeNull();
    read.mockRejectedValueOnce(new StatementError('No access'));
    click('drill-load');
    expect(read.mock.calls[1][0]).toBe(available[1].info.sql);
    expect(await screen.findByRole('alert')).toHaveTextContent('No access');
    click('drill-retry');
    click('drill-cancel');
    expect(read.mock.calls[2][3]?.aborted).toBe(true);
    click('drill-load');
    fireEvent.click(within(id('rows')).getByText(BIG_TEXT));
    expect(read.mock.calls[3][3]?.aborted).toBe(true);
    expect(id('detail')).not.toHaveTextContent(' = ');
    click('drill-load');
    click('detail-close');
    expect(read.mock.calls[4][3]?.aborted).toBe(true);
});

it('selects the nearest bucket on either plot, preserves drag zoom and clears selection when the view changes', () => {
    const p = props('chart', { ...view, diff: { base: 0, targets: [1, 2], metric: 'max' } });
    const { rerender } = render(result(p));
    const move = (i: number, from: number, to: number) => {
        const plot = screen.getAllByTestId('catalog-chart')[i];
        const width = GRID.left + 200 + GRID.right;
        Object.defineProperty(plot, 'clientWidth', { value: width, configurable: true });
        plot.getBoundingClientRect = () => ({ left: 0, width }) as DOMRect;
        plot.setPointerCapture = jest.fn();
        const point = (type: string, x: number) => fireEvent(plot, new MouseEvent(type, { bubbles: true, clientX: GRID.left + x }));
        point('pointerdown', from);
        point('pointermove', to);
        point('pointerup', to);
    };
    move(0, 30, 36);
    expect(p.onZoom).toHaveBeenCalledWith([START + 300, START + 360]);
    expect(screen.queryByTestId('studio-detail')).toBeNull();
    move(1, 48, 53);
    expect(id('detail')).toHaveTextContent('Meter · B (Maximum) − Meter · A (Maximum) = −3 V');
    move(0, 54, 54);
    expect(id('detail')).toHaveTextContent(BIG_TEXT);
    expect(p.onZoom).toHaveBeenCalledTimes(1);
    for (const change of [{ range: [START, START + 3000] as const }, { step: 500 }, { rows: view.rows.slice(0, 1) }]) {
        rerender(result(props('chart', { ...view, ...change })));
        expect(screen.queryByTestId('studio-detail')).toBeNull();
        rerender(result(p));
        expect(screen.queryByTestId('studio-detail')).toBeNull();
        move(0, 100, 100);
    }
});

it('clamps partial-bucket drilldown to queried range, resets drilldown on runId change, and uses coarse step when fine is empty', async () => {
    const sPartialStart = START + 250;
    const sPartialEnd = START + 1750;
    const sPartialView: StudioView = {
        ...view,
        range: [sPartialStart, sPartialEnd],
        queryRanges: [
            [sPartialStart, sPartialEnd],
            [sPartialStart, sPartialEnd],
            [sPartialStart, sPartialEnd],
        ],
        runId: 1,
        step: 1000,
        difference: { fine: [], step: 60_000 },
    };
    read.mockResolvedValue({ rows: [{ at: sPartialStart, timeNs: String(BigInt(sPartialStart) * 1_000_000n), value: 1, raw: '1' }], truncated: false, sql: 'SELECT 1', ms: 1 });
    const { rerender } = render(result(props('table', sPartialView)));
    fireEvent.click(await screen.findByText('−0.0000004'));
    click('drill-load');
    expect(read).toHaveBeenCalledWith(available[0].info.sql, [sPartialStart, START + 1000], 200, expect.any(AbortSignal));
    expect(await screen.findByTestId('studio-drill-rows')).toBeVisible();
    // Updating runId resets stale raw rows even for the exact same bucket timestamp
    rerender(result(props('table', { ...sPartialView, runId: 2 })));
    expect(screen.queryByTestId('studio-drill-rows')).toBeNull();
    expect(id('drill-load')).toBeVisible();

    // When fine is empty, largest-diff badge uses view.step (1s), NOT difference.step (1 minute)
    rerender(result(props('chart', sPartialView)));
    expect(id('largest')).not.toHaveTextContent('1 minute');

    // SQL tab fine-SQL heading uses max wording when metric is max
    rerender(result(props('sql', { ...view, diff: { base: 0, targets: [1], metric: 'max' }, difference: { fine: [], step: 60_000 }, fineSql: 'SELECT 1' })));
    expect(id('sql')).toHaveTextContent(/maximum/i);
});

it('preserves millisecond drag zoom on SeriesChart and shows no-values in StudioPreview when an empty column is previewed alone', () => {
    const pick = jest.fn();
    const sMsRange = [START, START + 20] as const;
    render(<SeriesChart axis="time" range={sMsRange} series={[]} onPick={pick} />);
    const plot = screen.getByTestId('catalog-chart');
    const width = GRID.left + 200 + GRID.right;
    Object.defineProperty(plot, 'clientWidth', { value: width, configurable: true });
    plot.getBoundingClientRect = () => ({ left: 0, width }) as DOMRect;
    plot.setPointerCapture = jest.fn();
    fireEvent(plot, new MouseEvent('pointerdown', { bubbles: true, clientX: GRID.left + 10 }));
    fireEvent(plot, new MouseEvent('pointermove', { bubbles: true, clientX: GRID.left + 40 }));
    fireEvent(plot, new MouseEvent('pointerup', { bubbles: true, clientX: GRID.left + 40 }));
    expect(pick).toHaveBeenCalledWith([START + 1, START + 4]);

    const sSpy = jest.spyOn(studioDataHook, 'useStudioData').mockReturnValue({
        ...props().data,
        described: [{ loading: false, info: available[0].info, error: undefined, stats: undefined }, { loading: false, info: { ...available[1].info, range: undefined }, error: undefined, stats: undefined }],
        view: { data: { ...view, sources: [available[0]] }, loading: false, reload: jest.fn(), error: undefined },
    });
    render(<StudioPreview setup={{ ...emptySetup(), sources: [sources[0], sources[2]] }} only={sources[2]} />);
    expect(screen.getByTestId('studio-preview')).toHaveTextContent(/no values/i);
    expect(screen.getByTestId('studio-preview')).not.toHaveTextContent(/reading/i);
    sSpy.mockRestore();
});

it('renders multi-source baseline differences in chart, table and detail', async () => {
    const sBaselineView: StudioView = {
        ...view,
        rows: [{ at: START, values: [stat('10'), stat('12'), stat('7')] }],
        diff: { base: 0, targets: [1, 2], metric: 'avg' },
        difference: {
            fine: [],
            series: [
                { left: 1, right: 0, fine: [] },
                { left: 2, right: 0, fine: [] },
            ],
            step: 1000,
        },
    };
    const p = props('chart', sBaselineView);
    const { rerender } = render(result(p));
    expect(id('diff-base')).toHaveTextContent('Meter · A');
    expect(id('difference')).toHaveTextContent('+2');
    expect(id('difference')).toHaveTextContent('−3');
    // Largest marker identifies the further target (Meter · C at −3)
    expect(id('largest')).toHaveTextContent('Meter · C −3');

    // Change base to index 1 (setup index 2) via Dropdown
    await choose('diff-base', '1');
    expect(p.onChange).toHaveBeenLastCalledWith({ diff: { base: 2, metric: 'avg' } });

    // Partial unit conflict note lists skipped sources while keeping compatible targets drawn
    rerender(result(props('chart', { ...sBaselineView, diff: { base: 0, targets: [1], metric: 'avg' }, diffSkipped: [2] })));
    expect(id('diff-skipped')).toHaveTextContent('Meter · C');

    // Table tab shows one difference column per baseline target and detail lists both equations
    rerender(result(props('table', sBaselineView)));
    const grid = within(id('rows'));
    expect(grid.getByText('Meter · B − Meter · A')).toBeVisible();
    expect(grid.getByText('Meter · C − Meter · A')).toBeVisible();
    fireEvent.click(await grid.findByText('−3'));
    expect(id('detail')).toHaveTextContent('Meter · B (Average) − Meter · A (Average) = 2 V');
    expect(id('detail')).toHaveTextContent('Meter · C (Average) − Meter · A (Average) = −3');
});

it('keeps chart and table frames, tabs, and period bar intact when no data exists in the selected period', () => {
    // 1) Out-of-range custom period (!shared.range)
    const sOut = props('chart');
    sOut.setup.period = [START + 10_000, START + 20_000];
    sOut.data.shared = { whole: RANGE, range: undefined, endsBy: 0 };
    sOut.data.view.data = undefined;
    const { rerender } = render(result(sOut));
    expect(id('charts')).toBeVisible();
    expect(id('empty-overlay')).toBeVisible();
    expect(screen.getByTestId('catalog-period-1h')).toBeVisible();
    expect(id('show-common')).toBeVisible();

    // 2) Query returned 0 rows in chart tab
    const sEmptyRows = props('chart', { ...view, rows: [] });
    rerender(result(sEmptyRows));
    expect(id('charts')).toBeVisible();
    expect(id('difference')).toBeVisible();
    expect(id('empty-overlay')).toBeVisible();

    // 3) Query returned 0 rows in table tab keeps grid headers and footer
    rerender(result(props('table', { ...view, rows: [] })));
    expect(id('rows')).toBeVisible();
    expect(id('empty-overlay')).toBeVisible();
    expect(id('rows')).toHaveTextContent('0 rows');
});
