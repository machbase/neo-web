import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { TextOptions } from './TextOptions';

it('translates text options without changing saved values or other settings', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const option = { type: 'Text', theme: 'dark', blockList: [], transformBlockList: [], chartOptions: { color: [[0, '#ffffff']], fontSize: 12, custom: 'SQL value' } };
        const save = jest.fn();
        render(<TextOptions pPanelOption={option} pSetPanelOption={save} />);
        save.mockClear();
        fireEvent.click(screen.getByText('텍스트 설정'));
        fireEvent.change(screen.getByLabelText('글자 크기'), { target: { value: '18' } });
        const next = save.mock.calls[0][0](option);
        expect(next.chartOptions).toEqual({ ...option.chartOptions, fontSize: '18' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
