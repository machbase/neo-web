// The dashboard panel "Save" (to .tql) judged "already exists" from the `?filter=*.tql` listing (server filter is
// case-sensitive) and asked with window.confirm. With extensions compared case-insensitively `X.TQL` is valid,
// but an existing `X.TQL` never shows in the filtered list → overwritten without a question (issue-1544 r10).

import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { gFileTree } from '@/recoil/fileTree';
import { exitTabSession, SessionExitReason, useTabRuntimeCommands, useTabBoards, useReadTabsTransaction } from '@/features/tabs/runtime';
import { TabsTestRoot, TabsStateObserver } from '@/features/tabs/runtime/testUtils';
import { SaveDashboardModal } from './SaveDashboardModal';
import { getFileList, postFileList } from '@/api/repository/api';
import { queueFileWrite } from '@/api/repository/fileWriteQueue';
import { getFiles } from '@/api/repository/fileTree';
import { DashboardChartOptionParser } from '@/utils/DashboardChartOptionParser';

jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(),
    postFileList: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
    deleteFile: jest.fn(),
}));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn() }));
jest.mock('@/utils/DashboardQueryParser', () => ({
    ...jest.requireActual('@/utils/DashboardQueryParser'),

    parseDashboardSeries: jest.fn(() => ({ slots: [{ origin: { kind: 'block', index: 0 }, visible: true, query: { sql: 'SELECT 1' }, alias: { name: 'first', useQuery: true } }], injection: '' } as any)),
    SqlResDataType: jest.fn(() => 'TIME_VALUE'),
}));
jest.mock('@/utils/DashboardChartOptionParser', () => ({ DashboardChartOptionParser: jest.fn(() => ({})) }));
jest.mock('@/utils/DashboardChartCodeParser', () => ({ DashboardChartCodeParser: jest.fn(() => '') }));
jest.mock('@/utils/eChartHelper', () => ({ chartTypeConverter: jest.fn(() => 'line') }));

const PANEL = { title: 'X', w: 10, h: 10, type: 'Line', blockList: [{}], transformBlockList: [], xAxisOptions: [], yAxisOptions: [], chartOptions: {}, theme: 'dark', isAxisInterval: false, plg: '', useCustomTime: false };

const dashboard = { id: 'd', name: 'owner.dsh', type: 'dsh', path: '/', dashboard: { panels: [PANEL] } };
const renderSave = () =>
    render(
        <TabsTestRoot initialBoards={[dashboard] as any} initialSelectedTab={dashboard.id}>
            <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />
        </TabsTestRoot>
    );

const typeAndSave = async (aName: string) => {
    fireEvent.change(await screen.findByDisplayValue('X.tql'), { target: { value: aName } });
    await act(async () => {
        fireEvent.click(screen.getByText('OK'));
    });
};

