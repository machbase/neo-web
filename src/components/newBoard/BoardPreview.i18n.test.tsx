import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { BoardPreview } from './BoardPreview';

test('translates the worksheet example title without changing its markdown or SQL', async () => {
    await act(async () => { await i18n.changeLanguage('en'); });
    try {
        render(<BoardPreview pType="wrk" />);
        expect(screen.getByText('## Daily check')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('## 일일 점검')).toBeInTheDocument();
        expect(screen.getByText('SELECT')).toBeInTheDocument();
        expect(screen.getByText('count(*) FROM ...')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
