import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { GroupItemPicker } from './GroupItemPicker';

jest.mock('./groupResources', () => ({ listDirectory: jest.fn().mockResolvedValue([{ name: 'Plant.tql', isDir: false }]), listResources: jest.fn() }));
jest.mock('./GroupItemIcon', () => ({ GroupItemIcon: () => null }));

test('keeps selected file and group name when language changes', async () => {
    const group = { id: '1', name: 'Plant A', color: '#ffffff', visibility: 'private' as const, owner: 'admin', items: [], updatedAt: 1 };
    const add = jest.fn().mockResolvedValue(true);
    render(<GroupItemPicker pGroup={group} pOnAdd={add} pOnClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Plant.tql')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('select'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('“Plant A”에 추가')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('new-board-picker-add'));
        expect(add).toHaveBeenCalledWith([{ kind: 'file', ref: '/Plant.tql', label: 'Plant.tql' }]);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translates timer status without changing its schedule or requesting the list again', async () => {
    const { listResources } = await import('./groupResources');
    (listResources as jest.Mock).mockResolvedValue([{ kind: 'timer', ref: '42', label: 'Plant A', detail: '0 * * * * · Running', localDetail: { value: '0 * * * *', status: 'running' } }]);
    const group = { id: '1', name: 'Group', color: '#ffffff', visibility: 'private' as const, owner: 'admin', items: [], updatedAt: 1 };
    render(<GroupItemPicker pGroup={group} pOnAdd={jest.fn()} pOnClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('new-board-picker-tab-timer'));
    await waitFor(() => expect(screen.getByText('0 * * * * · Running')).toBeInTheDocument());
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('0 * * * * · 실행 중')).toBeInTheDocument();
        expect(listResources).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        (listResources as jest.Mock).mockReset();
    }
});
