import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { EventListModal } from './EventListModal';
import type { VideoEvent } from '../hooks/useCameraEvents';

it('translates event navigation while preserving server data and seek time', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const time = new Date('2025-01-02T03:04:05Z');
        const event: VideoEvent = { id: 'id1', timestamp: time, name: 'name', value: 7, valueLabel: 'server value', expressionText: 'COUNT(*) > 2', usedCountsSnapshot: { person: 3 }, cameraId: 'CAM_01', ruleId: 'rule', rule_name: 'My SQL rule' };
        const seek = jest.fn(); const close = jest.fn();
        render(<EventListModal events={[event]} onClose={close} onSeek={seek} />);
        expect(screen.getByText('이벤트 알림')).toBeInTheDocument();
        expect(screen.getByText('CAM_01')).toBeInTheDocument();
        expect(document.querySelector('.event-value-dot')).toHaveAttribute('data-tooltip-content', '알 수 없음');
        expect(event.valueLabel).toBe('server value');
        expect(screen.getByText('My SQL rule')).toBeInTheDocument();
        expect(screen.getByText('{"person":3}')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '이동' }));
        await act(async () => {});
        expect(seek).toHaveBeenCalledWith(time);
        expect(close).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates event tooltips in place while retaining the server labels and dot colors', async () => {
    const codes = ['MATCH', ' trigger ', 'RESOLVE', 'ERROR', 'UNKNOWN'];
    const events: VideoEvent[] = codes.map((valueLabel, index) => ({
        id: String(index), timestamp: new Date('2025-01-02T03:04:05Z'), name: 'name', value: index, valueLabel,
        expressionText: 'MATCH', usedCountsSnapshot: {}, cameraId: 'CAM', ruleId: 'rule', rule_name: 'TRIGGER',
    }));
    render(<EventListModal events={events} onClose={jest.fn()} onSeek={jest.fn()} />);
    const dots = Array.from(document.querySelectorAll('[data-tooltip-id="video-event-value-tooltip"]'));
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(dots.map((dot) => dot.getAttribute('data-tooltip-content'))).toEqual(language === 'ko'
                ? ['일치', '발생', '해제', '오류', '알 수 없음']
                : ['Match', 'Trigger', 'Resolve', 'Error', 'Unknown']);
            expect(dots.map((dot) => dot.className)).toEqual(['2', '1', '0', 'minus-1', 'default'].map((suffix) => 'event-value-dot value-' + suffix));
            expect(events.map((event) => event.valueLabel)).toEqual(codes);
            expect(screen.getAllByText('TRIGGER')[0]).toHaveAttribute('data-tooltip-content', 'MATCH');
        }
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
