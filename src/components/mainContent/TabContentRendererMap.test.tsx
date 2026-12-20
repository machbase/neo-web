import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TAB_KIND_RULES } from '@/features/tabs/core/rules';
import type { TabKind } from '@/features/tabs/core/types';
import { exitTabSession, SessionExitReason, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { tableMetadataApi } from '../tagAnalyzer/api/tableMetadataApi';
import { createNewBoardTab } from './tabCloseUtils';
import { TabContentRendererMap, tabContentKind, type TabContentRenderer } from './TabContentRendererMap';
import MainContent from './MainContent';

jest.mock('../imageBox/ImageBox', () => ({ ImageBox: () => null }));
jest.mock('../side/Camera/cameraPage', () => ({ CameraPage: () => null }));
jest.mock('../side/Camera/Event', () => ({ EventPage: () => null }));
jest.mock('../side/Camera/serverPage', () => ({ ServerPage: () => null }));
jest.mock('@/design-system/components/Tabs/Tab', () => () => null);
jest.mock('../dashboard', () => () => null);
jest.mock('../newBoard', () => () => null);
jest.mock('../newBoard/legacy', () => () => null);
jest.mock('../tql', () => () => null);
jest.mock('../shell/Shell', () => () => null);
jest.mock('../monaco/MonacoEditor', () => ({ MonacoEditor: () => null }));
jest.mock('../worksheet/WorkSheetEditor', () => ({ WorkSheetEditor: () => null }));
jest.mock('../worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('../chart', () => () => null);
jest.mock('../dataViewer/DataViewerPage', () => () => null);
jest.mock('../appView/AppView', () => ({ AppView: () => null }));
const mockAppInfo = jest.fn((_props: any) => null);
jest.mock('../side/AppStore/info', () => ({ AppInfo: (props: any) => mockAppInfo(props) }));
jest.mock('../side/DBExplorer/tablePage', () => ({ DBTablePage: () => null }));
jest.mock('../tagAnalyzer/api/tableMetadataApi', () => ({ tableMetadataApi: { fetchRollupMetadata: jest.fn() } }));
const mockBoardMount = jest.fn();
jest.mock('../tagAnalyzer/board/Board', () => () => {
    jest.requireActual('react').useEffect(() => { mockBoardMount(); }, []);
    return <div>Loaded board</div>;
});

let mockNames = ['SYS', 'SECOND'];
const mockCatalogMount = jest.fn();
jest.mock('../database/targetDatabase/useTargetDatabases', () => ({
    useTargetDatabases: () => {
        jest.requireActual('react').useEffect(() => { mockCatalogMount(); }, []);
        return { databases: mockNames.map(name => ({ name })), sessionDatabase: 'SYS', reload: jest.fn() };
    },
}));
jest.mock('../database/targetDatabase/TargetDatabaseChip', () => ({
    TargetDatabaseChip: ({ value, onChange }: any) => <button onClick={() => onChange('SECOND')}>{value ?? 'Default'}</button>,
}));
// Simulate failure above the editor-pane boundary, leaving the real panel and DB resolver mounted.
jest.mock('../sql', () => (props: any) => {
    if (props.pInfo.code === 'broken') throw new Error('forced panel failure');
    const Sql = jest.requireActual('../sql').default;
    return <Sql {...props} />;
});

it('covers all 31 tab kinds and rejects a missing 32nd renderer', () => {
    const kinds = Object.keys(TabContentRendererMap).sort();
    expect(kinds).toHaveLength(31);
    expect(kinds).toEqual(Object.keys(TAB_KIND_RULES).sort());
    // @ts-expect-error The hypothetical 32nd kind requires a new renderer.
    const incomplete: Record<TabKind | 'future', TabContentRenderer> = TabContentRendererMap;
    expect(incomplete.future).toBeUndefined();
    expect(new Set(['json', 'csv', 'js', 'md', 'html', 'css', 'txt'].map(kind => TabContentRendererMap[kind as TabKind])).size).toBe(1);
});

it.each([['x.term', 'unknown'], ['x.new', 'unknown'], ['x.py', 'unknown'], ['x.Js', 'js'], ['a.b.JPG', 'image']])('routes linked file %s by its actual name', (name, expected) => {
    expect(tabContentKind({ ...createNewBoardTab(), name, path: '/', type: name.split('.').at(-1)! })).toBe(expected);
});

const other = createNewBoardTab('other');
const tab = createNewBoardTab('owner');
function workspace(boards: GBoardListType[]) {
    let overwrite!: ReturnType<typeof useExternalOverwrite>;
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    function Workspace() {
        commands = useTabRuntimeCommands();
        overwrite = useExternalOverwrite();
        return <MainContent pExtentionList={[]} />;
    }
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><TabsTestRoot initialBoards={boards}><Workspace /></TabsTestRoot></MemoryRouter>);
    return { ...commands, overwrite };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockNames = ['SYS', 'SECOND'];
    global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

it('opens .taz in the background and mounts Board once across an interrupted metadata read', async () => {
    const fetch = jest.mocked(tableMetadataApi.fetchRollupMetadata);
    const finish: (() => void)[] = [];
    fetch.mockImplementation(() => new Promise(resolve => { finish.push(() => resolve({})); }));
    const tabs = workspace([other, { ...tab, type: 'taz', path: '/', name: 'a.taz' }]);
    expect(fetch).not.toHaveBeenCalled();
    expect(mockBoardMount).not.toHaveBeenCalled();
    act(() => tabs.selectTab(tab.id));
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => tabs.selectTab(other.id));
    await act(async () => finish[0]());
    expect(mockBoardMount).not.toHaveBeenCalled();
    act(() => tabs.selectTab(tab.id));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => finish[1]());
    expect(screen.getByText('Loaded board')).toBeVisible();
    act(() => tabs.selectTab(other.id));
    act(() => tabs.selectTab(tab.id));
    expect(mockBoardMount).toHaveBeenCalledTimes(1);
});

