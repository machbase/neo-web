import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { exitTabSession, SessionExitReason, useManagementTabs, useSelectedTabId, useTabBoards, useTabMetaById, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { createCamera, deleteCamera, getCamera, getCameraDetectObjects, getDetects, updateCamera, updateCameraDetectObjects } from '@/api/repository/mediaSvr';
import { loadCameras } from '@/components/dashboard/panels/video/utils/api';
import { Toast } from '@/design-system/components';
import { CameraSide } from './index';
import { CameraPage } from './cameraPage';
import { cameraDetail } from './cameraTab';

jest.mock('@/api/repository/mediaSvr', () => ({
    createCamera: jest.fn(), deleteCamera: jest.fn(), getCamera: jest.fn(), updateCamera: jest.fn(),
    getMediaServerConfig: jest.fn(async () => [server]),
    getCamerasHealth: jest.fn(async () => ({ success: true, data: { cameras: [{ name: 'B', status: 'stopped' }], stopped: 1, running: 0, total: 1 } })),
    getTables: jest.fn(async () => ({ success: true, data: { tables: ['video'] } })),
    getDetects: jest.fn(async () => ({ success: true, data: { detect_objects: ['person', 'car'] } })),
    getEventRules: jest.fn(async () => ({ success: true, data: { event_rules: [] } })),
    updateCameraDetectObjects: jest.fn(),
    getCameraDetectObjects: jest.fn(async () => ({ success: true, data: { camera_id: 'A', detect_objects: ['person'] } })),
    getCameraStatus: jest.fn(async () => ({ success: true, data: { status: 'stopped' } })),
}));
jest.mock('@/components/dashboard/panels/video/utils/api', () => ({
    ...jest.requireActual('@/components/dashboard/panels/video/utils/api'),
    loadCameras: jest.fn(async () => [{ id: 'B', label: 'Camera B' }]),
    getCameraEventCount: jest.fn(async () => 0),
}));
jest.mock('./CameraLivePreview', () => ({ CameraLivePreview: () => null }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { success: jest.fn(), error: jest.fn() } }));

const server = { ip: 'localhost', port: 8080, alias: 'east' };
const camera = (id: string, url = 'rtsp://original') => ({
    success: true, elapse: '', data: { ...server, camera_id: id, table: 'video', name: id, rtsp_url: url, save_objects: true },
});
const urlInput = () => screen.getByPlaceholderText(/^rtsp:/);
const changeUrl = (value: string) => fireEvent.change(urlInput(), { target: { value } });

function workspace(withSidebar = false) {
    let tabs!: ReturnType<typeof useManagementTabs>;
    let boards!: ReturnType<typeof useTabBoards>;
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let selected!: string;
    function Host() {
        tabs = useManagementTabs();
        boards = useTabBoards();
        commands = useTabRuntimeCommands();
        selected = useSelectedTabId();
        const board = boards.find(item => item.type === 'camera');
        const meta = useTabMetaById(board?.id);
        return board ? <CameraPage key={meta?.remountRevision} ownerTabId={board.id} mode={board.mode} pCode={board.code} isActiveTab={selected === board.id} /> : null;
    }
    const sql = { id: 'sql', type: 'sql', code: 'select 42', savedCode: '' };
    render(<TabsTestRoot initialBoards={[sql] as any} initialSelectedTab="sql">
        {withSidebar && <CameraSide />}
        <Host />
    </TabsTestRoot>);
    return {
        load: (id: string) => tabs.load('camera', () => cameraDetail(server, id, 'edit')),
        loadMode: (id: string, mode: 'edit' | 'readonly') => tabs.load('camera', () => cameraDetail(server, id, mode)),
        loadOn: (target: typeof server, id: string) => tabs.load('camera', () => cameraDetail(target, id, 'edit')),
        create: () => tabs.open('camera', { name: 'CAMERA: New', mode: 'create', code: server, savedCode: server }),
        createOn: (target: typeof server) => tabs.open('camera', { name: 'CAMERA: New', mode: 'create', code: target, savedCode: target }),
        board: () => boards.find(board => board.type === 'camera')!,
        select: commands.selectTab,
        closeTab: commands.closeTab,
        requests: commands.getLatestRequestController,
        selected: () => boards.find(board => board.id === selected)!,
    };
}

async function startCreate(w: ReturnType<typeof workspace>) {
    let finish!: (result: Awaited<ReturnType<typeof createCamera>>) => void;
    jest.mocked(createCamera).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => w.create());
    fireEvent.change(screen.getByPlaceholderText('CAM-01'), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(createCamera).toHaveBeenCalledTimes(1);
    return finish;
}

async function selectCameraB() {
    const item = await screen.findByText('Camera B');
    let finish!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(camera('B', 'rtsp://B')); }));
    fireEvent.click(item);
    expect(getCamera).toHaveBeenLastCalledWith('B', expect.any(String));
    return finish;
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getCamera).mockReset().mockResolvedValue(camera('A'));
    jest.mocked(updateCamera).mockReset().mockResolvedValue(camera('A'));
    jest.mocked(getCameraDetectObjects).mockReset().mockResolvedValue({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person'] } });
});

