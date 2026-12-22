import { getLanguage } from '@/i18n/languages';
import { useTranslation } from 'react-i18next';
import { useRef, useEffect, useState, useCallback } from 'react';
import { IconButton, Modal, Input, Dropdown, TextHighlight, Badge } from '@/design-system/components';
import { MdPause, MdPlayArrow, MdSkipPrevious, MdSkipNext, MdKeyboardDoubleArrowLeft, MdKeyboardDoubleArrowRight, LuTimerReset } from '@/assets/icons/Icon';
import { MdShowChart } from 'react-icons/md';
import { VideoEvent } from '@/components/dashboard/panels/video/hooks/useCameraEvents';
import { useVideoPlayer } from '@/components/dashboard/panels/video/hooks/useVideoPlayer';
import { formatTimeLabel } from '@/components/dashboard/panels/video/utils/timeUtils';
import { getTimeRange } from '@/components/dashboard/panels/video/utils/api';
import { useCameraRollupGaps } from '@/components/dashboard/panels/video/hooks/useCameraRollupGaps';
import { getCamera, type CameraInfo } from '@/api/repository/mediaSvr';
import { EventSyncChart } from './EventSyncChart';
import { buildEventCenteredRange, formatTimeForSeekUnit, getEventMarkerPercent, resolveEffectiveFps } from './eventPlaybackUtils';
import { getEventTypeStyleSuffix, normalizeEventTypeLabel } from '@/utils/eventTypePresentation';
import '@/components/dashboard/panels/video/VideoPanel.scss';

export type EventDetailModalProps = {
    isOpen: boolean;
    onClose: () => void;
    event: VideoEvent | null;
    baseUrl?: string;
};

const MISSING_SEGMENT_ALPHA = 0.4;
type EventSeekUnit = 'sec' | 'min' | 'frame';

