import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { useRecoilValue } from 'recoil';
import { listCatalogTables, readSchema, type CatalogTable } from '@/api/repository/catalog';
import { alignedSql, bucketRowsSql, describeSource, readAligned, readBucketRows, readSourceStats, type StudioSource } from '@/api/repository/studio';
import { listStageEntries, listStages } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { createWorkspaceDoc, listWorkspaceDocs, saveWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import type { GBoardListType } from '@/features/tabs/runtime';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { gStudioSources } from '@/recoil/stages';
import { useStages } from './stages/useStages';
import { StudioScreen } from './StudioScreen';
import { emptySetup, encodeStudio, sourceName } from './studio/studioModel';
import { changeSetup, getStudio, isStudioChanged, loadStudio, newStudio } from './studio/studioStore';

jest.mock('@/api/repository/workspaceDocs', () => ({
    ...jest.createMockFromModule<object>('@/api/repository/workspaceDocs'),
    arrangeWorkspaces: jest.requireActual('@/api/repository/workspaceDocs').arrangeWorkspaces,
}));
const mockIsAdmin = jest.fn(() => true);
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: () => mockIsAdmin() }));
jest.mock('@/api/repository/catalog', () => ({ ...jest.requireActual('@/api/repository/catalog'), listCatalogTables: jest.fn(), readSchema: jest.fn() }));
jest.mock('@/api/repository/studio', () => ({
    ...jest.requireActual('@/api/repository/studio'),
    describeSource: jest.fn(),
    readSourceStats: jest.fn(),
    readAligned: jest.fn(),
    readBucketRows: jest.fn(),
    readDifferences: jest.fn(async () => []),
}));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageEntries: jest.fn() }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: () => null }));
jest.mock('./studio/StudioCharts', () => ({ StudioCharts: () => null }));

const TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true };
const TAG = { database: TABLE.database, user: TABLE.user, table: TABLE.name, tag: 'motor', value: 'RPM' };
const LOG = { database: TABLE.database, user: TABLE.user, table: 'METER', time: '_ARRIVAL_TIME', value: 'POWER' };
const FILE = { stage: 'SYS.RAW', path: 'run/levels.csv', time: 'TIME', value: 'LEVEL' };
const stageOf = (stage: string) => ({ stage, name: stage.slice(4), owner: 'SYS', canRead: true, canWrite: false, isWritable: false, comment: '', folder: '/data', createdAt: 0 });
const DOC = { id: 'd1', name: 'daily.studio', version: 1, kind: 'analysis', updated: 0, workspace: 'default' };
const UNKNOWN: WorkspaceFailure = { ok: false, cause: 'failed', code: 'no-response', reason: 'The server did not answer.' };
const saved = (name: string, content: string) => ({ ok: true as const, data: { ...DOC, id: 'd2', name, content, changes: [] } });

const Request = () => <output data-testid="pending-sources">{useRecoilValue(gStudioSources).length}</output>;
const show = async (sources: StudioSource[] = []) => {
    let selected: GBoardListType | undefined;
    render(
        <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 28 }}>
            <TabsTestRoot initializeState={({ set }) => set(gStudioSources, sources)}>
                <StudioScreen />
                <Request />
                <TabsStateObserver onChange={({ boards, selectedTabId }) => (selected = boards.find(({ id }) => id === selectedTabId))} />
            </TabsTestRoot>
        </VirtuosoMockContext.Provider>,
    );
    await act(async () => {});
    return () => selected;
};
const click = async (id: string) => {
    await act(async () => {
        fireEvent.click(screen.getByTestId(id));
    });
};
const enterName = (value: string) => fireEvent.change(screen.getByTestId('studio-save-name'), { target: { value } });