test.each(['offline', 'failure', 'no data'])('상세 조회 실패(%s) 시 제목과 아이디만 유지하고 기본 설정을 전송하지 않는다', async failure => {
    if (failure === 'offline') jest.mocked(getCamera).mockRejectedValueOnce(new Error('offline'));
    else jest.mocked(getCamera).mockResolvedValueOnce({ success: failure === 'no data', elapse: '' });
    const w = workspace();
    await act(() => w.load('A'));
    const save = screen.getByRole('button', { name: 'Save' });
    await act(async () => { fireEvent.click(save); });
    expect(updateCamera).not.toHaveBeenCalled();
    expect(save).toBeDisabled();
    expect(w.board()).toMatchObject({ name: 'CAMERA: A', code: { camera_id: 'A', alias: 'east', detailLoaded: false } });
});

test.each(['create', 'edit'])('%s 요청을 보낸 뒤 입력한 주소는 다음 저장까지 남는다', async mode => {
    const w = workspace();
    const creating = mode === 'create';
    if (creating) {
        await act(async () => w.create());
        fireEvent.change(screen.getByPlaceholderText('CAM-01'), { target: { value: 'A' } });
    } else await act(() => w.load('A'));

    const submitted = camera('A', 'rtsp://submitted');
    let finish!: () => void;
    const pending = new Promise<typeof submitted>(resolve => { finish = () => resolve(submitted); });
    const submit = creating ? createCamera : updateCamera;
    jest.mocked(submit).mockReturnValueOnce(pending);
    jest.mocked(getCamera).mockResolvedValueOnce(submitted);
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: creating ? 'Create' : 'Save' }));
    expect(submit).toHaveBeenCalledTimes(1);
    changeUrl('rtsp://late');
    await act(async () => finish());

    expect(urlInput()).toHaveValue('rtsp://late');
    expect(urlInput()).toBeEnabled();
    expect(w.board()).toMatchObject({
        mode: 'edit', code: { camera_id: 'A', detailLoaded: true }, savedCode: { rtsp_url: 'rtsp://submitted' },
    });

    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://late'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ rtsp_url: 'rtsp://late' }), expect.any(String));
    expect(createCamera).toHaveBeenCalledTimes(creating ? 1 : 0);
    expect(w.board().mode).toBe('readonly');
});

test.each(['FFmpeg', '감지 결과 저장'])('저장 후 다시 조회하는 동안 바꾼 %s 설정을 유지한다', async field => {
    const w = workspace();
    await act(() => w.load('A'));
    let finish!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(camera('A')); }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    if (field === 'FFmpeg') {
        fireEvent.click(screen.getByText('FFmpeg configuration'));
        const command = screen.getByPlaceholderText('Leave empty for server default');
        fireEvent.change(command, { target: { value: 'new command' } });
    } else {
        fireEvent.click(screen.getByRole('checkbox', { name: /Save detection results/ }));
    }
    await act(async () => finish());
    expect(w.board().mode).toBe('edit');
    if (field === 'FFmpeg') expect(screen.getByPlaceholderText('Leave empty for server default')).toHaveValue('new command');
    else expect(screen.getByRole('checkbox', { name: /Save detection results/ })).not.toBeChecked();
});

test('저장 직후 상세 조회가 실패해도 방금 저장한 주소와 기존 설정은 남는다', async () => {
    const w = workspace();
    await act(() => w.load('A'));
    changeUrl('rtsp://submitted');
    jest.mocked(updateCamera).mockResolvedValueOnce({ success: true, elapse: '' });
    jest.mocked(getCamera).mockRejectedValueOnce(new Error('offline'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(urlInput()).toHaveValue('rtsp://submitted');
    expect(w.board()).toMatchObject({ mode: 'readonly', savedCode: { detailLoaded: true, save_objects: true } });
});

test.each(['save', 'refetch'])('A의 %s 응답이 먼저 와도 나중에 선택한 B의 조회를 취소하지 않는다', async step => {
    const w = workspace(true);
    await act(() => w.load('A'));
    let saved!: () => void;
    const delay = () => new Promise<ReturnType<typeof camera>>(resolve => { saved = () => resolve(camera('A')); });
    if (step === 'save') jest.mocked(updateCamera).mockImplementationOnce(delay);
    else jest.mocked(getCamera).mockImplementationOnce(delay);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    const loaded = await selectCameraB();
    await act(async () => saved());
    expect(w.board()).toMatchObject({ mode: 'readonly', code: { camera_id: 'A' } });
    await act(async () => loaded());
    expect(w.board()).toMatchObject({ name: 'CAMERA: B', code: { camera_id: 'B' } });
    expect(urlInput()).toHaveValue('rtsp://B');
});

test('생성 중 SQL 탭에 다녀와도 발급받은 카메라 ID가 연결되고 다시 생성할 수 없다', async () => {
    const w = workspace();
    const finish = await startCreate(w);
    const id = w.board().id;
    const created = camera('cam-42');
    created.data.name = 'A';
    jest.mocked(getCamera).mockResolvedValueOnce(created);
    act(() => w.select('sql'));
    expect(w.selected()).toMatchObject({ type: 'sql', code: 'select 42' });
    act(() => w.select(id));
    await act(async () => finish(created));
    expect(getCamera).toHaveBeenCalledWith('cam-42', expect.any(String));
    expect(w.selected()).toMatchObject({ id, mode: 'readonly', code: { camera_id: 'cam-42', name: 'A' }, savedCode: { camera_id: 'cam-42' } });
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
    expect(createCamera).toHaveBeenCalledTimes(1);
});

test('생성 요청 중에는 이름만 잠그고 실패하면 다시 입력할 수 있다', async () => {
    const finish = await startCreate(workspace());
    const name = screen.getByPlaceholderText('CAM-01');
    expect(name).toBeDisabled();
    expect(urlInput()).toBeEnabled();
    await act(async () => finish({ success: false, reason: 'duplicate', elapse: '' }));
    expect(name).toBeEnabled();
    expect(name).toHaveValue('A');
});

test('생성 중 B를 열면 B를 유지하고 같은 서버의 목록에 A를 추가한다', async () => {
    const w = workspace(true);
    const finish = await startCreate(w);
    const loaded = await selectCameraB();
    await act(async () => loaded());
    const selected = w.selected();
    expect(selected.code.camera_id).toBe('B');
    await act(async () => finish(camera('A')));
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('Camera B')).toBeInTheDocument();
    expect(w.selected()).toBe(selected);
    expect(getCamera).toHaveBeenCalledTimes(1);
    expect(Toast.success).not.toHaveBeenCalled();
});

test('생성 중 로그아웃하면 이전 카메라를 목록에 추가하지 않는다', async () => {
    const w = workspace(true);
    const finish = await startCreate(w);
    await screen.findByText('Camera B');
    act(() => exitTabSession(SessionExitReason.Logout));
    await act(async () => finish(camera('A')));
    expect(screen.queryByText('A')).not.toBeInTheDocument();
    expect(screen.getByText('Camera B')).toBeInTheDocument();
    expect(Toast.success).not.toHaveBeenCalled();
});

async function changeEventTargets(action: string) {
    const targets = action === '추가' ? ['person', 'car'] : [];
    let finish!: () => void;
    jest.mocked(updateCameraDetectObjects).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: targets } });
    }));
    await act(async () => { fireEvent.click(screen.getByText('Create Rule')); });
    const modal = within(screen.getByTestId('modal-overlay'));
    if (action === '추가') {
        fireEvent.click(modal.getByText('+ Add more...'));
        fireEvent.click(screen.getByText('car'));
    } else {
        fireEvent.click(modal.getByText('✕'));
    }
    expect(updateCameraDetectObjects).toHaveBeenCalledWith('A', { detect_objects: targets }, expect.any(String));
    fireEvent.click(modal.getByText('Cancel'));
    return finish;
}

