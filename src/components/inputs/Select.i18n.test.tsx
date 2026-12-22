import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { InputSelector } from './InputSelector';
import { Select } from '@/public-dashboard/components/inputs/Select';

it('translates placeholders while passing selected and typed values unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const typed = jest.fn();
        const selected = jest.fn();
        render(<><InputSelector pOptions={['SQL']} onChange={typed} /><Select pOptions={['TQL']} onChange={selected} /></>);
        const inputs = screen.getAllByPlaceholderText('선택...');
        fireEvent.change(inputs[0], { target: { value: 'my_Table' } });
        expect(typed.mock.calls[0][0].target.value).toBe('my_Table');
        fireEvent.click(inputs[1]);
        fireEvent.click(screen.getByText('TQL'));
        expect(selected.mock.calls[0][0].target.value).toBe('TQL');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