beforeEach(() => {
    jest.resetAllMocks();
    mockIsAdmin.mockReturnValue(true);
    newStudio();
    jest.spyOn(Toast, 'error').mockReturnValue(undefined);
    jest.spyOn(Toast, 'info').mockReturnValue(undefined);
    jest.spyOn(Toast, 'success').mockReturnValue(undefined);
    jest.mocked(listWorkspaceDocs).mockResolvedValue({ ok: true, data: { docs: [DOC], workspaces: [{ id: 'default' }] } });
    jest.mocked(createWorkspaceDoc).mockImplementation(async (name, _kind, content) => saved(name, content));
    jest.mocked(listCatalogTables).mockResolvedValue([TABLE]);
    jest.mocked(readSchema).mockResolvedValue({
        tag: 'NAME',
        axis: { column: 'TIME', kind: 'time' },
        columns: [{ name: 'RPM', type: 'DOUBLE', flag: 0, role: '', meta: false, numeric: true }],
        listed: [['NAME', 5, 80, 0, 0], ['TIME', 6, 8, 1, 0], ['RPM', 20, 8, 2, 0]],
        indexes: [],
    });
    jest.mocked(describeSource).mockImplementation(async (source) => {
        const value = source.value!;
        const time = source.time ?? 'TIME';
        return {
            value, time, values: [value], times: [time], rows: 60, range: [0, 60_000],
            sql: { from: sourceName(source), where: '', t: time, v: value },
        };
    });
    jest.mocked(listStages).mockResolvedValue({ ok: true, data: [stageOf('SYS.RAW')] });
    jest.mocked(listStageEntries).mockResolvedValue({ ok: true, data: { files: [], isCut: false } });
    jest.mocked(readSourceStats).mockResolvedValue({ count: 60, first: 0, last: 60_000 });
    jest.mocked(readAligned).mockResolvedValue({ rows: [], ms: 1 });
});

afterEach(() => {
    jest.restoreAllMocks();
    newStudio();
});

it('starts empty without reading data or offering to save', async () => {
    await show();
    expect(screen.getByTestId('studio-empty-add')).toBeEnabled();
    expect(screen.queryByTestId('studio-save')).toBeNull();
    expect(describeSource).not.toHaveBeenCalled();
});

it('takes the tag, table and stage file once and opens their combined SQL', async () => {
    const sources = [TAG, LOG, FILE];
    const selected = await show(sources);
    expect(screen.getByTestId('pending-sources')).toHaveTextContent('0');
    expect(getStudio().setup.sources).toEqual(sources);
    expect(screen.getByTestId('studio-sources')).toHaveTextContent(/motor.*METER.*levels\.csv/);
    await click('studio-open-sql');
    expect(selected()).toMatchObject({ type: 'sql', code: `${alignedSql(jest.mocked(readAligned).mock.calls[0][0])};\n` });
});

it('keeps the draft and blocks every unanswered name, even with other casing or an extension', async () => {
    jest.mocked(createWorkspaceDoc).mockResolvedValueOnce(UNKNOWN).mockResolvedValueOnce(UNKNOWN);
    await show([TAG, FILE]);
    const content = encodeStudio(getStudio().setup);
    await click('studio-save');
    enterName('Report');
    await click('studio-save-confirm');
    expect(screen.getByTestId('studio-save-name')).toHaveValue('Report');
    expect(screen.getByTestId('studio-save-modal')).toHaveTextContent(i18n.t('workspace.studio.save-uncertain.error', { name: 'Report.studio' }));
    expect(listWorkspaceDocs).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
    enterName('Report 2');
    expect(screen.getByTestId('studio-save-confirm')).toBeEnabled();
    await click('studio-save-confirm');
    for (const name of [' report.STUDIO ', 'REPORT 2', 'report']) {
        enterName(name);
        expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
        expect(screen.getByText(i18n.t('workspace.studio.name-uncertain.error'))).toBeInTheDocument();
        fireEvent.keyDown(screen.getByTestId('studio-save-name'), { key: 'Enter' });
    }
    expect(createWorkspaceDoc).toHaveBeenCalledTimes(2);
    expect(getStudio().doc).toBeUndefined();
    expect(encodeStudio(getStudio().setup)).toBe(content);
    enterName('Copy');
    expect(screen.getByTestId('studio-save-confirm')).toBeEnabled();
    await click('studio-save-confirm');
    expect(createWorkspaceDoc).toHaveBeenLastCalledWith('Copy.studio', 'analysis', content, 'default', undefined);
    expect(screen.queryByTestId('studio-save-modal')).toBeNull();
    expect(getStudio()).toMatchObject({ doc: { name: 'Copy.studio' }, saved: content });
});