test.each(['추가', '삭제'])('A의 이벤트 감지 대상 %s 응답이 늦어도 다음에 선택한 B를 연다', async action => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const finish = await changeEventTargets(action);
    const loaded = await selectCameraB();
    await act(async () => finish());
    await act(async () => loaded());
    expect(w.selected().code.camera_id).toBe('B');
    expect(urlInput()).toHaveValue('rtsp://B');
});

test('B가 이미 열린 뒤 도착한 A의 이벤트 감지 변경 응답은 B를 다시 조회하지 않는다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const finish = await changeEventTargets('추가');
    const loaded = await selectCameraB();
    await act(async () => loaded());
    await act(async () => finish());
    expect(w.selected().code.camera_id).toBe('B');
    expect(getCameraDetectObjects).toHaveBeenCalledTimes(1);
});

test('이벤트 창만 닫고 같은 카메라에 남아 있으면 저장된 감지 대상을 다시 읽는다', async () => {
    const w = workspace();
    await act(() => w.load('A'));
    const finish = await changeEventTargets('추가');
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    await act(async () => finish());
    expect(screen.getByText('car')).toBeInTheDocument();
    expect(getCameraDetectObjects).toHaveBeenCalledTimes(2);
});

test('저장 중 이벤트 창에서 시작한 새로고침은 새 입력으로 취급하지 않는다', async () => {
    const w = workspace();
    await act(() => w.load('A'));
    const finish = await changeEventTargets('삭제');
    let saved!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => { saved = () => resolve(camera('A')); }));
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await act(async () => finish());
    expect(getCameraDetectObjects).toHaveBeenCalledTimes(2);
    await act(async () => saved());
    expect(w.board().mode).toBe('readonly');
});

test('A 생성 중 B 조회가 A 편집으로 취소되면 발급된 ID와 늦은 입력을 모두 보존한다', async () => {
    const w = workspace(true);
    const finishCreate = await startCreate(w);
    const finishB = await selectCameraB();
    changeUrl('rtsp://late');
    await act(async () => finishB());
    const created = camera('cam-42', 'rtsp://submitted');
    created.data.name = 'A';
    jest.mocked(getCamera).mockResolvedValueOnce(created);
    await act(async () => finishCreate(created));
    expect(w.board().mode).toBe('edit');
    expect(w.board().code.camera_id).toBe('cam-42');
    expect(urlInput()).toHaveValue('rtsp://late');
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
});

test('이벤트 창을 닫고 같은 카메라 A를 다시 열어도 성공한 감지 대상을 다시 읽는다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const finish = await changeEventTargets('추가');
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://original'));
    await act(() => w.load('A'));
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    await act(async () => finish());
    expect(screen.getByText('car')).toBeInTheDocument();
    expect(getCameraDetectObjects).toHaveBeenCalledTimes(2);
});

test('저장 중 추가 입력을 유지한 직후 같은 카메라 A를 다시 열어도 초안을 보존한다', async () => {
    const w = workspace();
    await act(() => w.load('A'));
    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve(camera('A', 'rtsp://submitted'));
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    changeUrl('rtsp://LATE');
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://submitted'));
    await act(async () => finishSave());
    expect(urlInput()).toHaveValue('rtsp://LATE');
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://submitted'));
    await act(() => w.load('A'));
    expect(urlInput()).toHaveValue('rtsp://LATE');
});

