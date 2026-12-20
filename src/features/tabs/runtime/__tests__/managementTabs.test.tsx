import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '../testUtils';
import { useExternalOverwrite } from '../useExternalOverwrite';
import { MemoryRouter } from 'react-router-dom';
import MainContent from '@/components/mainContent/MainContent';
import { createBackupCode } from '@/components/database/backup/backupPayload';
import { cameraDetail } from '@/components/side/Camera/cameraTab';
import { gBridgeList, gKeyList, gShellList, gTimerList, gTokenList } from '@/recoil/recoil';
import { useRecoilValue } from 'recoil';
import { getCamera, getTables } from '@/api/repository/mediaSvr';
import { addShell, backupStatus, copyShell, databaseBackup, postShell, removeShell } from '@/api/repository/api';
import { getLogin } from '@/api/repository/login';
import { delKey, genKey, getKeyList } from '@/api/repository/key';
import { delApiToken, genApiToken, getApiTokens } from '@/api/repository/token';
import { commandBridge, delBridge, genBridge, genSubr } from '@/api/repository/bridge';
import { delTimer, genTimer, getTimer, modTimer, getTimerItem, sendTimerCommand } from '@/api/repository/timer';
import { useTimerStateAction } from '@/components/timer/useTimerStateAction';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import {
    useActiveTimer, useActiveBridge, useActiveCamera, useActiveKey, useActiveSubr, useActiveToken,
    detailFields, exitTabSession, SessionExitReason, useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands,
} from '..';

jest.mock('@/components/sql', () => () => <input aria-label="SQL" />);
jest.mock('@/components/tql', () => () => null);
jest.mock('@/components/dashboard', () => () => null);
jest.mock('@/components/newBoard', () => () => null);
jest.mock('@/components/newBoard/legacy', () => () => null);
jest.mock('@/components/shell/Shell', () => () => null);
jest.mock('@/components/worksheet/WorkSheet', () => ({}));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/components/tagAnalyzer/application/TagAnalyzer', () => () => null);
jest.mock('@/components/side/DBExplorer/tablePage', () => ({}));
jest.mock('@/components/side/FileExplorer/SaveModal', () => ({}));
jest.mock('@/components/dataViewer/DataViewerPage', () => () => null);
jest.mock('@/components/appView/AppView', () => ({}));
const mockUnknownMount = jest.fn();
jest.mock('@/components/unknownExtension', () => ({
    UnknownExtension: function UnknownExtension({ pCode }: { pCode: string }) {
        jest.requireActual('react').useEffect(() => { mockUnknownMount(); }, []);
        return <output>{pCode}</output>;
    },
}));
jest.mock('@/components/imageBox/ImageBox', () => ({}));
jest.mock('@/components/textExtension/TextExtension', () => ({}));
jest.mock('@/components/sshkey', () => ({}));
jest.mock('@/components/side/Camera/Event', () => ({ EventPage: () => null }));
jest.mock('@/components/side/Camera/serverPage', () => ({}));
jest.mock('@/components/side/Camera/CameraLivePreview', () => ({ CameraLivePreview: () => null }));
jest.mock('@/components/side/Camera/eventsConfig', () => ({ EventsConfig: () => null }));
jest.mock('@/components/database/targetDatabase', () => ({ useTargetDatabases: () => ({ databases: [] }) }));
jest.mock('@/components/buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));
jest.mock('@/components/buttons/OpenFileBtn', () => ({ OpenFileBtn: () => null }));
jest.mock('@/components/side/AppStore/pkgLifecycle/usePkgCommand', () => ({ usePkgCommand: () => jest.fn() }));
jest.mock('@/api/repository/api', () => ({
    addShell: jest.fn(), copyShell: jest.fn(), postShell: jest.fn(), removeShell: jest.fn(),
    databaseBackup: jest.fn(), backupStatus: jest.fn(), getBackupDBList: jest.fn(async () => ({ success: true, data: [] })),
}));
jest.mock('@/api/repository/key', () => ({ delKey: jest.fn(), genKey: jest.fn(), getKeyList: jest.fn(async () => ({ success: true, data: [] })) }));
jest.mock('@/api/repository/token', () => ({ delApiToken: jest.fn(), genApiToken: jest.fn(), getApiTokens: jest.fn(async () => ({ success: true, data: [] })) }));
jest.mock('@/api/repository/bridge', () => ({
    ...jest.requireActual('@/api/repository/bridge'),
    commandBridge: jest.fn(), delBridge: jest.fn(), genBridge: jest.fn(), genSubr: jest.fn(),
    getBridge: jest.fn(async () => ({ success: true, data: [{ name: 'zero', type: 'mqtt', path: '' }] })),
    getSubr: jest.fn(async () => ({ success: true, data: [{ id: 0, name: 'first', bridge: 'zero' }] })),
}));
jest.mock('@/api/repository/timer', () => ({
    delTimer: jest.fn(), genTimer: jest.fn(), getTimer: jest.fn(async () => ({ success: true, data: [{ id: 0, name: 'first' }] })),
    modTimer: jest.fn(), getTimerItem: jest.fn(), sendTimerCommand: jest.fn(),
}));
jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn() }));
jest.mock('@/api/repository/mediaSvr', () => ({
    getCamera: jest.fn(), getTables: jest.fn(), getDetects: jest.fn(async () => ({ success: false })),
    getCameraStatus: jest.fn(async () => ({ success: false })),
}));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));

const mockModalOpen = jest.fn();
jest.mock('@/components/side/Camera/CreateTableModal', () => ({
    CreateTableModal: function Modal({ isOpen, onClose }: any) {
        jest.requireActual('react').useEffect(() => { if (isOpen) mockModalOpen(); }, [isOpen]);
        return isOpen ? <button onClick={() => onClose(true)}>dismiss table</button> : null;
    },
}));

// Simulate a drag at the split library boundary. Keep the actual tab panels,
// page bodies and outer error boundary mounted as in the workspace.
let mockFail = false;
jest.mock('@/design-system/components/SplitPane', () => ({
    Pane: ({ children }: any) => <div>{children}</div>,
    SplitPane: ({ sizes, split, onChange, children }: any) => {
        if (mockFail) throw new Error('split failed');
        return <>
            <button data-testid="split" onClick={() => onChange([680, 320])}>{split + ' ' + sizes.join('/')}</button>
            {children}
        </>;
    },
}));

const shell = { id: 0, label: 'zero', type: 'term', attributes: [{ editable: true }, { removable: true }, { cloneable: true }], command: 'job', icon: '', theme: 'default' };
const timer = { id: 0, name: 'zero', type: 'TIMER', task: '/job.tql', schedule: '@every 1h', state: 'STOP', autoStart: false, continueOnError: false };
const server = { ip: 'localhost', port: 8080, alias: 'east' };
const bridge = { name: 'zero', type: 'mqtt', path: 'broker=127.0.0.1:1883' };
const kinds = ['timer', 'bridge', 'subscriber', 'key', 'token', 'shell-manage', 'appStore'] as const;
type Kind = typeof kinds[number];