it('keeps a name typed during an unanswered create and only blocks the name actually sent', async () => {
    let finish!: (result: WorkspaceFailure) => void;
    jest.mocked(createWorkspaceDoc).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await show([FILE]);
    await click('studio-save');
    enterName('Original');
    await click('studio-save-confirm');
    enterName('New choice');
    await act(async () => finish(UNKNOWN));
    expect(screen.getByTestId('studio-save-name')).toHaveValue('New choice');
    expect(screen.getByTestId('studio-save-confirm')).toBeEnabled();
    enterName('original.studio');
    expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
});

it('refreshes the list after an unanswered save and offers a copy of the latest edits without retrying', async () => {
    const original = encodeStudio({ ...emptySetup(), sources: [TAG] });
    loadStudio(DOC, original);
    await show([LOG]);
    jest.mocked(listWorkspaceDocs).mockResolvedValue({ ok: true, data: { docs: [{ ...DOC, version: 2 }], workspaces: [{ id: 'default' }] } });
    jest.mocked(saveWorkspaceDoc).mockImplementationOnce(async () => {
        changeSetup({ layout: 'split' });
        return UNKNOWN;
    });
    await click('studio-save');
    expect(listWorkspaceDocs).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('document-band')).toBeInTheDocument();
    expect(getStudio()).toMatchObject({ doc: DOC, saved: original, setup: { sources: [TAG, LOG], layout: 'split' } });
    expect(isStudioChanged(getStudio())).toBe(true);
    const action = jest.mocked(Toast.error).mock.calls[0][1]!.action!;
    expect(render(<>{action.label}</>).container).toHaveTextContent('Save a copy');
    act(action.onClick);
    expect(screen.getByTestId('studio-save-name')).toHaveValue(DOC.name);
    enterName('Daily');
    expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
    enterName('Daily copy');
    await click('studio-save-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(getStudio().doc).toMatchObject({ id: 'd2', name: 'Daily copy.studio' });
    expect(JSON.parse(getStudio().saved!)).toMatchObject({ sources: [TAG, LOG], layout: 'split' });
});

it('keeps blocked names across modal close/reopen, prevents duplicate Save retries, and guards draft switching mid-save', async () => {
    jest.mocked(createWorkspaceDoc).mockResolvedValueOnce(UNKNOWN);
    await show([TAG]);
    await click('studio-save');
    enterName('Blocked');
    await click('studio-save-confirm');
    // Close modal and reopen Save on the same draft — Blocked.studio must remain blocked
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    });
    await click('studio-save');
    enterName('blocked.STUDIO');
    expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
    expect(screen.getByText(i18n.t('workspace.studio.name-uncertain.error'))).toBeInTheDocument();

    // Switching drafts while a create is in flight must not hijack the new draft
    let resolveLate!: (result: ReturnType<typeof saved>) => void;
    jest.mocked(createWorkspaceDoc).mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)));
    enterName('SlowDraft');
    await click('studio-save-confirm');
    act(() => newStudio());
    await act(async () => resolveLate(saved('SlowDraft.studio', '{}')));
    expect(getStudio().doc).toBeUndefined();

    // Clicking Save again on an existing doc whose last save got no-response opens Save-copy modal instead of retrying saveWorkspaceDoc
    const original = encodeStudio({ ...emptySetup(), sources: [TAG] });
    act(() => {
        loadStudio(DOC, original);
        changeSetup({ layout: 'split' });
    });
    jest.mocked(saveWorkspaceDoc).mockResolvedValueOnce(UNKNOWN);
    await click('studio-save');
    expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
    await click('studio-save');
    expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('studio-save-modal')).toBeInTheDocument();
    expect(screen.getByTestId('studio-save-confirm')).toBeDisabled();
});

