import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { CameraLivePreview } from './CameraLivePreview';

it('translates preview and failure while keeping connection and close behavior', async () => {
    const close = jest.fn();
    const OriginalPeer = global.RTCPeerConnection;
    (global as any).RTCPeerConnection = jest.fn().mockImplementation(() => ({
        addTransceiver: jest.fn(), createOffer: jest.fn().mockRejectedValue(new Error('connection error')), close,
    }));
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const view = render(<CameraLivePreview webrtcUrl="https://cam.example/whep" />);
        fireEvent.click(screen.getByRole('button', { name: '미리 보기' }));
        expect(await screen.findByText('연결에 실패했습니다')).toBeInTheDocument();
        expect(screen.getByText('라이브')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '취소' }));
        expect(close).toHaveBeenCalledTimes(1);
        view.unmount();
    } finally {
        (global as any).RTCPeerConnection = OriginalPeer;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