function fields(kind: Kind, id: number) {
    const name = id === 0 ? 'zero' : 'one';
    switch (kind) {
        case 'timer': return detailFields('TIMER', { ...timer, id, name });
        case 'bridge': return detailFields('BRIDGE', { ...bridge, name });
        case 'subscriber': {
            const code = { bridge, subr: { id, name, bridge: bridge.name, topic: 'test', state: 'STOP', task: '/job.tql' } };
            return { name: 'SUBR: ' + name, mode: 'detail', code, savedCode: code };
        }
        case 'shell-manage': return detailFields('SHELL', { ...shell, id, label: name });
        case 'token':
        case 'key': return detailFields(kind === 'token' ? 'TOKEN' : 'CERT', { id, name, hint: 'hint', user: 'sys', notBefore: '2025-01-01', notAfter: '2035-01-01' });
        case 'appStore': {
            const code = { app: { name, github: {}, versions: [] }, status: 'POSSIBLE' };
            return { name: 'PKG: ' + name, code, savedCode: code };
        }
    }
}

function workspace() {
    let controls!: ReturnType<typeof useControls>;
    function useControls() {
        return {
            ...useManagementTabs(), ...useTabRuntimeCommands(), ...useReadTabsTransaction(),
            overwrite: useExternalOverwrite(),
            active: {
                timer: useActiveTimer(), bridge: useActiveBridge(), subscriber: useActiveSubr(),
                key: useActiveKey(), token: useActiveToken(), camera: useActiveCamera(),
            },
            lists: {
                timer: useRecoilValue(gTimerList),
                shell: useRecoilValue(gShellList),
                bridge: useRecoilValue(gBridgeList),
                token: useRecoilValue(gTokenList),
                key: useRecoilValue(gKeyList),
            },
        };
    }
    function Host() {
        controls = useControls();
        return <MainContent />;
    }
    render(<TabsTestRoot
        initialBoards={[{ type: 'sql', id: 'sql', name: 'sql', path: '', panels: [], code: '', savedCode: '', range_bgn: '', range_end: '' }]}
        initialSelectedTab="sql"
        initializeState={({ set }) => {
            set(gShellList, [shell, { ...shell, id: 1, label: 'one', command: 'other' }]);
            set(gTimerList, [{ ...timer, id: 0, name: 'zero' }, { ...timer, id: 1, name: 'one' }] as any);
            set(gBridgeList, [{ ...bridge, name: 'zero' }, { ...bridge, name: 'one' }] as any);
            set(gTokenList, [{ id: 0, name: 'zero', hint: 'h0', user: 'sys', notBefore: '2025-01-01', notAfter: '2035-01-01' }, { id: 1, name: 'one', hint: 'h1', user: 'sys', notBefore: '2025-01-01', notAfter: '2035-01-01' }] as any);
            set(gKeyList, [{ id: 0, name: 'zero', hint: 'h0', user: 'sys', notBefore: '2025-01-01', notAfter: '2035-01-01' }, { id: 1, name: 'one', hint: 'h1', user: 'sys', notBefore: '2025-01-01', notAfter: '2035-01-01' }] as any);
        }}
    >
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Host /></MemoryRouter>
    </TabsTestRoot>);
    const page = (kind: string) => controls.getBoards().find(board => board.type === kind)!;
    const revision = (kind: string) => controls.getTabMeta(page(kind).id)!.remountRevision;
    const open = (...args: Parameters<typeof controls.open>) => act(() => controls.open(...args));
    return { get controls() { return controls; }, page, revision, open };
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1200);
    (getLogin as jest.Mock).mockResolvedValue({ success: true, shells: [shell] });
});
afterEach(() => {
    mockFail = false;
    jest.restoreAllMocks();
});

test.each(['py', 'PY'])('외부에서 /x.py를 덮어써도 %s 편집기를 다시 만들지 않는다', type => {
    const w = workspace();
    const file = { ...w.page('sql'), id: 'python', type, name: 'x.py', path: '/', code: 'a', savedCode: 'a' };
    act(() => { w.controls.appendAndSelectTab(file); });
    expect(screen.getByText('a')).toBeInTheDocument();
    const apply = w.controls.overwrite('/', 'x.py', true);
    act(() => { apply('b'); });
    expect(w.controls.getTabMeta(file.id)?.externalSyncRevision).toBe(1);
    expect(screen.getByText('b')).toBeInTheDocument();
    expect(mockUnknownMount).toHaveBeenCalledTimes(1);
    expect(w.page('py')).toMatchObject({ code: 'b', savedCode: 'b' });
    expect(file.code).toBe('a');
});

test.each(kinds)('%s 상세 화면과 0번 항목을 열고, A → B → A 및 오류 복구 뒤 분할 크기를 유지한다', kind => {
    const w = workspace();
    const open = (id: number) => w.open(kind, fields(kind, id));
    open(0);
    const tab = w.page(kind).id;
    const split = () => screen.getByTestId('split');
    expect(split()).toHaveTextContent(kind === 'appStore' ? '75%/25%' : '50%/50%');
    if (kind === 'shell-manage') expect(screen.getByTestId('shell-delete')).toBeInTheDocument();
    else if (kind === 'subscriber') expect(screen.getByText('Subscriber')).toBeInTheDocument();
    else {
        const id = kind === 'appStore' ? 'package' : kind === 'key' ? 'certificate' : kind;
        expect(screen.getByTestId(id + '-detail')).toBeInTheDocument();
    }
    fireEvent.click(split());
    act(() => w.controls.selectTab('sql'));
    if (kind !== 'appStore' && kind !== 'shell-manage') expect(w.controls.active[kind]).toBe(kind === 'bridge' ? 'zero' : 0);
    expect(w.revision(kind)).toBe(0);
    open(1);
    expect(split()).toHaveTextContent('680/320');
    open(0);
    expect(w.page(kind).id).toBe(tab);
    expect(w.revision(kind)).toBe(2);
    expect(split()).toHaveTextContent('680/320');
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFail = true;
    open(1);
    expect(screen.getByText('This tab failed to render.')).toBeInTheDocument();
    mockFail = false;
    open(0);
    expect(split()).toHaveTextContent('680/320');
});

test.each(['timer', 'subscriber'] as const)('%s 세로 상세 화면은 생성 화면에서 고른 가로 방향을 보존한다', kind => {
    const w = workspace();
    const create = () => w.open(kind, { ...detailFields(kind), code: kind === 'subscriber' ? { bridge, subr: {} } : undefined });
    create();
    fireEvent.click(screen.getByTestId('split'));
    fireEvent.click(screen.getByLabelText('Horizontal'));
    w.open(kind, fields(kind, 0));
    expect(screen.getByTestId('split')).toHaveTextContent('vertical 680/320');
    create();
    expect(screen.getByTestId('split')).toHaveTextContent('horizontal 680/320');
    expect(w.controls.active[kind]).toBeUndefined();
});

test('브리지와 구독자는 함께 강조하고, 종류가 바뀌면 분할 크기를 초기화한다', () => {
    const w = workspace();
    w.open('bridge', fields('bridge', 0));
    fireEvent.click(screen.getByTestId('split'));
    w.open('subscriber', fields('subscriber', 0));
    expect(w.controls.active).toMatchObject({ bridge: 'zero', subscriber: 0 });
    act(() => w.controls.closeTab(w.page('subscriber').id));
    const board = w.page('bridge');
    act(() => { w.controls.replaceTabById(board.id, { ...board, type: 'timer', ...fields('timer', 0) }); });
    expect(screen.getByTestId('split')).toHaveTextContent('50%/50%');
    expect(w.revision('timer')).toBe(1);
});