test('B 조회 대기 중 A 생성이 먼저 성공하면 cam-42를 즉시 연결해 중복 생성을 막고 B 조회도 유지한다', async () => {
    const w = workspace(true);
    const finishCreate = await startCreate(w);
    const finishB = await selectCameraB();
    const created = camera('cam-42', 'rtsp://submitted');
    created.data.name = 'A';
    jest.mocked(getCamera).mockResolvedValueOnce(created);
    await act(async () => finishCreate(created));
    expect(w.board()).toMatchObject({ mode: 'readonly', code: { camera_id: 'cam-42', detailLoaded: true } });
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
    expect(createCamera).toHaveBeenCalledTimes(1);

    await act(async () => finishB());
    expect(w.board()).toMatchObject({ name: 'CAMERA: B', code: { camera_id: 'B' } });
    expect(urlInput()).toHaveValue('rtsp://B');
});

test('A 생성 직후 상세 재조회가 B 대기 중 끝나도 cam-42를 즉시 반영하고 B 취소 시 cam-42를 유지한다', async () => {
    const w = workspace(true);
    const finishCreate = await startCreate(w);
    const id = w.board().id;
    const created = camera('cam-42', 'rtsp://submitted');
    created.data.name = 'A';
    let finishRefetch!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => { finishRefetch = () => resolve(created); }));
    await act(async () => finishCreate(created));
    const finishB = await selectCameraB();
    await act(async () => finishRefetch());
    expect(w.board()).toMatchObject({ id, mode: 'readonly', code: { camera_id: 'cam-42', detailLoaded: true } });
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();

    act(() => {
        w.select('sql');
        w.select(id);
    });
    await act(async () => finishB());
    expect(w.board()).toMatchObject({ id, mode: 'readonly', code: { camera_id: 'cam-42', detailLoaded: true } });
    expect(createCamera).toHaveBeenCalledTimes(1);
});

test('B 조회 대기 중 A 수정 저장이 먼저 성공하면 저장 기준을 즉시 갱신하고 B 취소 시 반영값을 유지한다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const id = w.board().id;
    const submitted = camera('A', 'rtsp://submitted');
    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => { finishSave = () => resolve(submitted); }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const finishB = await selectCameraB();
    jest.mocked(getCamera).mockResolvedValueOnce(submitted);
    await act(async () => finishSave());
    expect(w.board()).toMatchObject({ mode: 'readonly', savedCode: { rtsp_url: 'rtsp://submitted' } });

    act(() => {
        w.select('sql');
        w.select(id);
    });
    await act(async () => finishB());
    expect(w.board()).toMatchObject({ mode: 'readonly', code: { rtsp_url: 'rtsp://submitted' } });
});

test.each(['추가', '삭제'])('B 조회 대기 중 이벤트 감지 대상 %s가 성공하고 B가 취소되면 변경된 목록을 저장한다', async action => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const finishDetect = await changeEventTargets(action);
    const finishB = await selectCameraB();
    const expected = action === '추가' ? ['person', 'car'] : [];
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: expected } });
    await act(async () => finishDetect());
    await act(async () => { changeUrl('rtsp://late'); });
    await act(async () => finishB());
    expect(getCameraDetectObjects).toHaveBeenCalledTimes(2);
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://late'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith(
        'A',
        expect.objectContaining({
            rtsp_url: 'rtsp://late',
            detect_objects: action === '추가' ? ['person', 'car'] : undefined,
        }),
        expect.any(String),
    );
});

test.each(['edit', 'readonly'] as const)('%s 모드에서 이벤트 감지 추가가 같은 A의 Edit 재조회보다 먼저 끝나도 새 목록을 유지한다', async startMode => {
    const w = workspace(true);
    const withPerson = () => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(() => tabsLoad(w, startMode));
    const finishDetect = await changeEventTargets('추가');

    let finishReopen!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => { finishReopen = () => resolve(withPerson()); }));
    const reopen = w.load('A');
    jest.mocked(getCameraDetectObjects).mockResolvedValue({
        success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] },
    });
    await act(async () => finishDetect());
    await act(async () => {
        finishReopen();
        await reopen;
    });
    expect(screen.getByText('car')).toBeInTheDocument();
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ detect_objects: ['person', 'car'] }), expect.any(String));
});

function tabsLoad(w: ReturnType<typeof workspace>, mode: 'edit' | 'readonly') {
    return mode === 'edit' ? w.load('A') : w.loadMode('A', 'readonly');
}

test('저장 직후 상세 GET이 실패해도 JSON 동일 형식의 저장 기준을 유지해 다음 Edit에서 늦은 입력을 보존한다', async () => {
    const w = workspace();
    await act(() => w.load('A'));
    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve({ success: true, elapse: '' });
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const sentPayload = jest.mocked(updateCamera).mock.calls[0][1];
    const wireSaved = JSON.parse(JSON.stringify({ ...camera('A').data, ...sentPayload, camera_id: 'A' }));
    changeUrl('rtsp://LATE');
    jest.mocked(getCamera).mockRejectedValueOnce(new Error('offline'));
    await act(async () => finishSave());
    expect(urlInput()).toHaveValue('rtsp://LATE');

    jest.mocked(getCamera).mockResolvedValueOnce({ success: true, elapse: '', data: wireSaved });
    await act(() => w.load('A'));
    expect(urlInput()).toHaveValue('rtsp://LATE');
});

