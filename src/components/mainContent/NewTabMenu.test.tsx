import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useSelectedTabId, useTabBoards } from '@/features/tabs/runtime';
import { gShellList } from '@/recoil/recoil';
import { useSetRecoilState } from 'recoil';
import { useEffect } from 'react';
import { NewTabMenu } from './NewTabMenu';

let tabs: { types: string[]; names: string[]; selected: number };
const Watch = () => {
    const boards = useTabBoards();
    const selected = useSelectedTabId();
    tabs = { types: boards.map(({ type }) => type), names: boards.map(({ name }) => name), selected: boards.findIndex(({ id }) => id === selected) };
    return null;
};

const SHELLS = [
    { id: 'SHELL', type: 'term', label: 'SHELL', icon: 'console', command: 'neo shell' },
    { id: 'JSH', type: 'term', label: 'JSH', icon: 'console' },
    { id: 'c1', type: 'term', label: 'db-console', icon: 'database', theme: 'dracula' },
];
const Shells = () => {
    const set = useSetRecoilState<any>(gShellList);
    useEffect(() => set(SHELLS), [set]);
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
            <Shells />
            <NewTabMenu />
        </TabsTestRoot>,
    );
});

test('each kind opens an empty editor of it as the last tab, and picks it', () => {
    const labels = within(open().menu).getAllByRole('button').map((item) => item.textContent);
    expect(labels).toEqual(['SQL editor', 'TQL editor', 'Worksheet', 'Dashboard', 'Tag Analyzer', 'Shells']);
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

const row = () => screen.getByTestId('new-tab-shell');
const list = () => screen.queryByTestId('new-tab-shell-list');

test('the shells are beside the menu, and one opens as the last tab each time it is picked', () => {
    for (const count of [3, 4]) {
        open();
        fireEvent.mouseEnter(row());
        expect(row()).toHaveAttribute('aria-expanded', 'true');
        expect(within(list()!).getAllByRole('button').map((item) => item.textContent)).toEqual(['SHELL', 'JSH', 'db-console', 'New shell']);
        // a press in the list is not one outside the menu
        fireEvent.mouseDown(within(list()!).getByText('db-console'));
        act(() => void fireEvent.click(within(list()!).getByText('db-console')));
        expect(screen.queryByTestId('new-tab-menu')).not.toBeInTheDocument();
        expect(list()).toBeNull();
        expect(tabs.types).toHaveLength(count);
        expect([tabs.types.at(-1), tabs.names.at(-1), tabs.selected]).toEqual(['term', 'db-console', count - 1]);
    }
});

test('New shell opens the form that makes one', () => {
    open();
    fireEvent.mouseEnter(row());
    act(() => void fireEvent.click(screen.getByTestId('new-tab-shell-create')));
    expect(tabs.types.at(-1)).toBe('shell-manage');
});

test('the list goes a moment after the pointer is on another item, unless it came to the list', () => {
    jest.useFakeTimers();
    const { menu } = open();
    fireEvent.mouseEnter(row());
    fireEvent.mouseOver(within(menu).getByText('Worksheet'));
    fireEvent.mouseEnter(list()!);
    act(() => void jest.advanceTimersByTime(500));
    expect(list()).not.toBeNull();
    fireEvent.mouseOver(within(menu).getByText('Worksheet'));
    act(() => void jest.advanceTimersByTime(199));
    expect(list()).not.toBeNull();
    act(() => void jest.advanceTimersByTime(1));
    expect(list()).toBeNull();
    expect(menu).toBeInTheDocument();
    jest.useRealTimers();
});

test('the keyboard enters the list, stays in it, and leaves it for its item', () => {
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    open();
    press('End');
    expect(row()).toHaveFocus();
    for (const leave of ['ArrowLeft', 'Escape']) {
        press('ArrowRight');
        expect(screen.getByTestId('new-tab-shell-SHELL')).toHaveFocus();
        press('ArrowUp');
        expect(screen.getByTestId('new-tab-shell-create')).toHaveFocus();
        press(leave);
        expect(list()).toBeNull();
        expect(row()).toHaveFocus();
        expect(screen.getByTestId('new-tab-menu')).toBeInTheDocument();
    }
    // Enter clicks the item, with no pointer behind it
    fireEvent.click(row(), { detail: 0 });
    expect(screen.getByTestId('new-tab-shell-SHELL')).toHaveFocus();
    press('ArrowLeft');
    press('ArrowRight');
    act(() => row().focus());
    press('ArrowUp');
    expect(list()).toBeNull();
});