test.each(['timer', 'bridge', 'key', 'token'] as const)('%s 생성 버튼을 다시 눌렀을 때의 수명', kind => {
    const w = workspace();
    w.open(kind, detailFields(kind));
    const split = screen.getByTestId('split');
    fireEvent.click(split);
    w.open(kind, detailFields(kind));
    const reset = kind === 'timer' || kind === 'bridge';
    expect(w.revision(kind)).toBe(reset ? 1 : 0);
    expect(split.isConnected).toBe(!reset);
    expect(screen.getByTestId('split')).toHaveTextContent('680/320');
});

function gate() {
    let release!: (value: unknown) => void;
    const promise = new Promise(resolve => { release = resolve; });
    return { promise, release };
}

const createCamera = { name: 'CAMERA: New', mode: 'create', code: server, savedCode: server };
const noTables = { success: true, data: { tables: [] } };

test('카메라 자동 창은 SQL 입력을 방해하지 않고 돌아왔을 때 한 번만 열린다', async () => {
    const w = workspace();
    const tables = gate();
    (getTables as jest.Mock).mockReturnValueOnce(tables.promise);
    w.open('camera', createCamera);
    const id = w.page('camera').id;
    act(() => w.controls.selectTab('sql'));
    const input = screen.getByLabelText('SQL');
    input.focus();
    await act(async () => tables.release(noTables));
    expect(mockModalOpen).not.toHaveBeenCalled();
    expect(w.controls.getSelectedTabId()).toBe('sql');
    expect(input).toHaveFocus();
    act(() => w.controls.selectTab(id));
    expect(mockModalOpen).toHaveBeenCalledTimes(1);
    act(() => w.controls.selectTab('sql'));
    expect(screen.getByText('dismiss table')).toBeInTheDocument();
    act(() => w.controls.selectTab(id));
    fireEvent.click(screen.getByText('dismiss table'));
    act(() => w.controls.selectTab('sql'));
    act(() => w.controls.selectTab(id));
    expect(mockModalOpen).toHaveBeenCalledTimes(1);
    expect(getTables).toHaveBeenCalledTimes(1);
});

test.each(['close', 'switch'])('카메라 자동 창 대기 중 %s 후 이전 요청을 폐기한다', async action => {
    const w = workspace();
    (getTables as jest.Mock).mockResolvedValueOnce(noTables).mockResolvedValueOnce({ success: true, data: { tables: ['recordings'] } });
    w.open('camera', createCamera);
    const id = w.page('camera').id;
    act(() => w.controls.selectTab('sql'));
    await act(async () => {});
    if (action === 'close') act(() => w.controls.closeTab(id));
    const other = { ...server, alias: 'west' };
    await act(async () => w.controls.open('camera', { ...createCamera, code: other, savedCode: other }));
    expect(mockModalOpen).not.toHaveBeenCalled();
    expect(w.page('camera').code.alias).toBe('west');
    expect(getTables).toHaveBeenCalledTimes(2);
});

test('조회 실패에도 카메라 제목과 요청 대상을 유지하고 모드 전환과 이벤트 새로고침마다 본문을 교체한다', async () => {
    const w = workspace();
    (getTables as jest.Mock).mockResolvedValue({ success: true, data: { tables: ['video'] } });
    (getCamera as jest.Mock).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ success: false });
    await act(async () => w.controls.open('camera', createCamera));
    const id = w.page('camera').id;
    let revision = 0;
    for (const mode of ['readonly', 'edit', 'readonly', 'create', 'edit', 'create'] as const) {
        await act(async () => {
            if (mode === 'create') w.controls.open('camera', createCamera);
            else await w.controls.load('camera', () => cameraDetail(server, 'front', mode));
        });
        expect(w.revision('camera')).toBe(++revision);
        expect(w.page('camera')).toMatchObject({ id, mode, code: { alias: 'east' } });
        if (mode !== 'create') {
            expect(w.page('camera').code.camera_id).toBe('front');
            expect(screen.getByTestId('main-tab-' + id)).toHaveTextContent('CAMERA: front');
            expect(w.controls.active.camera).toBe('east::front');
        } else expect(w.controls.active.camera).toBeUndefined();
    }
    const event = { name: 'EVENT: east', code: server, savedCode: server };
    w.open('event', event);
    w.open('event', event);
    expect(w.revision('event')).toBe(1);
    expect(w.controls.active.camera).toBe('east::__events__');
    act(() => w.controls.selectTab('sql'));
    expect(w.controls.active.camera).toBeUndefined();
});

test('늦은 카메라 응답은 새 선택을 덮거나 SQL로 옮긴 포커스를 가져오지 않는다', async () => {
    const w = workspace();
    const first = gate();
    (getCamera as jest.Mock).mockReturnValueOnce(first.promise).mockResolvedValueOnce({ success: false });
    const a = w.controls.load('camera', () => cameraDetail(server, 'A', 'edit'));
    const b = w.controls.load('camera', () => cameraDetail(server, 'B', 'readonly'));
    act(() => w.controls.selectTab('sql'));
    await act(async () => {
        await b;
        first.release({ success: true, data: { name: 'A' } });
        await a;
    });
    expect(w.controls.getSelectedTabId()).toBe('sql');
    expect(w.page('camera')).toMatchObject({ mode: 'readonly', code: { camera_id: 'B' } });
    expect(w.controls.active.camera).toBeUndefined();
});

const backup = (path: string) => ({ name: 'DATABASE: backup', code: { ...createBackupCode(), path }, savedCode: undefined });

test('빈 백업 응답을 다시 받아도 입력한 경로와 기존 코드 객체를 유지한다', () => {
    const w = workspace();
    w.open('backupdb', backup(''));
    const original = w.page('backupdb');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '/draft' } });
    act(() => w.controls.selectTab('sql'));
    w.open('backupdb', backup(''));
    expect(w.controls.getSelectedTabId()).toBe(original.id);
    expect(screen.getByRole('textbox')).toHaveValue('/draft');
    expect(w.page('backupdb').code).toBe(original.code);
});

test('같은 카메라 상세 응답은 편집 중인 주소를 유지하고 새 응답은 반영한다', async () => {
    const w = workspace();
    const load = (url: string) => {
        (getCamera as jest.Mock).mockResolvedValueOnce({
            success: true, data: { name: 'A', camera_id: 'A', table: 'video', rtsp_url: url },
        });
        return act(async () => { await w.controls.load('camera', () => cameraDetail(server, 'A', 'edit')); });
    };
    await load('rtsp://first');
    const original = w.page('camera');
    const address = () => screen.getByPlaceholderText(/^rtsp:/);
    fireEvent.change(address(), { target: { value: 'rtsp://LATE' } });
    await load('rtsp://first');
    expect(address()).toHaveValue('rtsp://LATE');
    expect(w.page('camera').code).toBe(original.code);
    await load('rtsp://changed');
    expect(address()).toHaveValue('rtsp://changed');
    expect(w.page('camera').code).not.toBe(original.code);
});

test('다른 탭을 모두 닫아 카메라 A를 남기면 뒤늦은 B 응답을 무시한다', async () => {
    const w = workspace();
    const pending = gate();
    (getCamera as jest.Mock).mockResolvedValueOnce({ success: true, data: { name: 'A' } }).mockReturnValueOnce(pending.promise);
    const load = (id: string) => w.controls.load('camera', () => cameraDetail(server, id, 'edit'));
    await act(async () => { await load('A'); });
    const original = w.page('camera');
    const loading = load('B');
    act(() => w.controls.selectTab('sql'));
    act(() => w.controls.closeOtherTabs(original.id));
    await act(async () => {
        pending.release({ success: true, data: { name: 'B' } });
        await loading;
    });
    expect(w.controls.getBoards()).toEqual([original]);
    expect(w.controls.active.camera).toBe('east::A');
});

