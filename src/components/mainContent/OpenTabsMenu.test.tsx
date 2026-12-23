import i18n from '@/i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useSelectedTabId, useTabOrder, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { OpenTabsMenu } from './OpenTabsMenu';

const board = (name: string, code = '') => ({ id: name, name, path: '/', type: 'sql', code, savedCode: '' });

const Host = () => {
    const { selectTab } = useTabRuntimeCommands();
    return (
        <>
            <output>{useSelectedTabId()}</output>
            <OpenTabsMenu tabIds={useTabOrder()} onSelect={selectTab} />
        </>
    );
};

const setUp = () => {
    render(
        <TabsTestRoot initialBoards={[board('a.sql'), board('b.sql', 'select 1'), board('c.sql')] as any} initialSelectedTab="b.sql">
            <Host />
        </TabsTestRoot>,
    );
    const button = screen.getByTestId('open-tabs-button');
    act(() => void fireEvent.click(button));
    return { button, menu: screen.getByTestId('open-tabs-menu') };
};

test('the button says how many tabs are open, and the list has them in the bar’s order with the open one marked', () => {
    const { button, menu } = setUp();
    expect(button).toHaveTextContent('3');
    expect(button).toHaveAccessibleName('3 open tabs');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const items = within(menu).getAllByRole('button');
    expect(items.map((item) => item.title)).toEqual(['a.sql', 'b.sql', 'c.sql']);
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, 'true', null]);
    expect(within(items[1]).getByLabelText('Unsaved')).toBeInTheDocument();
    expect(within(items[0]).queryByLabelText('Unsaved')).not.toBeInTheDocument();
});

test('picking a tab opens it and closes the list', () => {
    const { menu } = setUp();
    act(() => void fireEvent.click(within(menu).getByTitle('c.sql')));
    expect(screen.getByRole('status')).toHaveTextContent('c.sql');
    expect(screen.queryByTestId('open-tabs-menu')).not.toBeInTheDocument();
});

test('the keyboard: focus starts at the open tab, the arrows wrap, Escape gives it back to the button', () => {
    const { button, menu } = setUp();
    const [a, b, c] = within(menu).getAllByRole('button');
    expect(b).toHaveFocus();
    fireEvent.keyDown(b, { key: 'ArrowDown' });
    expect(c).toHaveFocus();
    fireEvent.keyDown(c, { key: 'ArrowDown' });
    expect(a).toHaveFocus();
    fireEvent.keyDown(a, { key: 'ArrowUp' });
    expect(c).toHaveFocus();
    fireEvent.keyDown(c, { key: 'Home' });
    expect(a).toHaveFocus();
    act(() => void fireEvent.keyDown(a, { key: 'Escape' }));
    expect(screen.queryByTestId('open-tabs-menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
});

test('changing languages keeps the active file and its edits in the open menu', async () => {
    const { button, menu } = setUp();
    const file = within(menu).getByTitle('b.sql');
    try {
        for (const [language, count, unsaved] of [
            ['ko', '열린 탭 3개 보기', '저장하지 않음'],
            ['ja', '開いているタブ 3 件', '未保存'],
            ['zh', '已打开 3 个标签页', '未保存'],
        ]) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(button).toHaveAccessibleName(count);
            expect(button).toHaveAttribute('title', count);
            expect(within(menu).getByTitle('b.sql')).toBe(file);
            expect(file).toHaveAttribute('aria-current', 'true');
            expect(within(file).getByRole('img')).toHaveAccessibleName(unsaved);
            expect(file).toHaveFocus();
        }
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('one open file uses the singular label and keeps its original case', () => {
    render(<TabsTestRoot initialBoards={[board('Unsaved.SQL')] as any} initialSelectedTab="Unsaved.SQL"><Host /></TabsTestRoot>);
    const button = screen.getByRole('button', { name: '1 open tab' });
    fireEvent.click(button);
    expect(screen.getByTitle('Unsaved.SQL')).toBeInTheDocument();
});

test('a workspace screen and a user file with the same title stay distinct in the open tabs menu', async () => {
    const history = { id: 'history-tab', name: 'Query history', type: 'history', path: '', savedCode: false };
    render(
        <TabsTestRoot initialBoards={[history, board('Query history', 'SELECT 1')] as any} initialSelectedTab="history-tab">
            <Host />
        </TabsTestRoot>,
    );
    fireEvent.click(screen.getByTestId('open-tabs-button'));
    const menu = within(screen.getByTestId('open-tabs-menu'));
    expect(menu.getAllByTitle('Query history')).toHaveLength(2);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(menu.getByTitle('쿼리 이력')).toHaveAttribute('aria-current', 'true');
        const file = menu.getByTitle('Query history');
        expect(file).not.toHaveAttribute('aria-current');
        fireEvent.click(file);
        expect(screen.getByRole('status')).toHaveTextContent('Query history');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
