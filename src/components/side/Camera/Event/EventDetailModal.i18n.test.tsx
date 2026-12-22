import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { EventDetailModal } from './EventDetailModal';

const mockSeekToTime = jest.fn();

jest.mock('react-tooltip', () => ({ Tooltip: ({ content }: { content?: string }) => <span data-testid="tooltip">{content}</span> }));

jest.mock('@/api/repository/mediaSvr', () => ({ getCamera: jest.fn().mockResolvedValue({ success: false }) }));
jest.mock('@/components/dashboard/panels/video/utils/api', () => ({ getTimeRange: jest.fn().mockResolvedValue(null) }));
jest.mock('@/components/dashboard/panels/video/hooks/useCameraRollupGaps', () => ({ useCameraRollupGaps: () => [] }));
jest.mock('@/components/dashboard/panels/video/hooks/useVideoPlayer', () => ({ useVideoPlayer: () => ({ isLoading: false, isPlaying: false, isProbing: false, fps: 30, currentTime: new Date('2025-01-01T00:00:00Z'), loadChunk: jest.fn(), pause: jest.fn(), play: jest.fn(), seekToTime: mockSeekToTime }) }));
jest.mock('./EventSyncChart', () => ({ EventSyncChart: () => null }));

it('translates video controls while keeping event data unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<EventDetailModal isOpen onClose={jest.fn()} event={{ id: 'id', timestamp: new Date('2025-01-01T00:00:00Z'), name: 'SQL event', value: 1, valueLabel: 'TRIGGER', expressionText: 'person > 2', usedCountsSnapshot: { person: 3 }, cameraId: 'CAM_01', ruleId: 'rule', rule_name: '사용자 Rule' }} />);
        expect(screen.getByText('조건')).toBeInTheDocument();
        expect(screen.getByText('person > 2')).toBeInTheDocument();
        expect(screen.getByText('person: 3')).toHaveStyle({ textTransform: 'none' });
        expect(screen.getByText('CAM_01')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '이전 구간' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '재생' })).toBeInTheDocument();
        expect(screen.getAllByTestId('tooltip').some((tip) => tip.textContent?.startsWith('이벤트 '))).toBe(true);
        fireEvent.click(screen.getByText('프레임'));
        fireEvent.click(screen.getByTestId('option-sec'));
        expect(screen.getByText('초')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '설정한 간격만큼 앞으로 이동' }));
        expect(mockSeekToTime).toHaveBeenCalledWith(new Date('2025-01-01T00:00:05Z'));
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('SEC')).toBeInTheDocument();
        expect(screen.getAllByTestId('tooltip').some((tip) => tip.textContent?.startsWith('EVENT '))).toBe(true);
        expect(screen.getByText('person > 2')).toBeInTheDocument();
        expect(screen.getByText('person: 3')).toHaveStyle({ textTransform: 'none' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates the event badge and local date format without changing the timestamp or badge color', async () => {
    const timestamp = new Date('2025-04-12T05:06:07Z');
    const event = { id: 'id', timestamp, name: 'SQL event', value: 1, valueLabel: 'TRIGGER', cameraId: 'CAM_01', ruleId: 'rule', rule_name: 'Rule', expressionText: 'person > 2', usedCountsSnapshot: { person: 3 } };
    render(<EventDetailModal isOpen onClose={jest.fn()} event={event} />);
    try {
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getByText(lang === 'ko' ? '발생' : 'Trigger').closest('.event-type-badge--trigger')).toBeInTheDocument();
            expect(screen.getByText(timestamp.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US'))).toBeInTheDocument();
        }
        expect(event.valueLabel).toBe('TRIGGER');
        expect(event.timestamp.toISOString()).toBe('2025-04-12T05:06:07.000Z');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