test('백업의 CREATE ↔ VIEW 전환은 분할 방향, 크기, 마지막 확인 시각을 유지한다', async () => {
    const w = workspace();
    w.open('backupdb', backup(''));
    const id = w.page('backupdb').id;
    fireEvent.click(screen.getByTestId('split'));
    fireEvent.click(document.querySelector('.tooltip-timer-tab-ver')!);
    w.open('backupdb', backup('/archive'));
    (backupStatus as jest.Mock).mockResolvedValue({ success: true, data: backup('/archive').code });
    await act(async () => { fireEvent.click(screen.getByText('Check')); });
    const checked = screen.getByText(/last checked at/).textContent;
    expect(checked).toMatch(/last checked at \d{4}-/);
    w.open('backupdb', backup(''));
    expect(screen.getByTestId('split')).toHaveTextContent('horizontal 680/320');
    w.open('backupdb', backup('/archive'));
    expect(w.page('backupdb').id).toBe(id);
    expect(w.revision('backupdb')).toBe(0);
    expect(screen.getByTestId('split')).toHaveTextContent('horizontal 680/320');
    expect(screen.getByText(/last checked at/)).toHaveTextContent(checked!);
});

test('백업 중복 요청을 막고 상태 확인이 늦어도 새 경로를 보존한다', async () => {
    const w = workspace();
    w.open('backupdb', backup(''));
    const status = gate();
    (databaseBackup as jest.Mock).mockResolvedValue({ success: true });
    (backupStatus as jest.Mock).mockReturnValueOnce(status.promise);
    const path = screen.getByRole('textbox');
    fireEvent.change(path, { target: { value: '/one' } });
    await act(async () => {
        fireEvent.click(screen.getByText('Backup'));
        fireEvent.click(screen.getByText('Backup'));
    });
    expect(databaseBackup).toHaveBeenCalledTimes(1);
    expect(backupStatus).toHaveBeenCalledTimes(1);
    fireEvent.change(path, { target: { value: '/two' } });
    await act(async () => status.release({ success: true, data: backup('/one').code }));
    expect(path).toHaveValue('/two');
    expect(w.page('backupdb').code.path).toBe('');
});

test('셸 생성과 복사는 탭 번호를 유지하고 마지막 셸을 지우면 새 탭 하나가 선택된다', async () => {
    const w = workspace();
    const template = { command: 'job', label: 'zero', icon: '', theme: 'default' };
    w.open('shell-manage', { ...detailFields('SHELL'), code: template });
    const id = w.page('shell-manage').id;
    act(() => w.controls.closeTab('sql'));
    (addShell as jest.Mock).mockResolvedValue({ success: true, data: 'new' });
    (getLogin as jest.Mock).mockResolvedValueOnce({ success: true, shells: [{ ...shell, id: 'new' }] })
        .mockResolvedValueOnce({ success: true, shells: [{ ...shell, id: 'COPY' }] })
        .mockResolvedValueOnce({ success: true, shells: [] });
    (copyShell as jest.Mock).mockResolvedValue({ success: true, data: { ...shell, id: 'copy' } });
    (removeShell as jest.Mock).mockResolvedValue({ success: true });
    await act(async () => { fireEvent.click(screen.getByTestId('shell-create-submit')); });
    expect(w.page('shell-manage')).toMatchObject({ id, code: { id: 'new' }, mode: 'detail' });
    await act(async () => { fireEvent.click(screen.getByText('Make a copy')); });
    expect(w.page('shell-manage')).toMatchObject({ id, code: { id: 'COPY' } });
    expect(w.controls.getSelectedTabId()).toBe(id);
    fireEvent.click(screen.getByTestId('shell-delete'));
    await act(async () => { fireEvent.click(screen.getByText('OK')); });
    expect(w.controls.getBoards()).toMatchObject([{ type: 'new', id: w.controls.getSelectedTabId() }]);
    expect(w.controls.getSelectedTabId()).not.toBe(id);
});

test.each(['timer', 'shell-manage'] as const)('%s 저장 중 재클릭과 추가 입력은 요청 하나, 미저장 초안 하나를 남긴다', async kind => {
    const w = workspace();
    const delayed = gate();
    const isTimer = kind === 'timer';
    const submit = (isTimer ? modTimer : postShell) as jest.Mock;
    submit.mockReturnValueOnce(delayed.promise);
    (getTimerItem as jest.Mock).mockResolvedValue({ success: true, data: { ...timer, schedule: '@every 3h' } });
    w.open(kind, fields(kind, 0));
    const id = w.page(kind).id;
    const form = within(screen.getByTestId(isTimer ? 'timer-detail' : 'shell-form'));
    const input = form.getByTestId(isTimer ? 'timer-detail-schedule' : 'shell-command');
    const before = isTimer ? '@every 3h' : 'job a';
    const after = isTimer ? '@every 4h' : 'job b';
    fireEvent.change(input, { target: { value: before } });
    fireEvent.click(form.getByText('Save'));
    fireEvent.click(form.getByText('Save'));
    fireEvent.change(input, { target: { value: after } });
    act(() => w.controls.selectTab('sql'));
    await act(async () => delayed.release({ success: true }));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(w.controls.getSelectedTabId()).toBe('sql');
    expect(input).toHaveValue(after);
    expect(w.revision(kind)).toBe(0);
    expect(w.page(kind).id).toBe(id);
    const field = isTimer ? 'schedule' : 'command';
    expect(w.page(kind).code[field]).toBe(after);
    expect(w.page(kind).savedCode[field]).toBe(before);
    expect(screen.getByTestId('main-tab-' + id)).toHaveAttribute('data-file-state', 'unsaved');
});

test.each(['key', 'token'] as const)('%s 발급 중 입력과 한 번만 볼 수 있는 결과는 생성 버튼을 다시 눌러도 남는다', async kind => {
    const w = workspace();
    const prefix = kind === 'key' ? 'certificate' : 'token';
    const issue = (kind === 'key' ? genKey : genApiToken) as jest.Mock;
    const issued = gate();
    issue.mockReturnValueOnce(issued.promise);
    w.open(kind, detailFields(kind));
    const name = screen.getByTestId(prefix + '-name');
    fireEvent.change(name, { target: { value: 'first' } });
    const button = screen.getByTestId(prefix + '-create-submit');
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.change(name, { target: { value: 'second' } });
    const item = { id: 0, name: 'first', user: 'sys', hint: 'test' };
    await act(async () => issued.release(kind === 'key'
        ? { success: true, ...item, certificate: 'one-time', privateKey: 'sample', serverKey: 'demo' }
        : { success: true, data: { ...item, token: 'one-time' } }));
    expect(issue).toHaveBeenCalledTimes(1);
    w.open(kind, detailFields(kind));
    expect(screen.getByTestId(prefix + '-name')).toHaveValue('second');
    expect(screen.getByText('one-time')).toBeInTheDocument();
    expect(w.page(kind).savedCode).toBe(false);
    expect(w.controls.active[kind]).toBeUndefined();
});