test('저장 중 같은 A의 재조회로 code 참조가 바뀌어도 추가 입력이 없으면 저장한 주소를 반영한다', async () => {
    const w = workspace();
    const camData = (url: string, detects: string[]) => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: url, save_objects: true, detect_objects: detects },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://original', ['person']));
    await act(() => w.load('A'));

    jest.mocked(updateCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    fireEvent.click(screen.getByText('+ Add more...'));
    await act(async () => { fireEvent.click(screen.getByText('car')); });

    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve(camData('rtsp://submitted', ['person', 'car']));
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Mid-save Edit A returns old URL + new detect_objects (changing board.code ref without user typing)
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://original', ['person', 'car']));
    await act(() => w.load('A'));

    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(async () => finishSave());
    expect(w.board()).toMatchObject({ mode: 'readonly', code: { rtsp_url: 'rtsp://submitted' } });

    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(() => w.load('A'));
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(() => w.load('A'));
    expect(urlInput()).toHaveValue('rtsp://submitted');
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ rtsp_url: 'rtsp://submitted' }), expect.any(String));
});

test('다른 서버(west)의 카메라 생성은 east 생성 대기 중에도 막히지 않는다', async () => {
    const w = workspace();
    const west = { ip: '10.0.0.2', port: 8081, alias: 'west' };
    const finishEast = await startCreate(w);
    let finishWest!: (result: Awaited<ReturnType<typeof createCamera>>) => void;
    jest.mocked(createCamera).mockImplementationOnce(() => new Promise(resolve => { finishWest = resolve; }));

    await act(async () => w.createOn(west));
    fireEvent.change(screen.getByPlaceholderText('CAM-01'), { target: { value: 'Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(createCamera).toHaveBeenCalledTimes(2);
    expect(createCamera).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Z' }), 'http://10.0.0.2:8081');

    const westCam = { success: true, elapse: '', data: { ...west, camera_id: 'cam-z', table: 'video', name: 'Z', rtsp_url: '' } };
    jest.mocked(getCamera).mockResolvedValueOnce(westCam);
    await act(async () => {
        finishEast(camera('cam-a'));
        finishWest(westCam);
    });
});

test('사이드바 Edit camera 메뉴 재조회보다 이벤트 감지 추가가 먼저 끝나도 새 목록을 유지한다', async () => {
    const { loadCameras } = jest.requireMock('@/components/dashboard/panels/video/utils/api');
    jest.mocked(loadCameras).mockResolvedValueOnce([{ id: 'A', label: 'Camera A' }]);
    const withPerson = () => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    const w = workspace(true);
    await act(() => w.load('A'));
    const item = await screen.findByText('Camera A');
    const finishDetect = await changeEventTargets('추가');

    let finishMenuLoad!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => { finishMenuLoad = () => resolve(withPerson()); }));
    fireEvent.contextMenu(item);
    fireEvent.click(screen.getByText('Edit camera'));
    jest.mocked(getCameraDetectObjects).mockResolvedValue({
        success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] },
    });
    await act(async () => finishDetect());
    await act(async () => finishMenuLoad());
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ detect_objects: ['person', 'car'] }), expect.any(String));
});

test('B 조회 대기 중 A 생성이 성공한 뒤 편집 없이 A 탭을 다시 선택해 B를 취소하면 cam-42가 연결된다', async () => {
    const w = workspace(true);
    const finishCreate = await startCreate(w);
    const id = w.board().id;
    const finishB = await selectCameraB();
    const created = camera('cam-42', 'rtsp://submitted');
    created.data.name = 'A';
    jest.mocked(getCamera).mockResolvedValueOnce(created);
    await act(async () => finishCreate(created));

    act(() => {
        w.select('sql');
        w.select(id);
    });
    await act(async () => finishB());
    expect(w.board()).toMatchObject({ id, mode: 'readonly', code: { camera_id: 'cam-42', detailLoaded: true } });
    expect(createCamera).toHaveBeenCalledTimes(1);
});

test.each(['추가', '삭제'])('readonly에서 Edit camera로 전환된 뒤 도착한 이벤트 감지 %s도 새 편집 화면에 반영되고 저장 전에 동기화된다', async action => {
    const w = workspace(true);
    const withPerson = () => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(() => w.loadMode('A', 'readonly'));
    const finishDetect = await changeEventTargets(action);

    // Edit camera finishes FIRST (remounting readonly -> edit with stale ['person'])
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(() => w.load('A'));

    // Now the in-flight detect write finishes, starting a delayed getCameraDetectObjects
    let finishGetDetects!: () => void;
    const expected = action === '추가' ? ['person', 'car'] : [];
    jest.mocked(getCameraDetectObjects).mockImplementationOnce(() => new Promise(resolve => {
        finishGetDetects = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: expected } });
    }));
    await act(async () => finishDetect());

    // Clicking Save even while getCameraDetectObjects is still in flight awaits the fresh list
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await act(async () => finishGetDetects());
    expect(updateCamera).toHaveBeenLastCalledWith(
        'A',
        expect.objectContaining({ detect_objects: action === '추가' ? ['person', 'car'] : undefined }),
        expect.any(String),
    );
});

test('감지 재조회 중 B 조회가 시작돼도 B 취소 뒤 새 감지 목록으로 저장한다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));
    const finishDetect = await changeEventTargets('추가');
    let finishGetDetects!: () => void;
    jest.mocked(getCameraDetectObjects).mockImplementationOnce(() => new Promise(resolve => {
        finishGetDetects = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    }));
    await act(async () => finishDetect());
    const finishB = await selectCameraB();
    await act(async () => finishGetDetects());
    changeUrl('rtsp://late');
    await act(async () => finishB());
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://late'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith(
        'A',
        expect.objectContaining({ rtsp_url: 'rtsp://late', detect_objects: ['person', 'car'] }),
        expect.any(String),
    );
});