describe('SaveDashboardModal — shared overwrite check', () => {
    let sConfirmSpy: jest.SpyInstance;
    beforeEach(() => {
        jest.clearAllMocks();
        (getFileList as jest.Mock).mockResolvedValue({ success: true, data: { children: [] } });
        (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [{ name: 'X.TQL', isDir: false }] } });
        (postFileList as jest.Mock).mockResolvedValue({ success: true });
        sConfirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    });
    afterEach(() => sConfirmSpy.mockRestore());

    it('asks (ConfirmModal) for an existing X.TQL missing from the filtered list; cancel → 0 POST', async () => {
        renderSave();
        await typeAndSave('X.TQL');

        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        expect(getFiles).toHaveBeenCalledWith('/');
        expect(postFileList).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('cancel'));
        });
        await waitFor(() => expect(screen.queryByTestId('file-overwrite-dialog')).toBeNull());
        expect(postFileList).not.toHaveBeenCalled();
        expect(sConfirmSpy).not.toHaveBeenCalled();
    });

    it('POSTs once after OK', async () => {
        renderSave();
        await typeAndSave('X.TQL');
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect((postFileList as jest.Mock).mock.calls[0][2]).toBe('X.TQL');
    });

    it('a case-only different name (x.tql) asks too, naming the existing X.TQL (r12)', async () => {
        renderSave();
        await typeAndSave('x.tql');
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        expect(sDialog).toHaveTextContent("A file named 'X.TQL' already exists.");
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('A.TQL enables the save button (the caller goes through validateName)', async () => {
        renderSave();
        fireEvent.change(await screen.findByDisplayValue('X.tql'), { target: { value: 'A.TQL' } });
        expect(screen.getByText('OK').closest('button')).not.toBeDisabled();
        fireEvent.change(screen.getByDisplayValue('A.TQL'), { target: { value: 'A.SQL' } });
        expect(screen.getByText('OK').closest('button')).toBeDisabled();
    });

    it('a failed lookup saves nothing and shows the reason inside the dialog (r13)', async () => {
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'lookup failed' } });
        renderSave();
        await typeAndSave('fresh.tql');
        expect(await screen.findByTestId('save-dashboard-error')).toHaveTextContent('lookup failed');
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('r20 M1: x.tql typed over X.TQL → POST uses the TYPED x.tql; the tab open on X.TQL (confirmed) gets the new content and the typed name', async () => {
        const sOnFile = { id: 'a', name: 'X.TQL', path: '/', type: 'tql', code: 'old', savedCode: 'old' };
        const sCurrentDash = { id: 'd', name: 'board.dsh', path: '/', type: 'dsh', code: '' };
        let sBoards: any[] = [];
        render(
            <TabsTestRoot initialBoards={[sCurrentDash, sOnFile] as any} initialSelectedTab="d">
                <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />
                <TabsStateObserver onChange={({ boards }) => { sBoards = boards; }} />
            </TabsTestRoot>
        );
        await typeAndSave('x.tql');
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect((postFileList as jest.Mock).mock.calls[0][2]).toBe('x.tql');
        const sPosted = (postFileList as jest.Mock).mock.calls[0][0];
        // .tql export: the tab on the target file is updated (not closed), the dashboard tab untouched
        await waitFor(() => expect(sBoards.find((aB) => aB.id === 'a')).toMatchObject({ name: 'x.tql', code: sPosted, savedCode: sPosted }));
        expect(sBoards.map((aB) => aB.id)).toEqual(['d', 'a']);
        expect(sBoards.find((aB) => aB.id === 'd')).toEqual(sCurrentDash);
    });

    it('after an overwrite only the tab of the same name AND path is updated', async () => {
        const sSame = { id: 'a', name: 'X.TQL', path: '/', type: 'tql', code: 'old' };
        const sOther = { id: 'b', name: 'X.TQL', path: '/other/', type: 'tql', code: 'other' };
        let sBoards: any[] = [];
        render(
            <TabsTestRoot initialBoards={[dashboard, sSame, sOther] as any} initialSelectedTab="d">
                <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />
                <TabsStateObserver onChange={({ boards }) => { sBoards = boards; }} />
            </TabsTestRoot>
        );
        await typeAndSave('X.TQL');
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(sBoards.find((aB) => aB.id === 'a').code).not.toBe('old'));
        expect(sBoards.find((aB) => aB.id === 'b')).toMatchObject({ code: 'other', path: '/other/' });
    });

    it.each(['cancel', 'close owner'])('prevents transport and editor writes on %s during preflight', async action => {
        let commands!: ReturnType<typeof useTabRuntimeCommands>;
        let boards: any[] = [];
        const other = {id: 'b', type: 'tql', path: '/', name: 'X.TQL', code: 'KEEP'};
        function Probe() {
            commands = useTabRuntimeCommands();
            boards = useTabBoards();
            return null;
        }
        const transport = jest.fn().mockResolvedValue({success: true});
        let release!: () => void;
        const held = new Promise<void>(resolve => { release = resolve; });
        (postFileList as jest.Mock).mockImplementationOnce((_body, dir, name, options) =>
            queueFileWrite(`${dir}/${name}`, transport, { ...options, prepare: () => held })
        );
        render(
            <TabsTestRoot initialBoards={[dashboard, other] as any} initialSelectedTab="d">
                <Probe />
                <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{start: '1000', end: '2000'}} />
            </TabsTestRoot>
        );
        await typeAndSave('X.TQL');
        const prompt = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => { fireEvent.click(within(prompt).getByTestId('confirm')); });
        expect(postFileList).toHaveBeenCalledTimes(1);
        if (action === 'cancel') fireEvent.keyDown(document, { key: 'Escape' });
        else act(() => { commands.closeTab('d'); });
        const before = boards;
        await act(async () => { release(); });
        expect(transport).not.toHaveBeenCalled();
        expect(boards).toBe(before);
        expect(boards.find(b => b.id === 'b')).toEqual(other);
    });

    it.each(['modal', 'source', 'modal with later edits'])('publishes a confirmed TQL export when the %s closes during POST', async action => {
        let commands!: ReturnType<typeof useTabRuntimeCommands>;
        let read!: ReturnType<typeof useReadTabsTransaction>;
        let files: unknown[] = [];
        function Probe() {
            commands = useTabRuntimeCommands();
            read = useReadTabsTransaction();
            files = useRecoilValue(gFileTree).files;
            return null;
        }
        const close = jest.fn();
        const target = { id: 'target', name: 'X.tql', path: '/', type: 'tql', code: 'old', savedCode: 'old' };
        const listing = { success: true, data: { isDir: true, children: [{ name: target.name, isDir: false, lastModifiedUnixMillis: 1 }] } };
        (getFiles as jest.Mock).mockResolvedValue(listing);
        let finish!: () => void;
        const sent = jest.fn(() => new Promise(resolve => { finish = () => resolve({ success: true }); }));
        (postFileList as jest.Mock).mockImplementationOnce((_body, _dir, name, options) => queueFileWrite('/' + name, sent, options));
        const tree = (visible: boolean) => (
            <TabsTestRoot initialBoards={[dashboard, target] as any} initialSelectedTab="d">
                <Probe />
                {visible && <SaveDashboardModal setIsOpen={close} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />}
            </TabsTestRoot>
        );
        const view = render(tree(true));
        const revision = read.getTabMeta(target.id)!.externalSyncRevision;
        await typeAndSave(target.name);
        const prompt = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => { fireEvent.click(within(prompt).getByTestId('confirm')); });
        expect(sent).toHaveBeenCalledTimes(1);
        const [body, , , options] = (postFileList as jest.Mock).mock.calls[0];
        if (action === 'source') act(() => commands.closeTab('d'));
        else view.rerender(tree(false));
        expect(options.canRetry()).toBe(false);
        expect(read.getBoards().find(b => b.id === target.id)).toEqual(target);
        const edited = action === 'modal with later edits';
        if (edited) act(() => commands.updateBoards(boards => boards.map(b => b.id === target.id ? { ...b, code: 'draft' } : b)));
        (getFileList as jest.Mock).mockResolvedValue(listing);
        await act(async () => { finish(); });
        expect(read.getBoards().find(b => b.id === target.id)).toMatchObject({ code: edited ? 'draft' : body, savedCode: body });
        expect(read.getTabMeta(target.id)!.externalSyncRevision).toBe(edited ? revision : revision + 1);
        expect(files).toMatchObject([{ name: target.name }]);
        expect(close).not.toHaveBeenCalled();
    });

    it('discards an export folder refresh that returns after logout', async () => {
        let files: unknown[] = [];
        function Probe() {
            files = useRecoilValue(gFileTree).files;
            return null;
        }
        render(
            <TabsTestRoot initialBoards={[dashboard] as any} initialSelectedTab="d">
                <Probe />
                <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />
            </TabsTestRoot>
        );
        await typeAndSave('X.TQL');
        const prompt = await screen.findByTestId('file-overwrite-dialog');
        let finish!: () => void;
        (getFileList as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve({ success: true, data: { isDir: true, children: [{ name: 'X.TQL', isDir: false, lastModifiedUnixMillis: 1 }] } });
        }));
        await act(async () => { fireEvent.click(within(prompt).getByTestId('confirm')); });
        expect(postFileList).toHaveBeenCalledTimes(1);
        act(() => exitTabSession(SessionExitReason.Logout));
        const before = files;
        await act(async () => { finish(); });
        expect(files).toBe(before);
    });

    it('a new name saves straight away', async () => {
        renderSave();
        await typeAndSave('fresh.tql');
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('file-overwrite-dialog')).toBeNull();
    });
});

