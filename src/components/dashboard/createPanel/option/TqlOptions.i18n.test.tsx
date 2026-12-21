import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import { TqlOptions } from './TqlOptions';

test('translates guidance and keeps TQL examples and variable syntax unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<TqlOptions />);
        expect(screen.getByText('TQL 파일 안에서 theme("...")로 차트 테마를 설정하세요.')).toBeInTheDocument();
        expect(screen.getByText('theme("chalk"),')).toBeInTheDocument();
        fireEvent.click(screen.getByText('매개변수'));
        const section = screen.getByTestId('parameter-variables-section');
        expect(within(section).getByText(/\{\{from_str\}\}: 날짜 문자열 \(YYYY-MM-DD HH:MI:SS\)/)).toBeInTheDocument();
        expect(within(section).getByText(/\{\{period_unit\}\}: 기간 단위 \(예: sec\)/)).toBeInTheDocument();
        fireEvent.click(screen.getByText('플러그인'));
        expect(screen.getByText('plugins("gl"),')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