test('닫은 카메라 탭의 감지 동기화가 새로 연 같은 카메라 탭의 본문 삭제를 되돌리지 않는다', async () => {
    const w = workspace(true);
    const withPerson = () => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    const withBoth = () => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person', 'car'] },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(withPerson());
    await act(() => w.load('A'));
    const oldId = w.board().id;
    const finishDetect = await changeEventTargets('추가');
    const finishB = await selectCameraB();
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    await act(async () => finishDetect());

    act(() => w.closeTab(oldId));
    await act(async () => finishB());

    jest.mocked(getCamera).mockResolvedValueOnce(withBoth());
    await act(() => w.load('A'));
    expect(w.board().id).not.toBe(oldId);
    jest.mocked(updateCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person'] } });
    const removeButtons = screen.getAllByText('✕');
    await act(async () => { fireEvent.click(removeButtons[removeButtons.length - 1]); });
    jest.mocked(getCamera).mockResolvedValueOnce(withBoth());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ detect_objects: ['person'] }), expect.any(String));
});

test('생성 직후 상세 GET이 실패해도 요청 전용 server_url을 제외한 저장 기준으로 늦은 입력을 보존한다', async () => {
    const w = workspace();
    const finishCreate = await startCreate(w);
    const sentCreate = jest.mocked(createCamera).mock.calls[0][0];
    expect(sentCreate.server_url).toBe('localhost');
    const { server_url: _serverUrl, ...wireWithoutServerUrl } = sentCreate;
    const wireSaved = JSON.parse(JSON.stringify({ ...server, ...wireWithoutServerUrl, camera_id: 'cam-42' }));

    changeUrl('rtsp://LATE');
    jest.mocked(getCamera).mockRejectedValueOnce(new Error('offline'));
    await act(async () => finishCreate({ success: true, elapse: '', data: wireSaved }));
    expect(w.board()).toMatchObject({ mode: 'edit', code: { camera_id: 'cam-42' } });
    expect(urlInput()).toHaveValue('rtsp://LATE');

    jest.mocked(getCamera).mockResolvedValueOnce({ success: true, elapse: '', data: wireSaved });
    await act(() => w.load('cam-42'));
    expect(urlInput()).toHaveValue('rtsp://LATE');
});

test('저장 중 같은 A를 재조회한 뒤 다른 항목만 편집해도 방금 저장한 주소를 유지한다', async () => {
    const w = workspace();
    const camData = (url: string, detects: string[], saveObj = true) => ({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: url, save_objects: saveObj, detect_objects: detects },
    });
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://original', ['person']));
    await act(() => w.load('A'));

    jest.mocked(updateCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    fireEvent.click(screen.getByText('+ Add more...'));
    await act(async () => { fireEvent.click(screen.getByText('car')); });

    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve(camData('rtsp://submitted', ['person', 'car']));
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Mid-save Edit A returns pre-save URL + new detects; user then unchecks save_objects only
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://original', ['person', 'car']));
    await act(() => w.load('A'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Save detection results/ }));

    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(async () => finishSave());
    expect(urlInput()).toHaveValue('rtsp://submitted');
    expect(screen.getByRole('checkbox', { name: /Save detection results/ })).not.toBeChecked();

    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car']));
    await act(() => w.load('A'));
    expect(urlInput()).toHaveValue('rtsp://submitted');
    jest.mocked(getCamera).mockResolvedValueOnce(camData('rtsp://submitted', ['person', 'car'], false));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith(
        'A',
        expect.objectContaining({ rtsp_url: 'rtsp://submitted', save_objects: false }),
        expect.any(String),
    );
});

test('B 조회 대기 중 A 저장이 실패해도 A가 열려 있으면 오류 알림을 표시한다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));
    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve({ success: false, reason: 'bad rtsp', elapse: '' });
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const finishB = await selectCameraB();
    await act(async () => finishSave());
    expect(Toast.error).toHaveBeenCalledWith('bad rtsp', { content: expect.anything() });
    await act(async () => finishB());
});

test('서버 이름이 create이고 카메라 ID가 east인 상세 저장은 east 생성 잠금과 충돌하지 않는다', async () => {
    const w = workspace();
    const createServer = { ip: '10.0.0.9', port: 8089, alias: 'create' };
    const finishEast = await startCreate(w);
    const camOnCreate = { success: true, elapse: '', data: { ...createServer, camera_id: 'east', table: 'video', name: 'east', rtsp_url: 'rtsp://x', save_objects: true } };
    jest.mocked(getCamera).mockResolvedValueOnce(camOnCreate);
    await act(() => w.loadOn(createServer, 'east'));
    jest.mocked(getCamera).mockResolvedValueOnce(camOnCreate);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenCalledTimes(1);
    await act(async () => finishEast(camera('cam-a')));
});

test('카메라 A 삭제 진행 중 모달을 닫고 B를 선택하면 A 삭제가 먼저 끝나도 B 조회가 유지된다', async () => {
    jest.mocked(loadCameras).mockResolvedValueOnce([{ id: 'A', label: 'Camera A' }, { id: 'B', label: 'Camera B' }]);
    const w = workspace(true);
    await act(() => w.load('A'));
    const itemA = await screen.findByText('Camera A');
    fireEvent.contextMenu(itemA);
    fireEvent.click(await screen.findByText('Delete camera'));

    let finishDelete!: () => void;
    jest.mocked(deleteCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishDelete = () => resolve({ success: true, elapse: '' });
    }));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(deleteCamera).toHaveBeenCalledWith('A', expect.any(String));
    fireEvent.click(screen.getByTestId('close'));

    const finishB = await selectCameraB();
    await act(async () => finishDelete());
    await act(async () => finishB());

    expect(w.board()).toMatchObject({ name: 'CAMERA: B', code: { camera_id: 'B', alias: 'east', rtsp_url: 'rtsp://B' } });
    expect(screen.queryByText('Camera A')).not.toBeInTheDocument();
});

