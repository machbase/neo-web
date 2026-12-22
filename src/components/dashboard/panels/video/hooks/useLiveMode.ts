// Live Mode Hook - WebRTC WHEP streaming

import { useRef, useCallback, useState } from 'react';
import { getCamera } from '@/api/repository/mediaSvr';
import type { TFunction } from 'i18next';

export type LiveStartFailureReason =
    | { kind: 'no-url'; cameraId: string }
    | { kind: 'whep'; status: number; response: string }
    | { kind: 'external'; message: string };

export type LiveFailure =
    | { kind: 'no-camera' | 'connection-lost' }
    | { kind: 'start-failed'; reason: LiveStartFailureReason };

export type LiveStatusEvent =
    | { kind: 'no-camera' | 'connecting' | 'playing' | 'playback-failed' | 'webrtc-lost' | 'recording' }
    | { kind: 'start-failed'; reason: LiveStartFailureReason };

class LiveConnectionError extends Error {
    constructor(readonly reason: LiveStartFailureReason) { super(); }
}

const formatLiveStartReason = (reason: LiveStartFailureReason, t: TFunction): string => {
    switch (reason.kind) {
        case 'no-url': return t('video-live.no-url.label', { cameraId: reason.cameraId });
        case 'whep': return t('video-live.whep-failed.error', { status: reason.status, response: reason.response });
        case 'external': return reason.message;
    }
};

export const localizeLiveFailure = (failure: LiveFailure, t: TFunction): string => {
    switch (failure.kind) {
        case 'no-camera': return t('video-live.no-camera.label');
        case 'connection-lost': return t('video-live.connection-lost.label');
        case 'start-failed': return t('video-live.start-failed.error', { reason: formatLiveStartReason(failure.reason, t) });
    }
};

export const localizeLiveStatus = (event: LiveStatusEvent, t: TFunction): string => {
    switch (event.kind) {
        case 'no-camera': return t('video-live.no-camera.label');
        case 'connecting': return t('video-live.connecting.label');
        case 'playing': return t('video-live.playing.label');
        case 'playback-failed': return t('video-live.playback-failed.error');
        case 'webrtc-lost': return t('video-live.webrtc-lost.label');
        case 'recording': return t('video-live.recording.label');
        case 'start-failed': return t('video-live.start-failed.error', { reason: formatLiveStartReason(event.reason, t) });
    }
};

interface LiveModeState {
    isLive: boolean;
    isConnecting: boolean;
    error: LiveFailure | null;
}

const INITIAL_LIVE_MODE_STATE: LiveModeState = {
    isLive: false,
    isConnecting: false,
    error: null,
};

