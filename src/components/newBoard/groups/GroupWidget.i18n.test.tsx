import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { GroupWidget } from './GroupWidget';

jest.mock('./useOpenGroupItem', () => ({ useOpenGroupItem: () => jest.fn() }));
jest.mock('./groupResources', () => ({ findMissingItems: jest.fn().mockResolvedValue(new Set()) }));
jest.mock('./AppIcon', () => ({ AppIcon: () => null }));

test('translates group controls without changing its name or visibility', async () => {
    const group = { id: '1', name: 'Plant A', caption: 'Line 3', color: '#ffffff', visibility: 'shared' as const, owner: 'admin', items: [], updatedAt: 1 };
    const add = jest.fn();
    render(<GroupWidget pGroup={group} pSize={1} pActive={false} pOnEdit={jest.fn()} pOnAddItems={add} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('공유')).toBeInTheDocument();
        expect(screen.getByText('Plant A')).toBeInTheDocument();
        expect(screen.getByText(/Line 3/)).toBeInTheDocument();
        screen.getByRole('button', { name: 'Plant A에 항목 추가' }).click();
        expect(add).toHaveBeenCalledWith(group);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