test('카메라 A 삭제 진행 중 같은 A를 다시 눌러도 삭제 완료 후 A 탭을 닫고 재열기를 막는다', async () => {
    jest.mocked(loadCameras).mockResolvedValueOnce([{ id: 'A', label: 'Camera A' }, { id: 'B', label: 'Camera B' }]);
    const w = workspace(true);
    await act(() => w.load('A'));
    const itemA = await screen.findByText('Camera A');
    fireEvent.contextMenu(itemA);
    fireEvent.click(await screen.findByText('Delete camera'));

    let finishDelete!: () => void;
    jest.mocked(deleteCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishDelete = () => resolve({ success: true, elapse: '' });
    }));
    fireEvent.click(screen.getByTestId('confirm'));
    fireEvent.click(screen.getByTestId('close'));

    let finishA!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishA = () => resolve(camera('A', 'rtsp://stale'));
    }));
    fireEvent.click(itemA);
    await act(async () => finishDelete());
    await act(async () => finishA());

    expect(w.board()).toBeUndefined();
});

test.each([
    ['추가', ['person', 'car'], ['person', 'car', 'dog']],
    ['삭제', [], ['dog']],
] as const)('이벤트 창을 닫았다 다시 열어도 앞선 감지 대상 %s 결과가 반영돼 다음 저장에 유지된다', async (action, afterFirst, afterSecond) => {
    jest.mocked(getDetects).mockResolvedValue({ success: true, elapse: '', data: { detect_objects: ['person', 'car', 'dog'] } });
    const w = workspace();
    await act(() => w.load('A'));

    let finishFirst!: () => void;
    jest.mocked(updateCameraDetectObjects).mockImplementationOnce(() => new Promise(resolve => {
        finishFirst = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: [...afterFirst] } });
    }));

    await act(async () => { fireEvent.click(screen.getByText('Create Rule')); });
    let modal = within(screen.getByTestId('modal-overlay'));
    if (action === '추가') {
        fireEvent.click(modal.getByText('+ Add more...'));
        fireEvent.click(screen.getByText('car'));
    } else {
        fireEvent.click(modal.getByText('✕'));
    }
    expect(updateCameraDetectObjects).toHaveBeenLastCalledWith('A', { detect_objects: afterFirst }, expect.any(String));

    // Close and reopen before the first write finishes; reopened modal reads stale ['person'] first.
    fireEvent.click(modal.getByText('Cancel'));
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person'] } });
    await act(async () => { fireEvent.click(screen.getByText('Create Rule')); });

    // First write completes, then user adds 'dog' on the reopened modal.
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: [...afterFirst] } });
    await act(async () => finishFirst());

    jest.mocked(updateCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: [...afterSecond] } });
    jest.mocked(getCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: [...afterSecond] } });
    modal = within(screen.getByTestId('modal-overlay'));
    fireEvent.click(modal.getByText(action === '추가' ? '+ Add more...' : 'Select detect objects'));
    await act(async () => { fireEvent.click(screen.getByText('dog')); });
    expect(updateCameraDetectObjects).toHaveBeenLastCalledWith('A', { detect_objects: afterSecond }, expect.any(String));
});

test('이벤트 창 감지 목록 조회가 실패해도 카메라 본문 감지 목록을 지우지 않는다', async () => {
    jest.mocked(getDetects).mockResolvedValue({ success: true, elapse: '', data: { detect_objects: ['person', 'car', 'dog'] } });
    jest.mocked(getCamera).mockResolvedValueOnce({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    jest.mocked(getCameraDetectObjects).mockRejectedValueOnce(new Error('500'));
    jest.mocked(updateCameraDetectObjects).mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });

    const w = workspace();
    await act(() => w.load('A'));
    await act(async () => { fireEvent.click(screen.getByText('Create Rule')); });
    fireEvent.click(within(screen.getByTestId('modal-overlay')).getByText('Cancel'));

    fireEvent.click(screen.getByText('+ Add more...'));
    await act(async () => { fireEvent.click(screen.getByText('car')); });
    expect(updateCameraDetectObjects).toHaveBeenLastCalledWith('A', { detect_objects: ['person', 'car'] }, expect.any(String));
});

