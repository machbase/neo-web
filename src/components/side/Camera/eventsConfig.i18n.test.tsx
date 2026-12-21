import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { getEventRules, updateEventRule } from '@/api/repository/mediaSvr';
import { EventsConfig } from './eventsConfig';

jest.mock('./eventsModal', () => ({ EventsModal: () => null }));
jest.mock('@/api/repository/mediaSvr', () => ({ getEventRules: jest.fn(), updateEventRule: jest.fn(), deleteEventRule: jest.fn() }));

it('shows Korean headings while preserving rule values when enabling a rule', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getEventRules).mockResolvedValue({ success: true, data: { event_rules: [{ rule_id: 'r1', name: 'SQL rule', expression_text: 'person > 2', record_mode: 'ALL_MATCHES', enabled: false }] } } as never);
        jest.mocked(updateEventRule).mockResolvedValue({ success: true } as never);
        render(<EventsConfig selectedCamera="CAM_01" baseUrl="http://server" />);
        expect(await screen.findByText('SQL rule')).toBeInTheDocument();
        expect(screen.getByText('규칙 만들기')).toBeInTheDocument();
        expect(screen.getByText('person > 2')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox').nextElementSibling as HTMLElement);
        await waitFor(() => expect(updateEventRule).toHaveBeenCalledWith('CAM_01', 'r1', { name: 'SQL rule', expression_text: 'person > 2', record_mode: 'ALL_MATCHES', enabled: true }, 'http://server'));
        fireEvent.click(screen.getByRole('button', { name: 'SQL rule 삭제' }));
        expect(screen.getByText('"SQL rule"')).toBeInTheDocument();
        expect(screen.getByRole('dialog')).toHaveTextContent('이 작업은 되돌릴 수 없습니다.');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