const EventMediaSection = ({
    cameraId,
    timestamp,
    cameraDetail,
    event,
    rangeMs,
    onChartToggle,
    chartSlot,
    baseUrl,
}: {
    cameraId: string;
    timestamp: Date;
    cameraDetail: CameraInfo | null;
    event: VideoEvent | null;
    rangeMs: number;
    onChartToggle?: (show: boolean) => void;
    chartSlot?: React.ReactNode;
    baseUrl?: string;
}) => {
    const { t } = useTranslation();
    const videoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const timelineTrackRef = useRef<HTMLDivElement>(null);
    const currentTooltipRef = useRef<HTMLDivElement>(null);
    const hoverTooltipRef = useRef<HTMLDivElement>(null);

    const [currentTime, setCurrentTime] = useState<Date | null>(null);
    const [isDraggingSlider, setIsDraggingSlider] = useState(false);
    const [timelineTrackWidth, setTimelineTrackWidth] = useState(0);

    // Shift Window: mutable time range
    const [rangeStart, setRangeStart] = useState(() => new Date(timestamp.getTime() - rangeMs));
    const [rangeEnd, setRangeEnd] = useState(() => new Date(Math.min(timestamp.getTime() + rangeMs, Date.now())));

    // Seek Step Control
    const [seekStep, setSeekStep] = useState(5);
    const [seekStepDraft, setSeekStepDraft] = useState('5');
    const [seekUnit, setSeekUnit] = useState<EventSeekUnit>('frame');

    // Hover Tooltip
    const [hoverTime, setHoverTime] = useState<Date | null>(null);
    const [hoverPercent, setHoverPercent] = useState<number | null>(null);
    const [isTimelineHovered, setIsTimelineHovered] = useState(false);
    const [currentTooltipLeftPx, setCurrentTooltipLeftPx] = useState(0);
    const [hoverTooltipLeftPx, setHoverTooltipLeftPx] = useState(0);

    // Probe Preview
    const [probePreviewTime, setProbePreviewTime] = useState<Date | null>(null);

    // Synthetic timer for gap regions (advances at 1x real-time speed when probing with no video)
    const syntheticTimeRef = useRef<Date | null>(null);
    const [syntheticTime, setSyntheticTime] = useState<Date | null>(null);

    // Chart Panel - delay mount until CSS transition completes
    const [showChart, setShowChart] = useState(false);
    const [chartMounted, setChartMounted] = useState(false);
    const [cameraFps, setCameraFps] = useState<number | null>(null);

    useEffect(() => {
        if (showChart) {
            const timer = setTimeout(() => setChartMounted(true), 350);
            return () => clearTimeout(timer);
        }
        setChartMounted(false);
    }, [showChart]);

    const hasChartData = !!cameraDetail?.save_objects;

    // Probe callbacks
    const handleProbeProgress = useCallback(
        (time: Date) => {
            if (isDraggingSlider) return;
            setProbePreviewTime(time);
        },
        [isDraggingSlider]
    );

    const handleProbeStateChange = useCallback((isProbing: boolean) => {
        if (!isProbing) {
            setProbePreviewTime(null);
        }
    }, []);

    const handleTimeUpdate = useCallback((time: Date) => {
        setCurrentTime(time);
    }, []);

    const videoPlayer = useVideoPlayer(
        videoRef,
        cameraId,
        rangeEnd,
        false,
        {
            onTimeUpdate: handleTimeUpdate,
            onProbeProgress: handleProbeProgress,
            onProbeStateChange: handleProbeStateChange,
        },
        baseUrl
    );
    const effectiveFps = resolveEffectiveFps(cameraFps ?? videoPlayer.fps);

    useEffect(() => {
        let cancelled = false;

        const loadFps = async () => {
            if (!cameraId) {
                setCameraFps(null);
                return;
            }

            try {
                const range = await getTimeRange(cameraId, baseUrl);
                if (cancelled) return;
                const rawFps = Number(range?.fps);
                setCameraFps(Number.isFinite(rawFps) && rawFps > 0 ? rawFps : null);
            } catch {
                if (!cancelled) setCameraFps(null);
            }
        };

        loadFps();
        return () => {
            cancelled = true;
        };
    }, [cameraId, baseUrl]);

    // Gap region synthetic timer: advance displayed time at 1x speed while probing (no video data)
    useEffect(() => {
        if (!videoPlayer.isProbing || videoPlayer.isPlaying) {
            syntheticTimeRef.current = null;
            setSyntheticTime(null);
            return;
        }

        const startTime = probePreviewTime || videoPlayer.currentTime || currentTime || rangeStart;
        syntheticTimeRef.current = startTime;
        setSyntheticTime(startTime);

        const interval = setInterval(() => {
            if (!syntheticTimeRef.current) return;
            const next = new Date(syntheticTimeRef.current.getTime() + 1000);
            if (next.getTime() > rangeEnd.getTime()) {
                clearInterval(interval);
                return;
            }
            syntheticTimeRef.current = next;
            setSyntheticTime(next);
        }, 1000);

        return () => clearInterval(interval);
    }, [videoPlayer.isProbing, videoPlayer.isPlaying]);

    // Missing Data Segments
    const missingSegments = useCameraRollupGaps(cameraId, rangeStart, rangeEnd, true, baseUrl);

    useEffect(() => {
        videoPlayer.loadChunk(timestamp);
    }, [cameraId, timestamp]);

    // Update range when timestamp/rangeMs changes
    useEffect(() => {
        setRangeStart(new Date(timestamp.getTime() - rangeMs));
        setRangeEnd(new Date(Math.min(timestamp.getTime() + rangeMs, Date.now())));
    }, [timestamp, rangeMs]);

    const handleChartSeek = useCallback(
        (time: Date) => {
            videoPlayer.seekToTime(time);
        },
        [videoPlayer.seekToTime]
    );

    const handlePlayToggle = useCallback(() => {
        if (videoPlayer.isProbing || videoPlayer.isLoading) return;
        if (videoPlayer.isPlaying) {
            videoPlayer.pause();
        } else {
            videoPlayer.play();
        }
    }, [videoPlayer.isPlaying, videoPlayer.isProbing, videoPlayer.isLoading]);

    useEffect(() => {
        setSeekStepDraft(String(seekStep));
    }, [seekStep]);

    const handleSeekStepDraftChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.value;
        if (next === '' || /^\d+$/.test(next)) {
            setSeekStepDraft(next);
        }
    }, []);

    const commitSeekStepDraft = useCallback(() => {
        const trimmed = seekStepDraft.trim();
        const parsed = Number.parseInt(trimmed, 10);

        if (trimmed === '' || Number.isNaN(parsed)) {
            setSeekStepDraft(String(seekStep));
            return;
        }

        const normalized = Math.max(1, parsed);
        setSeekStep(normalized);
        setSeekStepDraft(String(normalized));
    }, [seekStepDraft, seekStep]);

    const handleSeekStepKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            commitSeekStepDraft();
            e.currentTarget.blur();
        },
        [commitSeekStepDraft]
    );

    // Seek Step: getSeekMs
    const getSeekMs = useCallback(() => {
        switch (seekUnit) {
            case 'frame':
                return seekStep * (1000 / effectiveFps);
            case 'sec':
                return seekStep * 1000;
            case 'min':
                return seekStep * 60 * 1000;
            default:
                return seekStep * 1000;
        }
    }, [seekStep, seekUnit, effectiveFps]);

    const handlePrevChunk = useCallback(async () => {
        const ct = videoPlayer.currentTime || currentTime;
        if (!ct) return;
        const newTime = new Date(Math.max(rangeStart.getTime(), ct.getTime() - getSeekMs()));
        await videoPlayer.seekToTime(newTime);
    }, [videoPlayer, currentTime, rangeStart, getSeekMs]);

    const handleNextChunk = useCallback(async () => {
        const ct = videoPlayer.currentTime || currentTime;
        if (!ct) return;
        const newTime = new Date(Math.min(rangeEnd.getTime(), ct.getTime() + getSeekMs()));
        await videoPlayer.seekToTime(newTime);
    }, [videoPlayer, currentTime, rangeEnd, getSeekMs]);

    const handleShiftSeconds = useCallback(
        async (direction: -1 | 1) => {
            const baseTime = videoPlayer.currentTime || currentTime || rangeStart;
            const shiftedMs = baseTime.getTime() + direction * 1000;
            const clampedMs = Math.min(rangeEnd.getTime(), Math.max(rangeStart.getTime(), shiftedMs));
            if (Math.abs(clampedMs - baseTime.getTime()) < 1) return;

            if (videoPlayer.isPlaying) {
                videoPlayer.pause();
            }
            await videoPlayer.seekToTime(new Date(clampedMs));
        },
        [videoPlayer, currentTime, rangeStart, rangeEnd]
    );

    const handleJumpToEvent = useCallback(async () => {
        if (videoPlayer.isLoading || videoPlayer.isProbing) return;
        const inRange = getEventMarkerPercent(timestamp, rangeStart, rangeEnd) !== null;

        if (videoPlayer.isPlaying) {
            videoPlayer.pause();
        }

        if (!inRange) {
            const { start, end } = buildEventCenteredRange(timestamp, rangeMs, new Date());
            setRangeStart(start);
            setRangeEnd(end);
        }

        setCurrentTime(timestamp);
        await videoPlayer.seekToTime(timestamp);
    }, [videoPlayer, timestamp, rangeStart, rangeEnd, rangeMs]);

    // Shift Window
    const handleShiftWindow = useCallback(
        async (direction: 'prev' | 'next') => {
            const duration = rangeEnd.getTime() - rangeStart.getTime();
            const shiftMs = direction === 'prev' ? -duration : duration;

            const newStart = new Date(rangeStart.getTime() + shiftMs);
            const newEnd = new Date(rangeEnd.getTime() + shiftMs);

            videoPlayer.pause();
            setRangeStart(newStart);
            setRangeEnd(newEnd);
            setCurrentTime(newStart);
            await videoPlayer.loadChunk(newStart);
        },
        [rangeStart, rangeEnd, videoPlayer]
    );

    const handleSliderChange = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
            const ms = parseInt(e.target.value, 10);
            if (!Number.isNaN(ms)) {
                await videoPlayer.seekToTime(new Date(ms));
            }
        },
        [videoPlayer]
    );

    const handleSliderInteractionStart = useCallback(() => {
        setIsDraggingSlider(true);
        if (videoPlayer.isPlaying) videoPlayer.pause();
    }, [videoPlayer]);

    const handleSliderInteractionEnd = useCallback(() => {
        setIsDraggingSlider(false);
    }, []);

    // Timeline track width observer
    useEffect(() => {
        const track = timelineTrackRef.current;
        if (!track) return;
        const updateWidth = () => setTimelineTrackWidth(track.getBoundingClientRect().width);
        updateWidth();
        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(updateWidth);
            observer.observe(track);
            return () => observer.disconnect();
        }
        window.addEventListener('resize', updateWidth);
        return () => window.removeEventListener('resize', updateWidth);
    }, []);

    // Hover Tooltip handlers
    const sliderMin = rangeStart.getTime();
    const sliderMax = rangeEnd.getTime();
    const hasValidTimelineRange = sliderMax > sliderMin;

    const handleTimelineMouseMove = useCallback(
        (e: React.MouseEvent<HTMLDivElement>) => {
            if (!hasValidTimelineRange) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const ratio = (e.clientX - rect.left) / rect.width;
            const clampedRatio = Math.min(1, Math.max(0, ratio));
            const hoverMs = sliderMin + clampedRatio * (sliderMax - sliderMin);
            setHoverTime(new Date(hoverMs));
            setHoverPercent(clampedRatio * 100);
            setIsTimelineHovered(true);
        },
        [hasValidTimelineRange, sliderMin, sliderMax]
    );

    const handleTimelineMouseLeave = useCallback(() => {
        setHoverTime(null);
        setHoverPercent(null);
        setIsTimelineHovered(false);
    }, []);

    // Computed slider values
    const baseDisplayTime = videoPlayer.currentTime || currentTime;
    const displayTime = !isDraggingSlider && syntheticTime ? syntheticTime : !isDraggingSlider && probePreviewTime ? probePreviewTime : baseDisplayTime;
    const sliderValue = displayTime?.getTime() ?? sliderMin;
    const boundedSliderValue = Math.min(sliderMax, Math.max(sliderMin, sliderValue));
    const sliderProgress = sliderMax > sliderMin ? ((sliderValue - sliderMin) / (sliderMax - sliderMin)) * 100 : 0;
    const clampedProgress = Math.min(100, Math.max(0, sliderProgress));
    const thumbSizePx = 12;
    const thumbLeftPx = timelineTrackWidth > 0 ? Math.max(0, Math.min(timelineTrackWidth - thumbSizePx, (timelineTrackWidth * clampedProgress) / 100 - thumbSizePx / 2)) : 0;

    // Tooltip overlap logic
    const isTooltipReady = timelineTrackWidth > 0;
    const overlapThresholdPct = 4;
    const showHoverTooltip = !isDraggingSlider && isTimelineHovered && hoverPercent !== null && hoverTime !== null && hasValidTimelineRange && isTooltipReady;
    const hideCurrentTooltip = showHoverTooltip && Math.abs((hoverPercent ?? 0) - clampedProgress) < overlapThresholdPct;
    const showCurrentTooltip = isTooltipReady && !hideCurrentTooltip;
    const showInlineSeekController = !videoPlayer.isPlaying && !videoPlayer.isLoading && !videoPlayer.isProbing;
    const eventMarkerPercent = getEventMarkerPercent(timestamp, rangeStart, rangeEnd);
    const eventTimeDisplayLabel = formatTimeForSeekUnit(timestamp, seekUnit);
    const currentTooltipLabel = formatTimeForSeekUnit(displayTime, seekUnit);
    const hoverTooltipLabel = formatTimeForSeekUnit(hoverTime, seekUnit);

    // Tooltip positioning effect
    useEffect(() => {
        if (timelineTrackWidth > 0 && Number.isFinite(clampedProgress)) {
            setCurrentTooltipLeftPx((timelineTrackWidth * clampedProgress) / 100);
        } else {
            setCurrentTooltipLeftPx(0);
        }
        if (showHoverTooltip && hoverPercent !== null) {
            setHoverTooltipLeftPx((timelineTrackWidth * hoverPercent) / 100);
        }
    }, [clampedProgress, showHoverTooltip, hoverPercent, timelineTrackWidth]);

    return (
        <div style={{ display: 'flex', flexDirection: 'row', width: '100%', height: '450px', gap: '8px' }}>
            <div
                ref={containerRef}
                className={`video-panel`}
                style={{ flex: '1 1 50%', minWidth: 0, height: '100%', '--panel-text-color': '#fff', '--panel-bg-color': '#1e1e1e' } as React.CSSProperties}
            >
                {/* Video Area */}
                <div className="video-container" style={{ minHeight: '350px' }}>
                    <video ref={videoRef} playsInline muted />
                    {videoPlayer.isLoading && (
                        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--neo-bg-canvas, var(--neo-bg-primary, #1e1e1e))' }}>
                            <span style={{ fontSize: '12px', color: 'var(--neo-text-primary, #f1f1f1)' }}>{t('event-detail.loading.label')}</span>
                        </div>
                    )}
                </div>

                {/* Controls Bar */}
                <div className="controls-bar">
                    <div className="timeline-section">
                        <div className="timeline-top">
                            <div className="timeline-track-row">
                                <span className="timeline-edge-label">{formatTimeLabel(rangeStart)}</span>
                                <div className="timeline-track-shell">
                                    <div className="tooltip-lane">
                                        {showCurrentTooltip && (
                                            <div ref={currentTooltipRef} className="current-time-badge" style={{ left: `${currentTooltipLeftPx}px` }}>
                                                {currentTooltipLabel}
                                            </div>
                                        )}
                                        {showHoverTooltip && hoverPercent !== null && (
                                            <div ref={hoverTooltipRef} className="hover-time-badge" style={{ left: `${hoverTooltipLeftPx}px` }}>
                                                {hoverTooltipLabel}
                                            </div>
                                        )}
                                    </div>
                                    <div
                                        ref={timelineTrackRef}
                                        className={`timeline-track${eventMarkerPercent !== null ? ' has-event-marker' : ''}`}
                                        onMouseMove={handleTimelineMouseMove}
                                        onMouseLeave={handleTimelineMouseLeave}
                                    >
                                        {/* Missing Data Segments */}
                                        <div className="timeline-missing-overlay" aria-hidden>
                                            {missingSegments.map((segment, index) => (
                                                <span
                                                    key={`${segment.left.toFixed(3)}-${segment.width.toFixed(3)}-${index}`}
                                                    className="timeline-missing-segment"
                                                    style={{
                                                        left: `${segment.left}%`,
                                                        width: `${segment.width}%`,
                                                        backgroundColor: `rgba(248, 113, 113, ${MISSING_SEGMENT_ALPHA})`,
                                                    }}
                                                />
                                            ))}
                                        </div>
                                        <div className="timeline-progress" style={{ width: `${clampedProgress}%` }} />
                                        <div className="timeline-thumb" style={{ left: `${thumbLeftPx}px` }} />
                                        <input
                                            type="range"
                                            min={sliderMin}
                                            max={sliderMax}
                                            value={boundedSliderValue}
                                            onChange={handleSliderChange}
                                            onMouseDown={handleSliderInteractionStart}
                                            onMouseUp={handleSliderInteractionEnd}
                                            onMouseLeave={handleSliderInteractionEnd}
                                        />
                                        {eventMarkerPercent !== null && (
                                            <button
                                                type="button"
                                                className="timeline-event-marker"
                                                style={{ left: `${eventMarkerPercent}%` }}
                                                onClick={() => void handleJumpToEvent()}
                                                disabled={videoPlayer.isLoading || videoPlayer.isProbing}
                                                aria-label={t('event-detail.jump-time.label', { time: eventTimeDisplayLabel })}
                                                title={eventTimeDisplayLabel}
                                            >
                                                <span className="timeline-event-marker__arrow" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <span className="timeline-edge-label">{formatTimeLabel(rangeEnd)}</span>
                            </div>
                        </div>

                        <div className="timeline-controls-row event-controls-row">
                            <div className="event-left-seek-controls">
                                {showInlineSeekController && (
                                    <div className="seek-control-inline">
                                        <IconButton
                                            icon={<MdKeyboardDoubleArrowLeft size={18} />}
                                            onClick={handlePrevChunk}
                                            aria-label={t('event-detail.previous-step.label')}
                                            variant="ghost"
                                            size="xsm"
                                            className="seek-btn"
                                        />
                                        <Input
                                            type="number"
                                            className="seek-input"
                                            value={seekStepDraft}
                                            onChange={handleSeekStepDraftChange}
                                            onBlur={commitSeekStepDraft}
                                            onKeyDown={handleSeekStepKeyDown}
                                            min={1}
                                            size="sm"
                                            style={{ height: '24px', minHeight: '24px', padding: '0 8px' }}
                                        />
                                        <Dropdown.Root
                                            options={[
                                                { label: t('video-seek-unit.frame.label'), value: 'frame' },
                                                { label: t('video-seek-unit.sec.label'), value: 'sec' },
                                                { label: t('video-seek-unit.min.label'), value: 'min' },
                                            ]}
                                            value={seekUnit}
                                            onChange={(val) => setSeekUnit(val as EventSeekUnit)}
                                        >
                                            <Dropdown.Trigger className="dropdown-trigger-sm seek-unit-dropdown" />
                                            <Dropdown.Menu className="seek-unit-menu">
                                                <Dropdown.List />
                                            </Dropdown.Menu>
                                        </Dropdown.Root>
                                        <IconButton
                                            icon={<MdKeyboardDoubleArrowRight size={18} />}
                                            onClick={handleNextChunk}
                                            aria-label={t('event-detail.next-step.label')}
                                            variant="ghost"
                                            size="xsm"
                                            className="seek-btn"
                                        />
                                    </div>
                                )}
                            </div>
                            <div className="timeline-left-controls event-center-controls">
                                <IconButton
                                    icon={<MdSkipPrevious size={24} />}
                                    onClick={() => handleShiftWindow('prev')}
                                    variant="none"
                                    className="nav-btn"
                                    aria-label={t('event-detail.previous-window.label')}
                                />
                                <IconButton
                                    icon={<MdKeyboardDoubleArrowLeft size={20} />}
                                    onClick={() => void handleShiftSeconds(-1)}
                                    disabled={videoPlayer.isProbing || videoPlayer.isLoading}
                                    variant="none"
                                    className="nav-btn quick-seek-btn"
                                    aria-label={t('event-detail.back-second.label')}
                                    isToolTip
                                    toolTipContent="-1s"
                                />
                                <IconButton
                                    icon={videoPlayer.isPlaying ? <MdPause size={24} /> : <MdPlayArrow size={24} />}
                                    onClick={handlePlayToggle}
                                    disabled={videoPlayer.isProbing}
                                    variant="none"
                                    className="play-btn"
                                    aria-label={t(videoPlayer.isPlaying ? 'event-detail.pause.label' : 'event-detail.play.label')}
                                />
                                <IconButton
                                    icon={<MdKeyboardDoubleArrowRight size={20} />}
                                    onClick={() => void handleShiftSeconds(1)}
                                    disabled={videoPlayer.isProbing || videoPlayer.isLoading}
                                    variant="none"
                                    className="nav-btn quick-seek-btn"
                                    aria-label={t('event-detail.forward-second.label')}
                                    isToolTip
                                    toolTipContent="+1s"
                                />
                                <IconButton icon={<MdSkipNext size={24} />} onClick={() => handleShiftWindow('next')} variant="none" className="nav-btn" aria-label={t('event-detail.next-window.label')} />
                            </div>
                            <div className="timeline-right-controls event-right-controls">
                                <IconButton
                                    icon={<LuTimerReset size={18} />}
                                    onClick={() => void handleJumpToEvent()}
                                    disabled={videoPlayer.isProbing || videoPlayer.isLoading}
                                    variant="secondary"
                                    aria-label={t('event-detail.jump.label')}
                                    isToolTip
                                    toolTipContent={t('event-detail.event-time.label', { time: eventTimeDisplayLabel })}
                                />
                                {hasChartData && (
                                    <IconButton
                                        icon={<MdShowChart size={20} />}
                                        onClick={() => {
                                            const next = !showChart;
                                            setShowChart(next);
                                            onChartToggle?.(next);
                                        }}
                                        aria-label={t('event-detail.toggle-chart.label')}
                                        variant={showChart ? 'primary' : 'secondary'}
                                    />
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            {hasChartData && (
                <div
                    style={{
                        flex: showChart ? '1 1 50%' : '0 0 0px',
                        minWidth: 0,
                        height: '100%',
                        overflow: 'hidden',
                        opacity: showChart ? 1 : 0,
                        transition: 'flex 0.3s ease, opacity 0.3s ease',
                        display: 'flex',
                        flexDirection: 'column',
                    }}
                >
                    <div style={{ flex: 1, minHeight: 0 }}>
                        {chartMounted && (
                            <EventSyncChart
                                cameraId={cameraId}
                                event={event}
                                eventTimestamp={timestamp}
                                currentTime={currentTime}
                                isPlaying={videoPlayer.isPlaying}
                                onSeek={handleChartSeek}
                                cameraDetail={cameraDetail}
                                rangeStart={rangeStart}
                                rangeEnd={rangeEnd}
                                baseUrl={baseUrl}
                            />
                        )}
                    </div>
                    {showChart && chartSlot && <div style={{ flex: 'none', padding: '8px 4px 0' }}>{chartSlot}</div>}
                </div>
            )}
        </div>
    );
};

// 10 minutes before and after event timestamp
const rangeMs = 10 * 60 * 500;
export const EventDetailModal = ({ isOpen, onClose, event, baseUrl }: EventDetailModalProps) => {
    const { t, i18n } = useTranslation();
    const [cameraDetail, setCameraDetail] = useState<CameraInfo | null>(null);
    const [isChartOpen, setIsChartOpen] = useState(false);

    useEffect(() => {
        if (!isOpen || !event?.cameraId) {
            setCameraDetail(null);
            return;
        }

        getCamera(event.cameraId, baseUrl)
            .then((res) => {
                if (res.success && res.data) {
                    setCameraDetail(res.data);
                }
            })
            .catch(() => {
                setCameraDetail(null);
            });
    }, [isOpen, event?.cameraId]);

    useEffect(() => {
        if (!isOpen) setIsChartOpen(false);
    }, [isOpen]);

    if (!event) return null;

    const eventTypeLabel = t(`camera-events.${normalizeEventTypeLabel(event.valueLabel)}.label`);
    const eventTypeStyleSuffix = getEventTypeStyleSuffix(event.valueLabel);

    const metadataContent = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <TextHighlight variant="muted">{t('camera-events.camera.label')}</TextHighlight>
                    <TextHighlight>{event.cameraId}</TextHighlight>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <TextHighlight variant="muted">{t('camera-events.time.label')}</TextHighlight>
                    <TextHighlight>{event.timestamp.toLocaleString(getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US')}</TextHighlight>
                </span>
                {event.rule_name && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <TextHighlight variant="muted">{t('camera-events.rule.label')}</TextHighlight>
                        <TextHighlight>{event.rule_name}</TextHighlight>
                    </span>
                )}
                {event.expressionText && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <TextHighlight variant="muted">{t('event-detail.condition.label')}</TextHighlight>
                        <TextHighlight variant="warning" style={{ fontFamily: 'monospace' }}>
                            {event.expressionText}
                        </TextHighlight>
                    </span>
                )}
            </div>
            {event.usedCountsSnapshot && Object.keys(event.usedCountsSnapshot).length > 0 && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <TextHighlight variant="muted">{t('event-detail.detected.label')}</TextHighlight>
                    {Object.entries(event.usedCountsSnapshot).map(([obj, count]) => (
                        <Badge key={obj} variant="primary" size="sm">
                            <TextHighlight variant="neutral" style={{ textTransform: 'none' }}>
                                {obj}: {String(count)}
                            </TextHighlight>
                        </Badge>
                    ))}
                </div>
            )}
        </div>
    );

    return (
        <Modal.Root isOpen={isOpen} onClose={onClose} className="event-detail-modal-root" style={{ width: isChartOpen ? '80%' : '50%', transition: 'width 0.3s ease' }}>
            <Modal.Header>
                <Modal.Title>
                    <Badge
                        variant="neutral"
                        showDot
                        className={`event-type-badge event-type-badge--${eventTypeStyleSuffix}`}
                    >
                        {eventTypeLabel}
                    </Badge>
                    {t('event-detail.event.label')} <TextHighlight style={{ fontSize: '12px' }}>{event.name}</TextHighlight>
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content style={{ flex: 'none' }}>
                    <EventMediaSection
                        cameraId={event.cameraId}
                        event={event}
                        timestamp={event.timestamp}
                        cameraDetail={cameraDetail}
                        rangeMs={rangeMs}
                        onChartToggle={setIsChartOpen}
                        chartSlot={metadataContent}
                        baseUrl={baseUrl}
                    />
                </Modal.Content>
                {!isChartOpen && <Modal.Content style={{ flex: 'none' }}>{metadataContent}</Modal.Content>}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel />
            </Modal.Footer>
        </Modal.Root>
    );
};
