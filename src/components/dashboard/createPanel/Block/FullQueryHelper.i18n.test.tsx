import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { FULL_TYPING_QUERY_PLACEHOLDER } from '@/utils/constants';
import { FullQueryHelper } from './FullQueryHelper';

it('translates help while keeping SQL examples and field syntax unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<FullQueryHelper pIsShow />);
        fireEvent.click(screen.getByRole('button', { name: '직접 입력 도움말' }));
        expect(screen.getByText('전체 쿼리')).toBeInTheDocument();
        expect(screen.getByText("'TIME'(milli sec)")).toBeInTheDocument();
        expect(screen.getByText("'VALUE'(numeric)")).toBeInTheDocument();
        expect(screen.getByText(FULL_TYPING_QUERY_PLACEHOLDER)).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