export function useLiveMode(
    videoRef: React.RefObject<HTMLVideoElement>,
    cameraId: string | null,
    onStatusChange?: (event: LiveStatusEvent, isError?: boolean) => void,
    baseUrl?: string,
) {
    const [state, setState] = useState<LiveModeState>(INITIAL_LIVE_MODE_STATE);
    const onStatusChangeRef = useRef(onStatusChange);
    onStatusChangeRef.current = onStatusChange;

    const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
    const connectionTokenRef = useRef(0);
    const stateRef = useRef<LiveModeState>(INITIAL_LIVE_MODE_STATE);

    const setLiveState = useCallback((nextState: LiveModeState | ((prev: LiveModeState) => LiveModeState)) => {
        if (typeof nextState === 'function') {
            setState((prev) => {
                const resolvedState = nextState(prev);
                stateRef.current = resolvedState;
                return resolvedState;
            });
            return;
        }

        stateRef.current = nextState;
        setState(nextState);
    }, []);

    const closePeerConnection = useCallback((pc: RTCPeerConnection | null) => {
        if (!pc) return;

        try {
            pc.close();
        } catch (err) {
        }
    }, []);

    const closeLiveResources = useCallback(() => {
        closePeerConnection(peerConnectionRef.current);
        peerConnectionRef.current = null;

        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
    }, [closePeerConnection, videoRef]);

    const openLiveConnection = useCallback(
        async ({ forceRestart = false }: { forceRestart?: boolean } = {}) => {
            if (!videoRef.current) return;

            const currentState = stateRef.current;
            if (!forceRestart && (currentState.isLive || currentState.isConnecting)) return;

            const connectionToken = ++connectionTokenRef.current;

            if (forceRestart) {
                closeLiveResources();
            }

            const isStaleConnection = (pc?: RTCPeerConnection | null) => connectionTokenRef.current !== connectionToken || (!!pc && peerConnectionRef.current !== pc);

            if (!cameraId) {
                onStatusChangeRef.current?.({ kind: 'no-camera' }, true);
                setLiveState({ isLive: false, isConnecting: false, error: { kind: 'no-camera' } });
                return;
            }

            setLiveState({ isLive: false, isConnecting: true, error: null });
            onStatusChangeRef.current?.({ kind: 'connecting' });

            let pc: RTCPeerConnection | null = null;

            try {
                // Fetch camera detail to get webrtc_url
                const cameraRes = await getCamera(cameraId, baseUrl);
                if (isStaleConnection()) return;

                const webrtcUrl = cameraRes?.data?.webrtc_url;

                if (!webrtcUrl) {
                    throw new LiveConnectionError({ kind: 'no-url', cameraId });
                }


                // Create RTCPeerConnection
                pc = new RTCPeerConnection({
                    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
                });

                peerConnectionRef.current = pc;

                // Add transceivers for receiving media
                pc.addTransceiver('video', { direction: 'recvonly' });
                pc.addTransceiver('audio', { direction: 'recvonly' });

                // Handle incoming video track
                pc.ontrack = (event) => {
                    if (!pc || isStaleConnection(pc)) return;
                    if (event.track.kind === 'video' && videoRef.current) {
                        const video = videoRef.current;
                        video.srcObject = event.streams[0];

                        const playWhenReady = () => {
                            if (!pc || isStaleConnection(pc)) return;
                            video
                                .play()
                                .then(() => {
                                    if (!pc || isStaleConnection(pc)) return;
                                    onStatusChangeRef.current?.({ kind: 'playing' });
                                })
                                .catch(() => {
                                    if (!pc || isStaleConnection(pc)) return;
                                    onStatusChangeRef.current?.({ kind: 'playback-failed' }, true);
                                });
                        };

                        // Wait for canplay before calling play() to avoid AbortError
                        // caused by the load triggered by setting srcObject
                        if (video.readyState >= 3) {
                            playWhenReady();
                        } else {
                            video.addEventListener('canplay', playWhenReady, { once: true });
                        }
                    }
                };

                // ICE connection state monitoring
                pc.oniceconnectionstatechange = () => {
                    if (!pc || isStaleConnection(pc)) return;
                    if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
                        onStatusChangeRef.current?.({ kind: 'webrtc-lost' }, true);
                        setLiveState((prev) => ({ ...prev, error: { kind: 'connection-lost' } }));
                    }
                };

                // Create offer
                const offer = await pc.createOffer();
                if (isStaleConnection(pc)) return;
                await pc.setLocalDescription(offer);
                if (isStaleConnection(pc)) return;

                // Wait for ICE gathering to complete
                await new Promise<void>((resolve) => {
                    if (!pc || pc.iceGatheringState === 'complete') {
                        resolve();
                    } else {
                        const handler = () => {
                            if (!pc || pc.iceGatheringState === 'complete') {
                                pc?.removeEventListener('icegatheringstatechange', handler);
                                resolve();
                            }
                        };
                        pc.addEventListener('icegatheringstatechange', handler);
                    }
                });
                if (isStaleConnection(pc)) return;

                // Send offer via WHEP protocol using camera's webrtc_url

                const response = await fetch(webrtcUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/sdp' },
                    body: pc.localDescription?.sdp,
                });
                if (isStaleConnection(pc)) return;

                if (!response.ok) {
                    const responseText = await response.text();
                    throw new LiveConnectionError({ kind: 'whep', status: response.status, response: responseText });
                }

                // Get answer from Mediamtx
                const answerSdp = await response.text();
                if (isStaleConnection(pc)) return;
                await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
                if (isStaleConnection(pc)) return;

                setLiveState({ isLive: true, isConnecting: false, error: null });
            } catch (err: any) {
                if (connectionTokenRef.current !== connectionToken) {
                    closePeerConnection(pc);
                    return;
                }

                const failure: LiveFailure = { kind: 'start-failed', reason: err instanceof LiveConnectionError ? err.reason : { kind: 'external', message: err?.message } };
                onStatusChangeRef.current?.(failure, true);
                setLiveState({ isLive: false, isConnecting: false, error: failure });
                closeLiveResources();
            }
        },
        [baseUrl, cameraId, closeLiveResources, closePeerConnection, setLiveState, videoRef],
    );

    // Start live mode via WebRTC WHEP
    const startLive = useCallback(async () => {
        await openLiveConnection();
    }, [openLiveConnection]);

    // Stop live mode
    const stopLive = useCallback(() => {
        const currentState = stateRef.current;
        if (!currentState.isLive && !currentState.isConnecting && !peerConnectionRef.current) return;


        connectionTokenRef.current += 1;
        closeLiveResources();
        setLiveState({ isLive: false, isConnecting: false, error: null });
        onStatusChangeRef.current?.({ kind: 'recording' });
    }, [closeLiveResources, setLiveState]);

    const restartLive = useCallback(async () => {
        await openLiveConnection({ forceRestart: true });
    }, [openLiveConnection]);

    // Toggle live mode
    const toggleLive = useCallback(() => {
        if (state.isLive || state.isConnecting) {
            stopLive();
        } else {
            startLive();
        }
    }, [state.isLive, state.isConnecting, startLive, stopLive]);

    return {
        ...state,
        startLive,
        stopLive,
        restartLive,
        toggleLive,
    };
}