it('settles baseline to the written version when a concurrent higher version arrives before viewOf', async () => {
    const original = encodeStudio({ ...emptySetup(), sources: [TAG] });
    loadStudio(DOC, original);
    await show([LOG]);
    const sExpectedContent = encodeStudio(getStudio().setup);
    jest.mocked(saveWorkspaceDoc).mockResolvedValueOnce({
        ok: true,
        data: { ...DOC, version: 3, content: '{"concurrent":true}', changes: [] },
    });
    await click('studio-save');
    // Written version is v2 (DOC.version + 1), NOT v3, so newer-version band warns about v3
    expect(getStudio()).toMatchObject({ doc: { id: DOC.id, version: 2 }, saved: sExpectedContent });
    expect(screen.getByTestId('document-band')).toBeInTheDocument();
});

it('cancels pending Open in tool handoff if sources are cleared before catalog resolves', async () => {
    let resolveTables!: (tables: CatalogTable[]) => void;
    jest.mocked(listCatalogTables).mockReturnValueOnce(new Promise((resolve) => (resolveTables = resolve)));
    const selected = await show([TAG]);
    const before = selected();
    await click('studio-open-in');
    await click('studio-open-dsh');
    act(() => newStudio());
    await act(async () => resolveTables([TABLE]));
    expect(selected()).toBe(before);
});

it('still offers to try again when the server explicitly refuses a save', async () => {
    loadStudio(DOC, encodeStudio({ ...emptySetup(), sources: [TAG] }));
    await show([LOG]);
    jest.mocked(saveWorkspaceDoc).mockResolvedValue({ ok: false, cause: 'failed', reason: 'disk full' });
    await click('studio-save');
    const action = jest.mocked(Toast.error).mock.calls[0][1]!.action!;
    expect(render(<>{action.label}</>).container).toHaveTextContent('Try again');
    await act(async () => action.onClick());
    expect(saveWorkspaceDoc).toHaveBeenCalledTimes(2);
});

it.each(['taz', 'dsh'])('opens %s with the first table and value column, and explains the skipped sources', async (tool) => {
    const selected = await show([FILE, TAG, { ...TAG, tag: 'pump' }, { ...TAG, value: 'TEMP' }]);
    const translate = jest.spyOn(i18n, 't');
    await click('studio-open-in');
    await click(`studio-open-${tool}`);
    expect(readSchema).toHaveBeenCalledWith(TABLE);
    expect(selected()?.type).toBe(tool);
    const { range: [start, end] } = jest.mocked(readAligned).mock.calls[0][0];
    const sInclusiveEnd = Math.max(start, end - 1);
    if (tool === 'dsh') {
        expect(selected()?.dashboard.timeRange).toMatchObject({ start, end: sInclusiveEnd });
        expect(selected()?.dashboard.panels[0].blockList).toMatchObject([{ tag: 'motor', value: 'RPM' }, { tag: 'pump', value: 'RPM' }]);
    } else {
        expect(selected()?.panels[0].query.tagSet).toMatchObject([{ sourceTagName: 'motor' }, { sourceTagName: 'pump' }]);
        expect(selected()?.boardTimeRange).toEqual({ start: new Date(start).toISOString(), end: new Date(sInclusiveEnd).toISOString() });
    }
    expect(Toast.info).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledWith('workspace.studio.open-partial.message', {
        included: expect.stringMatching(/motor.*RPM.*pump/),
        skipped: expect.stringMatching(/levels\.csv.*TEMP/),
    });
});

