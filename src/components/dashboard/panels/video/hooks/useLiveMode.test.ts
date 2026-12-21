import { act, renderHook, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { getCamera } from '@/api/repository/mediaSvr';
import { localizeLiveFailure, localizeLiveStatus, useLiveMode, type LiveStatusEvent } from './useLiveMode';

jest.mock('@/api/repository/mediaSvr', () => ({
    getCamera: jest.fn(),
}));

class MockRTCPeerConnection {
    static instances: MockRTCPeerConnection[] = [];

    iceGatheringState = 'complete';
    iceConnectionState = 'connected';
    localDescription: RTCSessionDescriptionInit | null = null;
    ontrack: ((event: RTCTrackEvent) => void) | null = null;
    oniceconnectionstatechange: (() => void) | null = null;

    addTransceiver = jest.fn();
    addEventListener = jest.fn();
    removeEventListener = jest.fn();
    createOffer = jest.fn(async () => ({ type: 'offer' as RTCSdpType, sdp: 'offer-sdp' }));
    setLocalDescription = jest.fn(async (description: RTCSessionDescriptionInit) => {
        this.localDescription = description;
    });
    setRemoteDescription = jest.fn(async () => {});
    close = jest.fn();

    constructor() {
        MockRTCPeerConnection.instances.push(this);
    }
}

describe('useLiveMode', () => {
    const getCameraMock = getCamera as jest.Mock;
    let originalRTCPeerConnection: typeof RTCPeerConnection | undefined;
    let originalFetch: typeof fetch | undefined;

    beforeEach(() => {
        MockRTCPeerConnection.instances = [];
        originalRTCPeerConnection = global.RTCPeerConnection;
        originalFetch = global.fetch;
        (global as any).RTCPeerConnection = MockRTCPeerConnection;
        (global as any).fetch = jest.fn(async () => ({
            ok: true,
            text: async () => 'answer-sdp',
        }));
        getCameraMock.mockResolvedValue({ data: { webrtc_url: 'http://media.example/whep' } });
    });

    afterEach(() => {
        (global as any).RTCPeerConnection = originalRTCPeerConnection;
        (global as any).fetch = originalFetch;
        jest.clearAllMocks();
    });

    it('restarts an active live connection by closing the old peer and opening a new one', async () => {
        const video = document.createElement('video');
        video.play = jest.fn(async () => {});
        const videoRef = { current: video } as React.RefObject<HTMLVideoElement>;

        const { result } = renderHook(() => useLiveMode(videoRef, 'camera-a', undefined, 'http://server.example'));

        await act(async () => {
            await result.current.startLive();
        });

        await waitFor(() => expect(result.current.isLive).toBe(true));
        expect(MockRTCPeerConnection.instances).toHaveLength(1);

        const firstConnection = MockRTCPeerConnection.instances[0];

        await act(async () => {
            await result.current.restartLive();
        });

        await waitFor(() => expect(MockRTCPeerConnection.instances).toHaveLength(2));
        expect(firstConnection.close).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledTimes(2);
    });
});

it('returns structured live status and failure while preserving server error text', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const oldFetch = global.fetch;
    const oldPeer = global.RTCPeerConnection;
    try {
        (global as any).RTCPeerConnection = MockRTCPeerConnection;
        (global as any).fetch = jest.fn(async () => ({ ok: false, status: 503, text: async () => 'SERVER ORIGINAL SQL' }));
        jest.mocked(getCamera).mockResolvedValue({ data: { webrtc_url: 'http://media.example/whep' } } as never);
        const events: Array<[LiveStatusEvent, boolean | undefined]> = [];
        const videoRef = { current: document.createElement('video') };
        const { result } = renderHook(() => useLiveMode(videoRef, 'CAM_SQL', (event, isError) => events.push([event, isError])));
        await act(async () => { await result.current.startLive(); });
        expect(localizeLiveStatus(events[0][0], i18n.t)).toBe('WebRTC 연결 중...');
        const koError = localizeLiveFailure(result.current.error!, i18n.t);
        expect(koError).toContain('SERVER ORIGINAL SQL');
        expect(koError).toContain('503');
        expect(koError).toContain('WebRTC 시작 실패');
        expect(koError).toContain('WHEP 요청 실패: 503. SERVER ORIGINAL SQL');
        const callCount = jest.mocked(global.fetch).mock.calls.length;
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(localizeLiveFailure(result.current.error!, i18n.t)).toBe('WebRTC start failed: WHEP request failed: 503. SERVER ORIGINAL SQL');
        expect(global.fetch).toHaveBeenCalledTimes(callCount);
    } finally {
        (global as any).fetch = oldFetch;
        (global as any).RTCPeerConnection = oldPeer;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('keeps callback and error language consistent when language switches during getCamera', async () => {
    const oldPeer = global.RTCPeerConnection;
    try {
        (global as any).RTCPeerConnection = MockRTCPeerConnection;
        let resolveCamera!: (value: unknown) => void;
        jest.mocked(getCamera).mockImplementationOnce(() => new Promise((resolve) => { resolveCamera = resolve; }) as never);
        const reported: string[] = [];
        const videoRef = { current: document.createElement('video') };
        const { result } = renderHook(() =>
            useLiveMode(videoRef, 'USER_CAM', (event) => reported.push(localizeLiveStatus(event, i18n.t.bind(i18n)))),
        );
        let starting!: Promise<void>;
        act(() => { starting = result.current.startLive(); });
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => {
            resolveCamera({ data: {} });
            await starting;
        });
        const expectedKo = 'WebRTC 시작 실패: 카메라 "USER_CAM"에 webrtc_url이 설정되지 않았습니다';
        expect(reported.at(-1)).toBe(expectedKo);
        expect(localizeLiveFailure(result.current.error!, i18n.t)).toBe(expectedKo);
        const count = jest.mocked(getCamera).mock.calls.length;
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(localizeLiveFailure(result.current.error!, i18n.t)).toBe('WebRTC start failed: Camera "USER_CAM" has no webrtc_url configured');
        expect(jest.mocked(getCamera)).toHaveBeenCalledTimes(count);
    } finally {
        (global as any).RTCPeerConnection = oldPeer;
        await act(async () => { await i18n.changeLanguage('en'); });
        jest.clearAllMocks();
    }
});
