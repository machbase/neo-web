import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { VariableHeader } from './header';
import { VariableHeader as PublicVariableHeader } from '@/public-dashboard/components/variable/VariableHeader';

it.each(['editor', 'public'])('translates the apply action for %s while retaining user values', async (mode) => {
    const variable = { id: 'id', label: 'SQL name', key: '{{plant}}', type: 'SELECT', use: { id: 'a', type: 'CSV', value: 'Plant A' }, valueList: [{ id: 'a', type: 'CSV', value: 'Plant A' }, { id: 'b', type: 'CSV', value: 'Plant B' }] };
    const board = { dashboard: { variables: [variable] } };
    const callback = jest.fn();
    render(<RecoilRoot>{mode === 'editor' ? <VariableHeader pBoardInfo={board} pSelectVariable="ALL" pViewMode callback={callback} /> : <PublicVariableHeader pBoardInfo={board} pSelectVariable="ALL" callback={callback} />}</RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('SQL name')).toBeInTheDocument();
        expect(screen.getByText('Plant A')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Plant A'));
        fireEvent.click(screen.getByTestId(mode === 'editor' ? 'variable-option-Plant%20B' : 'option-Plant%20B'));
        fireEvent.click(screen.getByText('적용'));
        expect(callback).toHaveBeenCalledWith([{ ...variable, use: variable.valueList[1] }]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