test.each(['timer', 'bridge', 'subscriber'] as const)('%s 생성 응답을 기다리는 동안 새로 입력한 이름과 미저장 표시를 유지한다', async kind => {
    const w = workspace();
    const submit = { timer: genTimer, bridge: genBridge, subscriber: genSubr }[kind] as jest.Mock;
    const created = gate();
    submit.mockReturnValueOnce(created.promise);
    w.open(kind, { ...detailFields(kind), code: kind === 'subscriber' ? { bridge, subr: {} } : undefined });
    const input = kind === 'subscriber' ? screen.getAllByRole('textbox')[0] : screen.getByTestId(kind + '-name');
    fireEvent.change(input, { target: { value: 'first' } });
    const button = screen.getByText('Create');
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.change(input, { target: { value: 'second' } });
    await act(async () => created.release({ success: true, id: 0 }));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('second');
    expect(w.page(kind).mode).toBe('create');
    expect(screen.getByTestId('main-tab-' + w.page(kind).id)).toHaveAttribute('data-file-state', 'unsaved');
});

test('A → B → A를 거쳐도 처음 보낸 저장 응답은 새 A 초안을 덮지 않는다', async () => {
    const w = workspace();
    const readback = gate();
    (modTimer as jest.Mock).mockResolvedValueOnce({ success: true });
    (getTimerItem as jest.Mock).mockReturnValueOnce(readback.promise);
    w.open('timer', fields('timer', 0));
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    expect(getTimerItem).toHaveBeenCalledWith(0);
    w.open('timer', fields('timer', 1));
    w.open('timer', fields('timer', 0));
    fireEvent.change(screen.getByTestId('timer-detail-schedule'), { target: { value: '@every 4h' } });
    fireEvent.click(screen.getByText('Save'));
    expect(modTimer).toHaveBeenCalledTimes(1);
    await act(async () => readback.release({ success: true, data: { ...timer, schedule: '@every 3h' } }));
    expect(w.page('timer').code.schedule).toBe('@every 4h');
    expect(w.page('timer').savedCode.schedule).toBe('@every 1h');
    expect(screen.getByTestId('timer-detail-schedule')).toHaveValue('@every 4h');
});

test('셸 삭제 뒤 서버가 새로 돌려준 편집 가능한 항목으로 이동한다', async () => {
    const w = workspace();
    w.open('shell-manage', fields('shell-manage', 0));
    const id = w.page('shell-manage').id;
    (removeShell as jest.Mock).mockResolvedValueOnce({ success: true });
    (getLogin as jest.Mock).mockResolvedValueOnce({ success: true, shells: [
        { ...shell, id: 'system', attributes: [{ editable: false }] },
        { ...shell, id: 'new', label: 'server' },
    ] });
    fireEvent.click(screen.getByTestId('shell-delete'));
    await act(async () => { fireEvent.click(screen.getByText('OK')); });
    expect(w.page('shell-manage')).toMatchObject({ id, code: { id: 'new' }, name: 'SHELL: server' });
});

test('목록 조회 중 삭제 등으로 상세 대상이 바뀌면 앞서 요청한 탭 열기를 폐기한다', async () => {
    const w = workspace();
    const delayed = gate();
    w.open('timer', fields('timer', 0));
    const request = w.controls.load('timer', async () => {
        await delayed.promise;
        return fields('timer', 0);
    });
    const before = w.page('timer');
    act(() => { w.controls.replaceTabById(before.id, { ...before, ...fields('timer', 1) }); });
    await act(async () => {
        delayed.release(undefined);
        await request;
    });
    expect(w.page('timer').code.id).toBe(1);
    expect(w.revision('timer')).toBe(1);
});

test('타이머와 셸 저장 중 다른 항목으로 전환해도 같은 세션의 목록은 갱신되고 B 화면은 유지된다', async () => {
    const w = workspace();
    const timerSave = gate();
    const shellSave = gate();
    (modTimer as jest.Mock).mockReturnValueOnce(timerSave.promise);
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: { ...timer, id: 0, name: 'zero', schedule: '@every 3h' } });
    w.open('timer', fields('timer', 0));
    fireEvent.change(screen.getByTestId('timer-detail-schedule'), { target: { value: '@every 3h' } });
    fireEvent.click(screen.getByText('Save'));
    w.open('timer', fields('timer', 1));
    await act(async () => timerSave.release({ success: true }));
    expect(w.page('timer').code.id).toBe(1);
    expect(w.controls.lists.timer?.find((item: any) => item.id === 0)?.schedule).toBe('@every 3h');

    (postShell as jest.Mock).mockReturnValueOnce(shellSave.promise);
    (getLogin as jest.Mock).mockResolvedValueOnce({
        success: true,
        shells: [{ ...shell, id: 0, label: 'zero', command: '/bin/bash' }, { ...shell, id: 1, label: 'one', command: 'other' }],
    });
    w.open('shell-manage', fields('shell-manage', 0));
    fireEvent.change(screen.getByTestId('shell-command'), { target: { value: '/bin/bash' } });
    fireEvent.click(within(screen.getByTestId('shell-form')).getByText('Save'));
    w.open('shell-manage', fields('shell-manage', 1));
    await act(async () => shellSave.release({ success: true }));
    expect(w.page('shell-manage').code.id).toBe(1);
    expect(w.controls.lists.shell?.find((item: any) => item.id === 0)?.command).toBe('/bin/bash');
});

test('토큰·인증서 발급 및 셸 복사 중 다른 항목을 선택해도 같은 세션 목록은 갱신되고 발급값은 새 화면에 노출되지 않는다', async () => {
    const w = workspace();
    const tokGate = gate(), keyGate = gate(), copyGate = gate();
    (genApiToken as jest.Mock).mockReturnValueOnce(tokGate.promise);
    (getApiTokens as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }, { id: 9, name: 'issued-tok' }] });
    w.open('token', detailFields('TOKEN'));
    fireEvent.change(screen.getByTestId('token-name'), { target: { value: 'issued-tok' } });
    fireEvent.click(screen.getByTestId('token-create-submit'));
    w.open('token', fields('token', 1));
    await act(async () => tokGate.release({ success: true, data: { id: 9, name: 'issued-tok', token: 'secret-tok' } }));
    expect(w.page('token').code.id).toBe(1);
    expect(w.controls.lists.token?.some((item: any) => item.id === 9)).toBe(true);
    expect(screen.queryByText('secret-tok')).not.toBeInTheDocument();

    (genKey as jest.Mock).mockReturnValueOnce(keyGate.promise);
    (getKeyList as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }, { id: 9, name: 'issued-key' }] });
    w.open('key', detailFields('CERT'));
    fireEvent.change(screen.getByTestId('certificate-name'), { target: { value: 'issued-key' } });
    fireEvent.click(screen.getByTestId('certificate-create-submit'));
    w.open('key', fields('key', 1));
    await act(async () => keyGate.release({ success: true, id: 9, name: 'issued-key', certificate: 'secret-cert' }));
    expect(w.page('key').code.id).toBe(1);
    expect(w.controls.lists.key?.some((item: any) => item.id === 9)).toBe(true);
    expect(screen.queryByText('secret-cert')).not.toBeInTheDocument();

    (copyShell as jest.Mock).mockReturnValueOnce(copyGate.promise);
    (getLogin as jest.Mock).mockResolvedValueOnce({
        success: true,
        shells: [{ ...shell, id: 1, label: 'one' }, { ...shell, id: 'COPY', label: 'copied' }],
    });
    w.open('shell-manage', fields('shell-manage', 0));
    fireEvent.click(screen.getByText('Make a copy'));
    w.open('shell-manage', fields('shell-manage', 1));
    await act(async () => copyGate.release({ success: true, data: { ...shell, id: 'copy', label: 'copied' } }));
    expect(w.page('shell-manage').code.id).toBe(1);
    expect(w.controls.lists.shell?.some((item: any) => item.id === 'COPY')).toBe(true);
});