test('카메라 본문에서 감지 대상을 연속 추가하고 바로 Save해도 모든 항목이 저장 요청에 포함된다', async () => {
    jest.mocked(getDetects).mockResolvedValue({ success: true, elapse: '', data: { detect_objects: ['person', 'car', 'dog'] } });
    jest.mocked(getCamera).mockResolvedValueOnce({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person'] },
    });
    let finishCar!: () => void;
    jest.mocked(updateCameraDetectObjects)
        .mockImplementationOnce(() => new Promise(resolve => {
            finishCar = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
        }))
        .mockResolvedValueOnce({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car', 'dog'] } });
    jest.mocked(updateCamera).mockResolvedValueOnce(camera('A'));
    jest.mocked(getCamera).mockResolvedValueOnce({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://original', save_objects: true, detect_objects: ['person', 'car', 'dog'] },
    });

    const w = workspace();
    await act(() => w.load('A'));

    fireEvent.click(screen.getByText('+ Add more...'));
    fireEvent.click(screen.getByText('car'));
    fireEvent.click(screen.getByText('+ Add more...'));
    fireEvent.click(screen.getByText('dog'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await act(async () => finishCar());

    expect(updateCamera).toHaveBeenCalledWith('A', expect.objectContaining({ detect_objects: ['person', 'car', 'dog'] }), expect.any(String));
    expect(w.board().mode).toBe('readonly');
});

test('카메라 본문 감지 대상 저장 응답이 늦게 도착해도 진행 중이던 카메라 B 열기를 취소하지 않는다', async () => {
    jest.mocked(getDetects).mockResolvedValue({ success: true, elapse: '', data: { detect_objects: ['person', 'car'] } });
    jest.mocked(getCamera).mockResolvedValueOnce({
        success: true, elapse: '',
        data: { ...server, camera_id: 'A', table: 'video', name: 'A', rtsp_url: 'rtsp://A', save_objects: true, detect_objects: ['person'] },
    });
    let finishCar!: () => void;
    jest.mocked(updateCameraDetectObjects).mockImplementationOnce(() => new Promise(resolve => {
        finishCar = () => resolve({ success: true, elapse: '', data: { camera_id: 'A', detect_objects: ['person', 'car'] } });
    }));

    const w = workspace(true);
    await act(() => w.load('A'));
    fireEvent.click(screen.getByText('+ Add more...'));
    fireEvent.click(screen.getByText('car'));

    const loadedB = await selectCameraB();
    await act(async () => finishCar());
    await act(async () => loadedB());

    expect(w.selected().code.camera_id).toBe('B');
    expect(urlInput()).toHaveValue('rtsp://B');
});

test('카메라 A 삭제 완료로 탭이 자동 닫혀도 그사이 시작한 파일 열기의 포커스 티켓을 보존한다', async () => {
    jest.mocked(loadCameras).mockResolvedValueOnce([{ id: 'A', label: 'Camera A' }, { id: 'B', label: 'Camera B' }]);
    const w = workspace(true);
    await act(() => w.load('A'));
    const itemA = await screen.findByText('Camera A');
    fireEvent.contextMenu(itemA);
    fireEvent.click(await screen.findByText('Delete camera'));

    let finishDelete!: () => void;
    jest.mocked(deleteCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishDelete = () => resolve({ success: true, elapse: '' });
    }));
    fireEvent.click(screen.getByTestId('confirm'));
    fireEvent.click(screen.getByTestId('close'));

    const pendingFileFocus = w.requests().issue(['focus', 'main']);
    await act(async () => finishDelete());

    expect(w.board()).toBeUndefined();
    expect(w.requests().isCurrent(pendingFileFocus)).toBe(true);
});

test('같은 카메라 A 저장 중 추가 입력 뒤 시작한 저장 이전 조회가 저장 완료 뒤 도착해도 입력과 저장 기준을 유지한다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));

    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve(camera('A', 'rtsp://submitted'));
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(updateCamera).toHaveBeenCalledTimes(1);

    // Late edit after Save started, followed by a pre-save reload of the same camera A.
    changeUrl('rtsp://LATE');
    let finishStaleReload!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishStaleReload = () => resolve(camera('A', 'rtsp://original'));
    }));
    const pendingReload = w.load('A');

    // Save + post-save detail GET finish first, leaving savedCode=submitted and input=LATE.
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://submitted'));
    await act(async () => finishSave());
    expect(urlInput()).toHaveValue('rtsp://LATE');
    expect(w.board().savedCode.rtsp_url).toBe('rtsp://submitted');

    // The pre-save GET resolving afterwards must NOT revert input or savedCode back to original.
    await act(async () => { finishStaleReload(); await pendingReload; });
    expect(urlInput()).toHaveValue('rtsp://LATE');
    expect(w.board().savedCode.rtsp_url).toBe('rtsp://submitted');

    // Subsequent Save submits the preserved late edit.
    jest.mocked(updateCamera).mockResolvedValueOnce(camera('A', 'rtsp://LATE'));
    jest.mocked(getCamera).mockResolvedValueOnce(camera('A', 'rtsp://LATE'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(updateCamera).toHaveBeenLastCalledWith('A', expect.objectContaining({ rtsp_url: 'rtsp://LATE' }), expect.any(String));
});

test('카메라 A 저장 중 B로 전환했다가 다시 A를 열면 이전 저장 성공이 새 A 조회를 취소하지 않는다', async () => {
    const w = workspace(true);
    await act(() => w.load('A'));

    let finishSave!: () => void;
    jest.mocked(updateCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishSave = () => resolve(camera('A', 'rtsp://submitted'));
    }));
    changeUrl('rtsp://submitted');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Switch to Camera B (A's form unmounts), then request Camera A again.
    await act(() => w.load('B'));
    expect(w.board().code.camera_id).toBe('B');

    let finishReopenA!: () => void;
    jest.mocked(getCamera).mockImplementationOnce(() => new Promise(resolve => {
        finishReopenA = () => resolve(camera('A', 'rtsp://submitted'));
    }));
    const reopeningA = w.load('A');

    // Old Save finishes first while B is shown; it must NOT cancel the newer A load.
    await act(async () => finishSave());
    await act(async () => { finishReopenA(); await reopeningA; });

    expect(w.board().code.camera_id).toBe('A');
    expect(urlInput()).toHaveValue('rtsp://submitted');
});
