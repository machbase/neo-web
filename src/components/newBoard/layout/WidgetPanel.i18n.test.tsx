import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { listResources } from '../groups/groupResources';
import { WidgetPanel } from './WidgetPanel';

jest.mock('../groups/groupResources', () => ({ listResources: jest.fn().mockResolvedValue([]) }));
jest.mock('../groups/GroupWidget', () => ({ GroupGlyph: () => null }));
jest.mock('../groups/GroupItemIcon', () => ({ GroupItemIcon: () => null }));

test('changes widget labels but preserves a group and its add action', async () => {
    const add = jest.fn();
    const group = { id: 'g1', name: 'Plant A', color: '#ffffff', visibility: 'private' as const, owner: 'admin', items: [], updatedAt: 1 };
    render(<WidgetPanel pNodes={[]} pGroups={[group]} pOnAdd={add} pOnNewGroup={jest.fn()} pOnClose={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('heading', { name: '위젯' })).toBeInTheDocument();
        expect(screen.getByText('Plant A')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Plant A 추가' }));
        expect(add).toHaveBeenCalledTimes(1);
        expect(add.mock.calls[0][0]()).toEqual(expect.objectContaining({ type: 'group', groupId: 'g1' }));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    { term: 'Shared', translated: '공유', name: 'Plant A', id: 'group:g1', widget: { type: 'group', groupId: 'g1' } },
    { term: 'Package', translated: '패키지', name: 'neo-pkg-sensor', id: 'item:package:neo-pkg-sensor', widget: { type: 'item', settings: { kind: 'package', ref: 'neo-pkg-sensor', label: 'neo-pkg-sensor' } } },
])('keeps the $term search and add action when switching to Korean', async ({ term, translated, name, id, widget }) => {
    const add = jest.fn();
    const group = { id: 'g1', name: 'Plant A', color: '#ffffff', visibility: 'shared' as const, owner: 'admin', items: [], updatedAt: 1 };
    jest.mocked(listResources).mockImplementation(async kind =>
        kind === 'package' ? [{ kind, ref: 'neo-pkg-sensor', label: 'neo-pkg-sensor' }] : []
    );
    try {
        render(<WidgetPanel pNodes={[]} pGroups={[group]} pOnAdd={add} pOnNewGroup={jest.fn()} pOnClose={jest.fn()} />);
        const search = screen.getByRole('textbox');
        const row = `new-board-panel-${id}`;
        fireEvent.change(search, { target: { value: term } });
        expect(await screen.findByTestId(row)).toHaveTextContent(term);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(search).toHaveValue(term);
        expect(screen.getByTestId(row)).toHaveTextContent(translated);
        for (const value of [translated, name]) {
            fireEvent.change(search, { target: { value } });
            expect(screen.getByTestId(row)).toHaveTextContent(name);
        }
        fireEvent.click(screen.getByRole('button', { name: `${name} 추가` }));
        expect(add.mock.calls[0][0]()).toMatchObject(widget);
    } finally {
        jest.mocked(listResources).mockResolvedValue([]);
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('finds built-in widgets by Korean and their original English name', async () => {
    render(<WidgetPanel pNodes={[]} pGroups={[]} pOnAdd={jest.fn()} pOnNewGroup={jest.fn()} pOnClose={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        const search = screen.getByRole('textbox', { name: '위젯 검색' });
        fireEvent.change(search, { target: { value: '아날로그' } });
        expect(screen.getByTestId('new-board-panel-clock-analog')).toBeInTheDocument();
        fireEvent.change(search, { target: { value: 'Analog clock' } });
        expect(screen.getByTestId('new-board-panel-clock-analog')).toBeInTheDocument();
        await act(async () => { await Promise.resolve(); });
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