it('disables tag tools for ordinary tables and files alone', async () => {
    await show([LOG, FILE]);
    expect(screen.getByTestId('studio-open-in')).toBeDisabled();
    expect(screen.getByTestId('studio-open-sql')).toBeEnabled();
});

it('uses studio order, keeps a second tag table separate and leaves the analysis unchanged', async () => {
    const other = { ...TAG, database: 'MOUNTED', tag: 'other' };
    jest.mocked(listCatalogTables).mockResolvedValue([{ ...TABLE, database: other.database, id: '8' }, TABLE]);
    const selected = await show([TAG, other, LOG]);
    const before = getStudio();
    await click('studio-open-in');
    await click('studio-open-dsh');
    expect(readSchema).toHaveBeenCalledWith(TABLE);
    expect(selected()?.dashboard.panels[0].blockList).toMatchObject([{ tag: TAG.tag }]);
    expect(Toast.info).toHaveBeenCalledTimes(1);
    expect(getStudio()).toBe(before);
});

it('reports a failed catalog read without opening a tool', async () => {
    const selected = await show([TAG]);
    const before = selected();
    jest.mocked(readSchema).mockRejectedValueOnce(new Error('unavailable'));
    await click('studio-open-in');
    await click('studio-open-taz');
    expect(Toast.error).toHaveBeenCalledTimes(1);
    expect(selected()).toBe(before);
});

it('adds another value column from SourceTable, removes by index, and opens bucket drilldown SQL from StudioResult', async () => {
    const sTagSql = { from: 'MACHBASEDB.SYS.VIB', where: "NAME = 'motor'", t: 'TIME', v: 'RPM' };
    const sDrillSql = bucketRowsSql(sTagSql, [0, 1000]);
    jest.mocked(describeSource).mockImplementation(async (source) => {
        const value = source.value ?? 'RPM';
        return {
            value,
            time: 'TIME',
            values: ['RPM', 'TEMP'],
            times: ['TIME'],
            rows: 60,
            range: [0, 60_000],
            sql: { from: 'MACHBASEDB.SYS.VIB', where: "NAME = 'motor'", t: 'TIME', v: value },
        };
    });
    jest.mocked(readAligned).mockResolvedValue({
        rows: [{ at: 0, values: [{ average: 1, min: 1, max: 1, count: 1, rawAverage: '1', rawMin: '1', rawMax: '1' }] }],
        ms: 1,
    });
    jest.mocked(readBucketRows).mockResolvedValue({
        rows: [{ at: 1000, timeNs: '1000000000', value: 1, raw: '1' }],
        truncated: false,
        sql: sDrillSql,
        ms: 2,
    });
    const selected = await show([TAG]);
    await click('studio-add-column');
    await click('studio-add-column-0-TEMP');
    expect(getStudio().setup.sources).toEqual([TAG, { ...TAG, value: 'TEMP' }]);
    await click('studio-source-1-remove');
    expect(getStudio().setup.sources).toEqual([TAG]);
    // Switch to Table tab, click the interval row, inspect raw rows, and open its SQL in an editor tab
    await click('studio-tab-table');
    const sCells = screen.getAllByText('1');
    await act(async () => {
        fireEvent.click(sCells[sCells.length - 1].closest('tr')!);
    });
    await click('studio-drill-load');
    expect(readBucketRows).toHaveBeenCalledWith(sTagSql, [0, 1000], 200, expect.any(AbortSignal));
    await click('studio-drill-sql');
    expect(selected()).toMatchObject({ type: 'sql', code: `${sDrillSql};\n` });
});

