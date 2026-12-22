import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import i18n from '@/i18n';
import { createCamera, getDetects, getTables, pingCamera, type MediaServerConfigItem } from '@/api/repository/mediaSvr';
import type { GBoardListType } from '@/features/tabs/runtime';
import { CameraPage } from './cameraPage';

jest.mock('@/api/repository/mediaSvr', () => ({ getTables: jest.fn(), getDetects: jest.fn(), createCamera: jest.fn(), pingCamera: jest.fn() }));
jest.mock('./CameraLivePreview', () => ({ CameraLivePreview: () => null }));

function renderCreateCamera() {
    const config: MediaServerConfigItem = { ip: 'localhost', port: 8080, alias: 'east' };
    const board: GBoardListType = { ...createNewBoardTab('camera'), type: 'camera', mode: 'create', name: 'CAMERA: New', code: config, savedCode: config };
    render(
        <TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}>
            <CameraPage ownerTabId={board.id} isActiveTab mode="create" pCode={board.code} />
        </TabsTestRoot>
    );
}

it('translates camera creation and preserves table, name and RTSP values in the request', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getTables).mockResolvedValue({ success: true, data: { tables: ['CAM_TABLE'] } } as never);
        jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        jest.mocked(createCamera).mockResolvedValue({ success: false, reason: 'server response' } as never);
        renderCreateCamera();
        expect(screen.getByText('새 카메라')).toBeInTheDocument();
        await screen.findByText('CAM_TABLE');
        fireEvent.change(screen.getByPlaceholderText('CAM-01'), { target: { value: 'CAM_SQL' } });
        fireEvent.change(screen.getByLabelText('카메라 정보'), { target: { value: 'rtsp://host/live' } });
        fireEvent.click(screen.getByRole('button', { name: '만들기' }));
        await waitFor(() => expect(createCamera).toHaveBeenCalledWith(expect.objectContaining({ table: 'CAM_TABLE', name: 'CAM_SQL', rtsp_url: 'rtsp://host/live', save_objects: false, server_url: 'localhost' }), 'http://localhost:8080'));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates local name validation on language change and keeps the input editable', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.clearAllMocks();
        jest.mocked(getTables).mockResolvedValue({ success: true, data: { tables: ['CAM_TABLE'] } } as never);
        jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        renderCreateCamera();
        await screen.findByText('CAM_TABLE');
        fireEvent.click(screen.getByRole('button', { name: '만들기' }));
        expect(screen.getByText('카메라 이름을 입력하세요')).toBeInTheDocument();
        expect(createCamera).not.toHaveBeenCalled();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Camera name is required')).toBeInTheDocument();
        fireEvent.change(screen.getByPlaceholderText('CAM-01'), { target: { value: 'CAM_SQL' } });
        expect(screen.queryByText('Camera name is required')).not.toBeInTheDocument();
        expect(screen.getByPlaceholderText('CAM-01')).toHaveValue('CAM_SQL');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates the ping action and preserves the RTSP host and server error', async () => {
    jest.mocked(getTables).mockResolvedValue({ success: true, data: { tables: ['CAM_TABLE'] } } as never);
    jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
    jest.mocked(pingCamera).mockRejectedValue(new Error('network error'));
    renderCreateCamera();
    await screen.findByText('CAM_TABLE');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.change(screen.getByLabelText('카메라 정보'), { target: { value: 'rtsp://user@host.example/live' } });
        fireEvent.click(screen.getByRole('button', { name: '주소 응답 확인' }));
        await waitFor(() => expect(pingCamera).toHaveBeenCalledWith('host.example', 'http://localhost:8080'));
        expect(await screen.findByText('Ping 실패: network error')).toBeInTheDocument();
        const count = jest.mocked(pingCamera).mock.calls.length;
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Ping failed: network error')).toBeInTheDocument();
        expect(pingCamera).toHaveBeenCalledTimes(count);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates a ping result after language changes without rechecking the camera', async () => {
    jest.clearAllMocks();
    jest.mocked(getTables).mockResolvedValue({ success: true, data: { tables: ['CAM_TABLE'] } } as never);
    jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
    jest.mocked(pingCamera).mockResolvedValue({ success: true, data: { alive: true, latency: '12 ms' } } as never);
    renderCreateCamera();
    await screen.findByText('CAM_TABLE');
    fireEvent.change(screen.getByLabelText('Camera information'), { target: { value: 'rtsp://user@host.example/live' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ping' }));
    expect(await screen.findByText('host.example is reachable (12 ms)')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('host.example에서 응답했습니다 (12 ms)')).toBeInTheDocument();
        expect(screen.getByLabelText('카메라 정보')).toHaveValue('rtsp://user@host.example/live');
        expect(pingCamera).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates missing camera detail alert when detailLoaded is false', async () => {
    jest.clearAllMocks();
    jest.mocked(getTables).mockResolvedValue({ success: true, data: { tables: ['CAM_TABLE'] } } as never);
    jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
    const code = { ip: 'localhost', port: 8080, alias: 'east', camera_id: 'cam-1', name: 'cam-1', table: '', detailLoaded: false };
    const board: GBoardListType = { ...createNewBoardTab('camera'), type: 'camera', mode: 'edit', name: 'CAMERA: cam-1', code, savedCode: code };
    render(
        <TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}>
            <CameraPage ownerTabId={board.id} isActiveTab mode="edit" pCode={board.code} />
        </TabsTestRoot>
    );
    expect(await screen.findByText('Could not load camera settings. Reopen the camera to retry before saving.')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('카메라 설정을 불러오지 못했습니다. 저장하기 전에 카메라를 다시 열어 주세요.')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
