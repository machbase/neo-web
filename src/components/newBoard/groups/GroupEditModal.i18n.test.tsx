import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { GroupEditModal } from './GroupEditModal';

test('changes labels while retaining entered group data', async () => {
    const save = jest.fn().mockResolvedValue(true);
    render(<GroupEditModal pOnSave={save} pOnDelete={jest.fn()} pOnClose={jest.fn()} />);
    fireEvent.change(screen.getByTestId('name'), { target: { value: 'Plant A' } });
    fireEvent.change(screen.getByTestId('caption'), { target: { value: 'Line 3' } });
    fireEvent.click(screen.getByTestId('visibility-shared'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('새 그룹')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('new-board-group-save'));
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Plant A', caption: 'Line 3', visibility: 'shared', items: [] }), undefined);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
