import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTableList } from '@/api/repository/api';
import { exitTabSession, SessionExitReason, useTabTransaction, useTabBoards, useTabRuntimeCommands, useReadTabsTransaction } from '@/features/tabs/runtime';
import CreatePanel from './CreatePanel';

const mockSave = jest.fn();
jest.mock('@/hooks/useBoardFileSave', () => ({ useBoardFileSave: () => mockSave }));
jest.mock('@/api/repository/api', () => ({ getTableList: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn() }));
jest.mock('@/utils/version/utils', () => ({ upgradeDashboardPanel: (panel: any) => panel }));
jest.mock('@/utils/dashboardUtil', () => ({
    ...jest.requireActual('@/utils/dashboardUtil'), createDefaultTagTableOption: () => [],
}));
jest.mock('./CreatePanelFooter', () => () => null);
jest.mock('./CreatePanelBody', () => () => null);
jest.mock('../RangeChips', () => () => null);
jest.mock('./CreatePanelRight', () => ({pPanelOption, pSetPanelOption}: any) => (
    <input aria-label="draft" value={pPanelOption.title} onChange={e =>
        pSetPanelOption({...pPanelOption, type: 'Line', blockList: [{ id: 'b', type: 'tag', tag: 'sensor', time: 'TIME', value: 'VALUE' }], title: e.target.value, useCustomTime: false})} />
));

function setup() {
    const initial = { id: 'd', type: 'dsh', name: 'New', path: '', dashboard: { timeRange: { start: 'now-1h', end: 'now' }, panels: [] } };
    const props = { pLoopMode: false, pPanelId: '', pSetCreateModal: jest.fn(), pSetType: jest.fn(), pModifyState: {id: '', state: false},
        pSetModifyState: jest.fn(), pMoveTimeRange: jest.fn(), pMoveDistanceRange: jest.fn(), pSetTimeRangeModal: jest.fn(),
        pSetIsSaveModal: jest.fn(), pHandleSave: jest.fn(), pBoardTimeMinMax: undefined, pChartVariableId: 'chart', pOnTimeSourceChange: jest.fn(async () => true), pOnSaveTimeRange: jest.fn() };
    let forceClose!: () => void;
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    let release!: () => void;
    (getTableList as jest.Mock).mockImplementation(() => new Promise(resolve => {
        release = () => resolve({ success: true, data: { columns: [], rows: [] } });
    }));
    localStorage.setItem('accessToken', 'test.' + btoa(JSON.stringify({sub:'SYS'})) + '.test');
    function Editor() {
        const run = useTabTransaction();
        forceClose = () => run(tx => { tx.closeTab('d', false); });
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        const board = useTabBoards().find(b => b.id === 'd' && b.type === 'dsh');
        return <CreatePanel {...props} onPanelEdited={jest.fn()} pType="create" pBoardInfo={board ?? initial} />;
    }
    render(<TabsTestRoot initialBoards={[initial] as any}><Editor /></TabsTestRoot>);
    const bind = (path: string) => act(() => { commands.updateBoards(boards => boards.map(b => ({...b, name:'report.dsh', path}))); });
    const typeDraft = async () => {
        await act(async () => { release(); });
        fireEvent.change(await screen.findByLabelText('draft'), {target: { value: 'first panel' }});
    };
    const save = () => act(async () => { fireEvent.click(screen.getByTestId('save')); });
    return { commands, forceClose, read, props, bind, typeDraft, save };
}

afterEach(() => { localStorage.clear(); jest.clearAllMocks(); });

it('keeps the initial query and panel draft across first save and move, then adds the first panel at the new path', async () => {
    const { bind, typeDraft, save, props, read } = setup();
    bind('/');
    await typeDraft();
    const input = screen.getByLabelText('draft');
    bind('/moved/');
    expect(getTableList).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('draft')).toBe(input);
    expect(input).toHaveValue('first panel');
    await save();
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({path:'/moved/', name:'report.dsh'}));
    expect(read.getBoards()[0].dashboard.panels).toEqual([expect.objectContaining({ title: 'first panel' })]);
    expect(props.pOnTimeSourceChange).toHaveBeenCalledTimes(1);
    expect(props.pSetIsSaveModal).not.toHaveBeenCalled();
    expect(props.pSetCreateModal).toHaveBeenCalledWith(false);
});

it.each(['close', 'replace', 'session exit'])('rejects a stale panel callback after %s without an unmount', async action => {
    const { commands, forceClose, read, typeDraft, save, props } = setup();
    await typeDraft();
    act(() => {
        // Force actual removal to exercise stale callbacks. User close now retains the draft (covered below).
        if (action === 'close') forceClose();
        else if (action === 'session exit') exitTabSession(SessionExitReason.Logout);
        else {
            const original = read.getBoards()[0];
            commands.replaceTabById('d', { ...original, type:'new' });
            commands.replaceTabById('d', original);
        }
    });
    const before = read.getBoards();
    await save();
    expect(read.getBoards()).toBe(before);
    expect(mockSave).not.toHaveBeenCalled();
    expect(props.pSetCreateModal).not.toHaveBeenCalled();
    expect(props.pSetIsSaveModal).not.toHaveBeenCalled();
    expect(props.pOnTimeSourceChange).not.toHaveBeenCalled();
});

it('adds only one panel and writes once when Save is clicked twice before the time query settles', async () => {
    const { bind, typeDraft, read } = setup();
    bind('/');
    await typeDraft();
    await act(async () => {
        fireEvent.click(screen.getByTestId('save'));
        fireEvent.click(screen.getByTestId('save'));
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(read.getBoards()[0].dashboard.panels).toHaveLength(1);
});

it.each(['close', 'close others'])('detaches a linked dirty editor without remounting on %s', async action => {
    const { bind, typeDraft, commands, read } = setup();
    bind('/work/');
    await typeDraft();
    const before = read.getTabMeta('d')!;
    act(() => {
        if (action === 'close') commands.closeTab('d');
        else {
            commands.appendAndSelectTab({ id: 'other', type: 'new', name: 'new', path: '' } as any);
            commands.closeOtherTabs('other');
        }
    });
    expect(read.getBoards().find(board => board.id === 'd')).toMatchObject({ path: '', savedCode: false });
    expect(read.getTabMeta('d')?.remountRevision).toBe(before.remountRevision);
    expect(screen.getByLabelText('draft')).toHaveValue('first panel');
});

it.each([
    ['asks where to keep a new dashboard', undefined, 'pSetIsSaveModal'],
    ['saves a document of My workspace as its next version, and asks for no file', 'workspace:d1@4', 'pHandleSave'],
] as const)('%s once a panel is saved', async (_name, templateKey, called) => {
    const { commands, typeDraft, save, props, read } = setup();
    act(() => { commands.updateBoards(boards => boards.map(b => ({ ...b, templateKey }))); });
    await typeDraft();
    await save();
    expect(read.getBoards()[0].dashboard.panels).toEqual([expect.objectContaining({ title: 'first panel' })]);
    expect(props[called]).toHaveBeenCalledTimes(1);
    expect(props[called === 'pHandleSave' ? 'pSetIsSaveModal' : 'pHandleSave']).not.toHaveBeenCalled();
    // a file is written with the panel, before the times of its first one are known: a document is too
    if (called === 'pHandleSave') expect(props.pHandleSave.mock.invocationCallOrder[0]).toBeLessThan(props.pOnTimeSourceChange.mock.invocationCallOrder[0]);
    expect(mockSave).not.toHaveBeenCalled();
});