describe('a file whose stage is gone', () => {
    const answerOf = () => jest.mocked(describeSource).getMockImplementation()!;
    const refuse = (aReason: string) => {
        const sAnswer = answerOf();
        jest.mocked(describeSource).mockImplementation(async (aSource, ...aRest) => {
            if ('stage' in aSource) throw new StatementError(aReason);
            return sAnswer(aSource, ...aRest);
        });
    };

    it('keeps its row without numbers, and says under the sources that the stage is not there', async () => {
        refuse('READ failed');
        jest.mocked(listStages).mockResolvedValue({ ok: true, data: [stageOf('SYS.LAB')] });
        await show([TAG, FILE]);
        expect(await screen.findByText(/There is no .*RAW stage/)).toBeInTheDocument();
        expect(screen.getByText(/Take out levels\.csv/)).toBeInTheDocument();
        const row = screen.getByTestId('studio-source-1');
        expect(row).toHaveTextContent(/LEVEL.*TIME.*–.*–.*–.*–/);
        expect(row).not.toHaveTextContent('READ failed');
        expect(screen.getByTestId('studio-source-0')).toHaveTextContent('RPM');
        expect(screen.getByTestId('studio-open-sql')).toBeDisabled();
        expect(getStudio().setup.sources).toHaveLength(2);
        await click('studio-gone-add');
        expect(screen.getByTestId('studio-add-modal')).toBeInTheDocument();
    });

    it('says what the server did when the stage is still there', async () => {
        refuse('CORRUPT_DATA');
        await show([TAG, FILE]);
        expect(within(screen.getByTestId('studio-source-1')).getByTitle(/CORRUPT_DATA/)).toHaveTextContent('Check that the file is still on the server');
        expect(screen.queryByText(/There is no .*RAW stage/)).toBeNull();
        expect(screen.getByTestId('studio-open-sql')).toBeEnabled();
    });

    it('is not said of a stage of another account, which may only not be readable any more', async () => {
        mockIsAdmin.mockReturnValue(false);
        refuse('ACCESS_DENIED');
        jest.mocked(listStages).mockResolvedValue({ ok: true, data: [] });
        await show([TAG, FILE]);
        expect(within(screen.getByTestId('studio-source-1')).getByTitle(/ACCESS_DENIED/)).toBeInTheDocument();
        expect(screen.queryByText(/There is no .*RAW stage/)).toBeNull();
        mockIsAdmin.mockReturnValue(true);
    });

    it('is read again when asked, once the stage is there again', async () => {
        const sAnswer = answerOf();
        refuse('READ failed');
        jest.mocked(listStages).mockResolvedValue({ ok: true, data: [] });
        await show([TAG, FILE]);
        expect(await screen.findByText(/There is no .*RAW stage/)).toBeInTheDocument();
        jest.mocked(describeSource).mockImplementation(sAnswer);
        jest.mocked(listStages).mockResolvedValue({ ok: true, data: [stageOf('SYS.RAW')] });
        await click('studio-gone-retry');
        await waitFor(() => expect(screen.queryByText(/There is no .*RAW stage/)).toBeNull());
        expect(screen.getByTestId('studio-open-sql')).toBeEnabled();
    });

    it('is noticed when the stage is dropped while the studio has read it', async () => {
        let forget: (aStage: string) => void = () => {};
        const Drop = () => {
            const stages = useStages();
            forget = stages.forget;
            return <button onClick={() => void stages.reload()}>list</button>;
        };
        render(
            <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 28 }}>
                <TabsTestRoot initializeState={({ set }) => set(gStudioSources, [TAG, FILE])}>
                    <StudioScreen />
                    <Drop />
                </TabsTestRoot>
            </VirtuosoMockContext.Provider>,
        );
        await act(async () => {
            fireEvent.click(screen.getByText('list'));
        });
        expect(screen.getByTestId('studio-open-sql')).toBeEnabled();
        refuse('READ failed');
        jest.mocked(listStages).mockResolvedValue({ ok: true, data: [] });
        await act(async () => forget('SYS.RAW'));
        expect(await screen.findByText(/There is no .*RAW stage/)).toBeInTheDocument();
        expect(screen.getByTestId('studio-open-sql')).toBeDisabled();
    });
});
