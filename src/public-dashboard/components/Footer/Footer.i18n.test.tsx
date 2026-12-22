import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import Footer from './Footer';

it('translates the footer while preserving the brand and link destinations', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<Footer />);
        expect(screen.getByText('올인원 시계열 DBMS - Machbase Neo')).toBeInTheDocument();
        expect(screen.getByText('Machbase 제공')).toHaveAttribute('href', 'https://www.machbase.com/en');
        expect(screen.getByRole('link', { name: /Machbase Neo/ })).toHaveAttribute('href', 'https://neo.machbase.com');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Powered by Machbase')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
