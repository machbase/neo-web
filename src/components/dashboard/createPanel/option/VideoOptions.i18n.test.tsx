import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { VideoOptions } from './VideoOptions';

jest.mock('@/components/buttons/OpenFileBtn', () => ({ OpenFileBtn: () => null }));
jest.mock('@/components/buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));

it('translates linked chart kinds and default names without writing labels into the board', async () => {
    const panels = [
        { id: 'a', type: 'Liquidfill', title: '' },
        { id: 'b', type: 'liquidfill', title: 'Line' },
        { id: 'c', type: 'Liquid fill', title: '' },
        { id: 'd', type: 'Line', title: 'custom' },
    ];
    const before = structuredClone(panels);
    const option = { id: 'video', title: 'Video', theme: 'dark', chartOptions: { dependent: { panels: ['a'], color: '#009CE0' } } };
    const save = jest.fn();
    render(<VideoOptions pBoardInfo={{ dashboard: { panels } }} pPanelOption={option} pSetPanelOption={save} />);
    fireEvent.click(screen.getByText('Dependent option'));
    fireEvent.click(screen.getByText('Add panel...'));
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            const ko = language === 'ko';
            const type = ko ? '물결 차트' : 'Liquid fill';
            const title = type + (ko ? ' 패널' : ' Panel');
            expect(screen.getByText(type)).toBeInTheDocument();
            expect(screen.getByText(title)).toBeInTheDocument();
            expect(screen.getByTestId('option-b')).toHaveTextContent('[' + type + '] Line');
            expect(screen.getByTestId('option-c')).toHaveTextContent('[' + type + '] ' + title);
            expect(screen.getByTestId('option-d')).toHaveTextContent(ko ? '[선 차트] custom' : '[Line] custom');
        }
        expect(save).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('option-b'));
        expect(save.mock.calls[0][0](option).chartOptions.dependent.panels).toEqual(['a', 'b']);
        expect(panels).toEqual(before);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