test('삭제 요청 중 다른 항목을 선택해도 같은 세션 목록에서 삭제 항목이 제거되고, 로그아웃 뒤에는 목록을 건드리지 않는다', async () => {
    const w = workspace();
    const timerDel = gate(), shellDel = gate(), bridgeDel = gate(), tokDel = gate(), keyDel = gate();
    (delTimer as jest.Mock).mockReturnValueOnce(timerDel.promise);
    (getTimer as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ ...timer, id: 1, name: 'one' }] });
    w.open('timer', fields('timer', 0));
    fireEvent.click(within(screen.getByTestId('timer-detail')).getByText('Delete'));
    fireEvent.click(screen.getByText('OK'));
    w.open('timer', fields('timer', 1));
    await act(async () => timerDel.release({ success: true }));
    expect(w.page('timer').code.id).toBe(1);
    expect(w.controls.lists.timer?.map((item: any) => item.id)).toEqual([1]);

    (removeShell as jest.Mock).mockReturnValueOnce(shellDel.promise);
    (getLogin as jest.Mock).mockResolvedValueOnce({ success: true, shells: [{ ...shell, id: 1, label: 'one' }] });
    w.open('shell-manage', fields('shell-manage', 0));
    fireEvent.click(screen.getByTestId('shell-delete'));
    fireEvent.click(screen.getByText('OK'));
    w.open('shell-manage', fields('shell-manage', 1));
    await act(async () => shellDel.release({ success: true }));
    expect(w.page('shell-manage').code.id).toBe(1);
    expect(w.controls.lists.shell?.map((item: any) => item.id)).toEqual([1]);

    (delBridge as jest.Mock).mockReturnValueOnce(bridgeDel.promise);
    w.open('bridge', fields('bridge', 0));
    fireEvent.click(within(screen.getByTestId('bridge-detail')).getByText('Delete'));
    fireEvent.click(screen.getByText('OK'));
    w.open('bridge', fields('bridge', 1));
    await act(async () => bridgeDel.release({ success: true }));
    expect(w.page('bridge').code.name).toBe('one');
    expect(w.controls.lists.bridge?.map((item: any) => item.name)).toEqual(['one']);

    (delApiToken as jest.Mock).mockReturnValueOnce(tokDel.promise);
    (getApiTokens as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }] });
    w.open('token', fields('token', 0));
    fireEvent.click(within(screen.getByTestId('token-detail')).getByText('Delete'));
    fireEvent.click(screen.getByText('OK'));
    w.open('token', fields('token', 1));
    await act(async () => tokDel.release({ success: true }));
    expect(w.page('token').code.id).toBe(1);
    expect(w.controls.lists.token?.map((item: any) => item.id)).toEqual([1]);

    (delKey as jest.Mock).mockReturnValueOnce(keyDel.promise);
    (getKeyList as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }] });
    w.open('key', fields('key', 0));
    fireEvent.click(within(screen.getByTestId('certificate-detail')).getByText('Delete'));
    fireEvent.click(screen.getByText('OK'));
    w.open('key', fields('key', 1));
    await act(async () => keyDel.release({ success: true }));
    expect(w.page('key').code.id).toBe(1);
    expect(w.controls.lists.key?.map((item: any) => item.id)).toEqual([1]);

    // Logout boundary: late save response does NOT call getTimerItem or mutate gTimerList
    const afterLogout = gate();
    (modTimer as jest.Mock).mockReturnValueOnce(afterLogout.promise);
    w.open('timer', fields('timer', 1));
    fireEvent.click(within(screen.getByTestId('timer-detail')).getByText('Save'));
    act(() => exitTabSession(SessionExitReason.Logout));
    const beforeCalls = (getTimerItem as jest.Mock).mock.calls.length;
    await act(async () => afterLogout.release({ success: true }));
    expect(getTimerItem).toHaveBeenCalledTimes(beforeCalls);
});

test.each(['save-then-toggle', 'toggle-then-save'] as const)('타이머 저장과 시작·정지(%s)는 서로 잠그지 않고 중복 토글만 무시로 반환한다', async order => {
    const runningTimer = { id: 7, name: 'job', type: 'TIMER', state: 'RUNNING', task: '/a.tql', schedule: '@every 1h', autoStart: false, continueOnError: false };
    const stoppedTimer = { ...runningTimer, schedule: '@every 2h', state: 'STOP' };
    const w = workspace();
    let toggle!: ReturnType<typeof useTimerStateAction>['toggleTimerState'];
    function ToggleProbe() {
        toggle = useTimerStateAction().toggleTimerState;
        return null;
    }
    const probe = render(<TabsTestRoot><ToggleProbe /></TabsTestRoot>);

    const saveGate = gate();
    const toggleGate = gate();
    (modTimer as jest.Mock).mockReturnValueOnce(saveGate.promise);
    (sendTimerCommand as jest.Mock).mockReturnValueOnce(toggleGate.promise);
    (getTimerItem as jest.Mock).mockResolvedValue({ success: true, data: stoppedTimer });

    w.open('timer', detailFields('TIMER', runningTimer));
    const form = within(screen.getByTestId('timer-detail'));
    fireEvent.change(form.getByTestId('timer-detail-schedule'), { target: { value: '@every 2h' } });

    const toggleSwitch = screen.getByTestId('timer-detail').querySelector('.page-switch-label') as HTMLElement;
    if (order === 'save-then-toggle') {
        fireEvent.click(form.getByText('Save'));
        fireEvent.click(toggleSwitch);
    } else {
        fireEvent.click(toggleSwitch);
        fireEvent.click(form.getByText('Save'));
    }
    expect(modTimer).toHaveBeenCalledTimes(1);
    expect(sendTimerCommand).toHaveBeenCalledTimes(1);

    await act(async () => {
        saveGate.release({ success: true });
        toggleGate.release({ success: true });
    });

    // Duplicate concurrent toggle on the same timer returns ignored instead of claiming success.
    const dupGate = gate();
    (sendTimerCommand as jest.Mock).mockReturnValueOnce(dupGate.promise);
    let first!: Promise<any>;
    let second!: Promise<any>;
    act(() => {
        first = toggle(runningTimer);
        second = toggle(runningTimer);
    });
    expect(await second).toEqual({ success: false, ignored: true });
    await act(async () => { dupGate.release({ success: true }); await first; });
    expect(sendTimerCommand).toHaveBeenCalledTimes(2);
    probe.unmount();
});