/** The server's listing, its `?filter=*.<ext>` applied the way the server does it: case-sensitive, folders kept (measured). */
const serverListing = (aChildren: any[]) => (aFilter: string) => {
    const sExt = /^\?filter=\*\.(.+)$/.exec(aFilter ?? '')?.[1];
    const sChildren = sExt ? aChildren.filter((aC) => aC.isDir || aC.name.endsWith('.' + sExt)) : aChildren;
    return Promise.resolve({ success: true, data: { isDir: true, children: sChildren } });
};
const listRequestFilters = () => (getFileList as jest.Mock).mock.calls.map((aCall) => aCall[0]);

// r19: the .tql list now comes unfiltered from the server and is narrowed client-side without case.
describe('SaveDashboardModal — type list (r19)', () => {
    beforeEach(() => jest.clearAllMocks());

    it('lists X.TQL (case variant) with a.tql and folders; no ?filter= on the list request', async () => {
        (getFileList as jest.Mock).mockImplementation(
            serverListing([
                { name: 'sub', isDir: true, type: 'dir' },
                { name: 'X.TQL', isDir: false, type: '.TQL' },
                { name: 'a.tql', isDir: false, type: '.tql' },
                { name: 'q.sql', isDir: false, type: '.sql' },
            ])
        );
        renderSave();
        expect(await screen.findByText('X.TQL')).toBeInTheDocument();
        expect(screen.getByText('a.tql')).toBeInTheDocument();
        expect(screen.getByText('sub')).toBeInTheDocument();
        expect(screen.queryByText('q.sql')).toBeNull();
        expect(listRequestFilters().length).toBeGreaterThan(0);
        expect(listRequestFilters().every((aF) => !String(aF).includes('?filter='))).toBe(true);
    });
});

