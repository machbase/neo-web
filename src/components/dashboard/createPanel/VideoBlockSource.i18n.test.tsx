import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { VideoBlockSource } from './VideoBlockSource';

it('translates video controls and keeps camera and synchronization values intact', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const change = jest.fn();
        render(<VideoBlockSource sourceInfo={{ table: 'TAG', camera: 'CAM_01', serverIp: '127.0.0.1', serverPort: 8080, serverAlias: 'server', liveModeOnStart: false, enableSync: false }} cameraList={[{ label: 'CAM_01', value: 'server::CAM_01' }]} tableList={[]} isLoadingCameras={false} onChangeVideoInfo={change} onCameraChange={jest.fn()} selectedCompositeValue="server::CAM_01" />);
        expect(screen.getByText('시작 시 실시간 모드')).toBeInTheDocument();
        expect(screen.getByText('CAM_01')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('enable-sync'));
        expect(change).toHaveBeenCalledWith('enableSync', true);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
