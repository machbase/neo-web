import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { loadCameras, queryCameraEvents } from '@/components/dashboard/panels/video/utils/api';
import { EventPage } from './index';

jest.mock('./EventDetailModal', () => ({ EventDetailModal: () => null }));
jest.mock('@/components/dashboard/panels/video/utils/api', () => ({ loadCameras: jest.fn(), queryCameraEvents: jest.fn(), buildBaseUrl: (ip: string, port: number) => `http://${ip}:${port}` }));

it('translates filters and preserves server event data and event type values', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(loadCameras).mockResolvedValue([{ id: 'CAM_SQL', label: 'User Camera' }] as never);
        jest.mocked(queryCameraEvents).mockResolvedValue({ total_count: 1, total_pages: 1, events: [{ time: '2025-01-01T00:00:00Z', camera_id: 'CAM_SQL', rule_id: 'R1', rule_name: '사용자 Rule', expression_text: 'person > 2', value_label: 'TRIGGER', used_counts_snapshot: '{"person":3}' }] } as never);
        render(<EventPage pServerConfig={{ alias: 'SQL Server', ip: '192.0.2.1', port: 8000 }} />);
        expect(await screen.findByText('사용자 Rule')).toBeInTheDocument();
        expect(screen.getByText('person > 2')).toBeInTheDocument();
        expect(screen.getByText('person: 3')).toHaveStyle({ textTransform: 'none' });
        expect(screen.getByText('이벤트 종류')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '검색' }));
        await waitFor(() => expect(queryCameraEvents).toHaveBeenLastCalledWith(expect.objectContaining({ event_type: 'ALL', page: 1 }), 'http://192.0.2.1:8000'));
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('person: 3')).toHaveStyle({ textTransform: 'none' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates all event tooltips in place without querying again or changing server labels', async () => {
    const labels = ['MATCH', 'TRIGGER', 'RESOLVE', 'ERROR', 'UNKNOWN', 'custom'];
    const events = labels.map((value_label, index) => ({
        time: '2025-01-01T00:00:00Z', camera_id: 'CAM_SQL', rule_id: String(index), rule_name: 'Custom rule', value_label,
    }));
    jest.mocked(loadCameras).mockResolvedValue([]);
    jest.mocked(queryCameraEvents).mockClear().mockResolvedValue({ total_count: events.length, total_pages: 1, events } as never);
    const { container } = render(<EventPage />);
    await screen.findAllByText('Custom rule');
    try {
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            const tips = Array.from(container.querySelectorAll('[data-tooltip-id="event-tooltip"]'), node => node.getAttribute('data-tooltip-content'));
            expect(tips).toEqual(expect.arrayContaining(lang === 'ko' ? ['일치', '발생', '해제', '오류', '알 수 없음'] : ['Match', 'Trigger', 'Resolve', 'Error', 'Unknown']));
            expect(tips.filter(tip => tip === (lang === 'ko' ? '알 수 없음' : 'Unknown'))).toHaveLength(2);
        }
        expect(queryCameraEvents).toHaveBeenCalledTimes(1);
        expect(events.map(event => event.value_label)).toEqual(labels);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
