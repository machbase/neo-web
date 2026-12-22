import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import AutoRefreshControl from './AutoRefreshControl';

it('shows Korean labels while retaining the original stored refresh value', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const onChange = jest.fn();
    render(<AutoRefreshControl pValue="Off" pOnChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '자동 새로 고침' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '5초' }));
    expect(onChange).toHaveBeenCalledWith('5 seconds');
    await act(async () => { await i18n.changeLanguage('en'); });
});