test.each([
    ['STOP', 'RUNNING', 'start', 'stop'],
    ['RUNNING', 'STOP', 'stop', 'start'],
] as const)('상세 탭 없이 토글한 뒤 응답 전에 같은 타이머 상세를 열어도 최신 상태(%s→%s)가 반영돼 다음 명령이 반복되지 않는다', async (beforeState, afterState, firstCmd, secondCmd) => {
    const initial = { id: 7, name: 'job', type: 'TIMER', state: beforeState, task: '/a.tql', schedule: '@every 1h', autoStart: false, continueOnError: false };
    const updated = { ...initial, state: afterState };
    let toggleInWorkspace!: ReturnType<typeof useTimerStateAction>['toggleTimerState'];
    let openInWorkspace!: ReturnType<typeof useManagementTabs>['open'];
    let getBoardsInWorkspace!: ReturnType<typeof useReadTabsTransaction>['getBoards'];
    function Host() {
        toggleInWorkspace = useTimerStateAction().toggleTimerState;
        openInWorkspace = useManagementTabs().open;
        getBoardsInWorkspace = useReadTabsTransaction().getBoards;
        return <MainContent />;
    }
    const view = render(
        <TabsTestRoot initialBoards={[{ id: 'sql', type: 'sql', name: 'SQL', path: '', code: '', savedCode: '' }] as any} initialSelectedTab="sql">
            <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Host />
            </MemoryRouter>
        </TabsTestRoot>
    );

    const firstGate = gate();
    (sendTimerCommand as jest.Mock).mockReturnValueOnce(firstGate.promise);
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: updated });

    let pendingToggle!: Promise<any>;
    act(() => { pendingToggle = toggleInWorkspace(initial); });
    expect(sendTimerCommand).toHaveBeenLastCalledWith(firstCmd, 7);

    // Open detail tab from stale sidebar item while the toggle is still in flight.
    act(() => { openInWorkspace('timer', detailFields('TIMER', initial)); });
    await act(async () => {
        firstGate.release({ success: true });
        await pendingToggle;
    });

    const timerBoard = getBoardsInWorkspace().find(board => board.type === 'timer')!;
    expect(timerBoard.code.state).toBe(afterState);
    expect(timerBoard.savedCode.state).toBe(afterState);

    // Clicking the detail switch now sends the opposite command rather than repeating firstCmd.
    (sendTimerCommand as jest.Mock).mockResolvedValueOnce({ success: true });
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: initial });
    const detail = screen.getAllByTestId('timer-detail').at(-1)!;
    const toggleSwitch = detail.querySelector('.page-switch-label') as HTMLElement;
    await act(async () => { fireEvent.click(toggleSwitch); });
    expect(sendTimerCommand).toHaveBeenLastCalledWith(secondCmd, 7);
    view.unmount();
});

test('브리지 연결 검사 대기 중 Command를 입력해도 연결 검사 실패 결과를 표시하고 입력을 유지한다', async () => {
    const w = workspace();
    const sqlite = { name: 'db', type: 'SQLITE', path: 'test.db' };
    w.open('bridge', detailFields('BRIDGE', sqlite));
    const detail = () => within(screen.getByTestId('bridge-detail'));

    (commandBridge as jest.Mock).mockResolvedValueOnce({ success: true, data: { success: true } });
    await act(async () => { fireEvent.click(detail().getByTestId('bridge-test')); });
    expect(detail().getByText('success')).toBeInTheDocument();

    const failGate = gate();
    (commandBridge as jest.Mock).mockReturnValueOnce(failGate.promise);
    fireEvent.click(detail().getByTestId('bridge-test'));
    fireEvent.click(detail().getByText('Command'));
    const textarea = screen.getByTestId('bridge-detail').querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'SELECT 1' } });
    await act(async () => { failGate.release({ success: false, statusText: 'offline' }); });

    expect(detail().getByText('offline')).toBeInTheDocument();
    expect(detail().queryByText('success')).not.toBeInTheDocument();
    expect(textarea).toHaveValue('SELECT 1');

    // Switching to another bridge while Test is pending still discards the old bridge's result.
    const staleGate = gate();
    (commandBridge as jest.Mock).mockReturnValueOnce(staleGate.promise);
    fireEvent.click(detail().getByTestId('bridge-test'));
    w.open('bridge', detailFields('BRIDGE', { name: 'other', type: 'SQLITE', path: 'other.db' }));
    await act(async () => { staleGate.release({ success: false, statusText: 'stale-error' }); });
    expect(detail().queryByText('stale-error')).not.toBeInTheDocument();
});

test('브리지 연결 확인 대기 중 보낸 Command 조회는 차단되지 않고 별도로 전송된다', async () => {
    const w = workspace();
    w.open('bridge', detailFields('BRIDGE', { name: 'db', type: 'SQLITE', path: 'test.db' }));
    const detail = () => within(screen.getByTestId('bridge-detail'));

    fireEvent.click(detail().getByText('Command'));
    const textarea = screen.getByTestId('bridge-detail').querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'SELECT 1' } });

    const testGate = gate();
    const cmdGate = gate();
    (commandBridge as jest.Mock).mockReturnValueOnce(testGate.promise).mockReturnValueOnce(cmdGate.promise);
    fireEvent.click(detail().getByTestId('bridge-test'));
    fireEvent.click(detail().getByTestId('bridge-test'));
    fireEvent.click(detail().getByText('Send'));

    expect(commandBridge).toHaveBeenCalledTimes(2);
    expect(commandBridge).toHaveBeenNthCalledWith(1, 'test', 'db', undefined);
    expect(commandBridge).toHaveBeenNthCalledWith(2, 'query', 'db', 'SELECT 1');

    await act(async () => {
        testGate.release({ success: true, data: { success: true } });
        cmdGate.release({ success: true, data: { rows: [[1]] } });
    });
});

test('타이머 생성 대기 중 +로 연 새 양식에서 다른 타이머를 제출하면 두 번째 생성도 전송된다', async () => {
    const w = workspace();
    const firstGate = gate();
    const secondGate = gate();
    (genTimer as jest.Mock).mockReturnValueOnce(firstGate.promise).mockReturnValueOnce(secondGate.promise);

    w.open('timer', detailFields('TIMER'));
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'timer-a' } });
    fireEvent.click(screen.getByText('Create'));
    fireEvent.click(screen.getByText('Create'));
    expect(genTimer).toHaveBeenCalledTimes(1);

    // Clicking '+' opens a fresh create form (remountRevision increments) that can submit independently.
    w.open('timer', detailFields('TIMER'));
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'timer-b' } });
    fireEvent.click(screen.getByText('Create'));
    expect(genTimer).toHaveBeenCalledTimes(2);
    expect((genTimer as jest.Mock).mock.calls.map(call => call[1])).toEqual(['timer-a', 'timer-b']);

    await act(async () => {
        firstGate.release({ success: true, id: 10 });
        secondGate.release({ success: true, id: 11 });
    });
});

test('타이머 생성 탭을 닫고 새로 연 생성 탭에서 다른 타이머를 제출해도 잠금 충돌 없이 전송된다', async () => {
    const w = workspace();
    const firstGate = gate();
    const secondGate = gate();
    (genTimer as jest.Mock).mockReturnValueOnce(firstGate.promise).mockReturnValueOnce(secondGate.promise);

    w.open('timer', detailFields('TIMER'));
    const firstTabId = w.page('timer').id;
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'timer-a' } });
    fireEvent.click(screen.getByText('Create'));
    expect(genTimer).toHaveBeenCalledTimes(1);

    // Close the pending create tab and open a brand-new create tab (new ownerTabId, remountRevision=0).
    act(() => { w.controls.closeTab(firstTabId); });
    w.open('timer', detailFields('TIMER'));
    expect(w.page('timer').id).not.toBe(firstTabId);
    expect(w.revision('timer')).toBe(0);
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'timer-b' } });
    fireEvent.click(screen.getByText('Create'));
    expect(genTimer).toHaveBeenCalledTimes(2);
    expect((genTimer as jest.Mock).mock.calls.map(call => call[1])).toEqual(['timer-a', 'timer-b']);

    await act(async () => {
        firstGate.release({ success: true, id: 10 });
        secondGate.release({ success: true, id: 11 });
    });
});

