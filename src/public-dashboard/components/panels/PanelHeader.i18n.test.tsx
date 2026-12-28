import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { PanelTitle as PanelHeader } from '@/components/dashboard/panels/PanelTitle';

test('translates only the empty title fallback and preserves an explicit chart title', async () => {
    const { rerender } = render(<PanelHeader surface="public" pPanelInfo={{ title: '', theme: 'dark' }} pIsHeader />);
    expect(screen.getByText('Chart')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('차트')).toBeInTheDocument();
        rerender(<PanelHeader surface="public" pPanelInfo={{ title: 'Chart', theme: 'dark' }} pIsHeader />);
        expect(screen.getByText('Chart')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
