import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useSelectedTabId, useTabBoards } from '@/features/tabs/runtime';
import { NewTabMenu } from './NewTabMenu';

let tabs: { types: string[]; names: string[]; selected: number };
const Watch = () => {
    const boards = useTabBoards();
    const selected = useSelectedTabId();
    tabs = { types: boards.map(({ type }) => type), names: boards.map(({ name }) => name), selected: boards.findIndex(({ id }) => id === selected) };
    return null;
};

const open = () => {
    const button = screen.getByRole('button', { name: 'New' });
    act(() => {
        button.focus();
        fireEvent.click(button);
    });
    return { button, menu: screen.getByTestId('new-tab-menu') };
};

beforeEach(() => {
    render(
        <TabsTestRoot initialBoards={[{ id: 'home', type: 'home', name: 'Home', path: '', code: undefined }, { id: 'a', type: 'sql', name: 'a.sql', path: '/', code: '' }] as any} initialSelectedTab="home">
            <Watch />
            <NewTabMenu />
        </TabsTestRoot>,
    );
});

test('each kind opens an empty editor of it as the last tab, and picks it', () => {
    const labels = within(open().menu).getAllByRole('button').map((item) => item.textContent);
    expect(labels).toEqual(['SQL editor', 'TQL editor', 'Worksheet', 'Dashboard', 'Tag Analyzer']);
    ['sql', 'tql', 'wrk', 'dsh', 'taz'].forEach((type, index) => {
        const menu = screen.queryByTestId('new-tab-menu') ?? open().menu;
        act(() => void fireEvent.click(within(menu).getByText(labels[index]!)));
        expect(screen.queryByTestId('new-tab-menu')).not.toBeInTheDocument();
        expect(tabs.types).toHaveLength(3 + index);
        expect(tabs.types.at(-1)).toBe(type);
        expect(tabs.selected).toBe(2 + index);
    });
    expect(tabs.names.slice(2)).toEqual(['SQL', 'TQL', 'Worksheet', 'Dashboard', 'Tag Analyzer']);
});

test('Escape closes the menu and gives the focus back to the button', () => {
    const { button, menu } = open();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(menu).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('new-tab-menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
});