it('preserves the database through an outer error reset, but resets on a kind change, single DB or close', () => {
    const tabs = workspace([tab]);
    const replace = (type: string, code = '') => act(() => { tabs.replaceTabById(tab.id, { ...tab, type, code, name: 'owner.' + type, path: '/' }); });
    replace('sql');
    fireEvent.click(screen.getByText('Default'));
    expect(screen.getByText('SECOND')).toBeInTheDocument();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        replace('sql', 'broken');
        expect(screen.getByTestId('close-tab')).toBeInTheDocument();
        act(() => {
            tabs.overwrite('/', 'owner.sql', true)('SELECT 1');
        });
    } finally {
        errors.mockRestore();
    }
    expect(screen.getByText('SECOND')).toBeInTheDocument();
    expect(mockCatalogMount).toHaveBeenCalledTimes(1);
    replace('tql');
    replace('sql');
    fireEvent.click(screen.getByText('Default'));
    mockNames = ['SYS'];
    replace('sql', 'single');
    expect(screen.queryByText('SECOND')).toBeNull();
    mockNames = ['SYS', 'SECOND'];
    replace('sql', 'multiple');
    fireEvent.click(screen.getByText('Default'));
    replace('wrk');
    fireEvent.click(screen.getByText('Default'));
    expect(mockCatalogMount).toHaveBeenCalledTimes(3);
    act(() => tabs.closeTab(tab.id));
    act(() => { tabs.appendAndSelectTab({ ...tab, id: 'fresh', type: 'wrk' }); });
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(mockCatalogMount).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByText('Default'));
    act(() => exitTabSession(SessionExitReason.Logout));
    act(() => { tabs.appendAndSelectTab({ ...tab, id: tabs.allocateTabId(), type: 'sql' }); });
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(mockCatalogMount).toHaveBeenCalledTimes(5);
});

it('forwards isActiveTab to AppInfo so hidden appStore tabs defer Markdown rendering', () => {
    const appTab = { ...createNewBoardTab('pkg'), type: 'appStore', name: 'demo', code: { app: { name: 'demo' } } };
    const tabs = workspace([other, appTab]);
    expect(mockAppInfo).toHaveBeenLastCalledWith(expect.objectContaining({ pIsActiveTab: false }));
    act(() => tabs.selectTab(appTab.id));
    expect(mockAppInfo).toHaveBeenLastCalledWith(expect.objectContaining({ pIsActiveTab: true }));
});