test('관리 항목 삭제 완료 후 자동 전환이 진행 중이던 다른 항목 열기를 취소하지 않는다', async () => {
    const w = workspace();
    const cases = [
        {
            kind: 'timer' as const, prefix: 'TIMER', testId: 'timer-detail',
            item0: { ...timer, id: 0, name: 'zero' }, item1: { ...timer, id: 1, name: 'one' }, item2: { ...timer, id: 2, name: 'two' },
            setupDelete: (p: Promise<any>) => {
                (delTimer as jest.Mock).mockReturnValueOnce(p);
                (getTimer as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ ...timer, id: 1, name: 'one' }, { ...timer, id: 2, name: 'two' }] });
            },
            idOf: (code: any) => code.id, expected: 2,
        },
        {
            kind: 'bridge' as const, prefix: 'BRIDGE', testId: 'bridge-detail',
            item0: { ...bridge, name: 'zero' }, item1: { ...bridge, name: 'one' }, item2: { ...bridge, name: 'two' },
            setupDelete: (p: Promise<any>) => { (delBridge as jest.Mock).mockReturnValueOnce(p); },
            idOf: (code: any) => code.name, expected: 'two',
        },
        {
            kind: 'key' as const, prefix: 'CERT', testId: 'certificate-detail',
            item0: { id: 0, name: 'zero', notBefore: 0, notAfter: 9999999999 },
            item1: { id: 1, name: 'one', notBefore: 0, notAfter: 9999999999 },
            item2: { id: 2, name: 'two', notBefore: 0, notAfter: 9999999999 },
            setupDelete: (p: Promise<any>) => {
                (delKey as jest.Mock).mockReturnValueOnce(p);
                (getKeyList as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] });
            },
            idOf: (code: any) => code.id, expected: 2,
        },
        {
            kind: 'token' as const, prefix: 'TOKEN', testId: 'token-detail',
            item0: { id: 0, name: 'zero', user: 'sys', hint: 'h0', createdAt: 0, notAfter: 9999999999 },
            item1: { id: 1, name: 'one', user: 'sys', hint: 'h1', createdAt: 0, notAfter: 9999999999 },
            item2: { id: 2, name: 'two', user: 'sys', hint: 'h2', createdAt: 0, notAfter: 9999999999 },
            setupDelete: (p: Promise<any>) => {
                (delApiToken as jest.Mock).mockReturnValueOnce(p);
                (getApiTokens as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] });
            },
            idOf: (code: any) => code.id, expected: 2,
        },
        {
            kind: 'shell-manage' as const, prefix: 'SHELL', testId: 'shell-form',
            item0: { ...shell, id: 0, label: 'zero' }, item1: { ...shell, id: 1, label: 'one' }, item2: { ...shell, id: 2, label: 'two' },
            setupDelete: (p: Promise<any>) => {
                (removeShell as jest.Mock).mockReturnValueOnce(p);
                (getLogin as jest.Mock).mockResolvedValueOnce({
                    success: true,
                    shells: [{ ...shell, id: 1, label: 'one' }, { ...shell, id: 2, label: 'two' }],
                });
            },
            idOf: (code: any) => code.id, expected: 2,
        },
    ];

    for (const c of cases) {
        const delGate = gate();
        const loadGate = gate();
        c.setupDelete(delGate.promise);
        w.open(c.kind, detailFields(c.prefix, c.item0));
        fireEvent.click(within(screen.getByTestId(c.testId)).getByText('Delete'));
        fireEvent.click(screen.getByText('OK'));

        // Start loading item2 while item0 deletion is still in flight.
        let pendingLoad!: Promise<void>;
        act(() => { pendingLoad = w.controls.load(c.kind, () => loadGate.promise as Promise<ReturnType<typeof detailFields>>); });

        // Item0 deletion completes first and transitions the tab to item1 via commitSave.
        await act(async () => { delGate.release({ success: true }); });
        expect(c.idOf(w.page(c.kind).code)).toBe(c.idOf(c.item1));

        // The pending load of item2 must NOT have been cancelled by item0's deletion transition.
        await act(async () => {
            loadGate.release(detailFields(c.prefix, c.item2));
            await pendingLoad;
        });
        expect(c.idOf(w.page(c.kind).code)).toBe(c.expected);
    }
});

test('타이머 토글 응답이 외부에서 바뀐 주기를 반환하면 저장 표시를 맞추고, 동시 로컬 저장 뒤 늦은 토글 조회는 새 저장 기준을 되돌리지 않는다', async () => {
    const w = workspace();
    const initial = { ...timer, id: 7, name: 'job', state: 'STOP', schedule: '@every 1h' };
    const serverChanged = { ...initial, state: 'RUNNING', schedule: '@every 2h' };

    // Case 1: out-of-band schedule change (1h -> 2h) while screen stays at 1h => becomes unsaved.
    w.open('timer', detailFields('TIMER', initial));
    (sendTimerCommand as jest.Mock).mockResolvedValueOnce({ success: true });
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: serverChanged });
    const toggleSwitch = () => screen.getByTestId('timer-detail').querySelector('.page-switch-label') as HTMLElement;
    await act(async () => { fireEvent.click(toggleSwitch()); });
    expect(w.page('timer').code.schedule).toBe('@every 1h');
    expect(w.page('timer').savedCode.schedule).toBe('@every 2h');
    expect(isBoardSaved(w.page('timer'))).toBe(false);

    // Case 2: screen already matches server's new 2h => becomes saved.
    const form = () => within(screen.getByTestId('timer-detail'));
    fireEvent.change(form().getByTestId('timer-detail-schedule'), { target: { value: '@every 2h' } });
    (sendTimerCommand as jest.Mock).mockResolvedValueOnce({ success: true });
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: { ...serverChanged, state: 'STOP' } });
    await act(async () => { fireEvent.click(toggleSwitch()); });
    expect(isBoardSaved(w.page('timer'))).toBe(true);

    // Case 3: concurrent local Save (2h -> 3h) finishes while toggle's pre-save getTimerItem (2h) is in flight.
    const toggleInfoGate = gate();
    const saveModGate = gate();
    const saved3h = { ...initial, state: 'STOP', schedule: '@every 3h' };
    (sendTimerCommand as jest.Mock).mockResolvedValueOnce({ success: true });
    (getTimerItem as jest.Mock).mockReturnValueOnce(toggleInfoGate.promise);
    fireEvent.click(toggleSwitch());
    await act(async () => { await Promise.resolve(); });

    fireEvent.change(form().getByTestId('timer-detail-schedule'), { target: { value: '@every 3h' } });
    (modTimer as jest.Mock).mockReturnValueOnce(saveModGate.promise);
    (getTimerItem as jest.Mock).mockResolvedValueOnce({ success: true, data: saved3h });
    fireEvent.click(form().getByText('Save'));
    await act(async () => { saveModGate.release({ success: true }); });
    expect(w.page('timer').savedCode.schedule).toBe('@every 3h');

    // Now the stale pre-save toggle getTimerItem (2h, RUNNING) resolves: must update state without reverting schedule 3h.
    await act(async () => { toggleInfoGate.release({ success: true, data: { ...serverChanged, state: 'RUNNING' } }); });
    expect(w.page('timer').code.state).toBe('RUNNING');
    expect(w.page('timer').savedCode.schedule).toBe('@every 3h');
    expect(w.page('timer').savedCode.state).toBe('RUNNING');
    expect(isBoardSaved(w.page('timer'))).toBe(true);
});