it('shows Korean save controls while keeping the typed filename and generated TQL', async () => {
    const i18n = (await import('@/i18n')).default;
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        (getFileList as jest.Mock).mockResolvedValue({ success: true, data: { children: [] } });
        (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
        (postFileList as jest.Mock).mockResolvedValue({ success: true });
        renderSave();
        const name = await screen.findByLabelText('파일 이름');
        fireEvent.change(name, { target: { value: 'My_SQL.TQL' } });
        await act(async () => { fireEvent.click(screen.getByText('확인')); });
        await waitFor(() => expect(postFileList).toHaveBeenCalledWith(expect.stringContaining('CHART('), '', 'My_SQL.TQL', { canRetry: expect.any(Function) }));
        expect(DashboardChartOptionParser).toHaveBeenCalledWith(PANEL, expect.any(Array), expect.any(Object));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates a folder conflict after changing language without saving the chart', async () => {
    const i18n = (await import('@/i18n')).default;
    jest.clearAllMocks();
    (getFileList as jest.Mock).mockResolvedValue({ success: true, data: { children: [] } });
    (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [{ name: 'X.TQL', isDir: true }] } });
    renderSave();
    try {
        await typeAndSave('x.tql');
        expect(await screen.findByTestId('save-dashboard-error')).toHaveTextContent("A folder named 'X.TQL' already exists.");
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('save-dashboard-error')).toHaveTextContent("'X.TQL' 이름의 폴더가 이미 있습니다.");
        expect(postFileList).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
