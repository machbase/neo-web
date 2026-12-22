import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useRecoilValue } from 'recoil';
import { gSelectedExtension } from '@/recoil/recoil';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { GBoardListType } from '@/features/tabs/runtime';
import WorkspaceNav from './WorkspaceNav';
import type { ServerEntry } from './useNavActions';

jest.mock('@/context/WebSocketContext', () => ({ useWebSocket: () => ({ disconnectWebSocket: jest.fn() }) }));
jest.mock('@/api/repository/login', () => ({ logOut: jest.fn(async () => undefined) }));
jest.mock('../modal/LicenseModal', () => ({ LicenseModal: () => null }));
jest.mock('../modal/StatzTableModal', () => ({ StatzTableModal: () => null }));
jest.mock('../password', () => ({ PasswordModal: () => null }));

let sLatest: { boards: GBoardListType[]; selectedTabId: string } = { boards: [], selectedTabId: '' };

/** Home's side bar, as far as the menu sees it: open or not, and the panel picked. */
const Harness = ({ tabList }: { tabList?: ServerEntry[] }) => {
    const [sIsSidebar, setIsSidebar] = useState(false);
    const sPanel = useRecoilValue(gSelectedExtension);
    return (
        <>
            <WorkspaceNav
                pLoginChecked
                pMini={false}
                pSetMini={() => {}}
                pOpenSideBar={() => setIsSidebar(true)}
                pCloseSideBar={() => setIsSidebar(false)}
                pIsSidebar={sIsSidebar}
                pSetEula={() => {}}
                pTabList={tabList}
            />
            <output data-testid="panel">{sIsSidebar ? sPanel : ''}</output>
            <TabsStateObserver onChange={(aState) => (sLatest = aState)} />
        </>
    );
};

const setup = (tabList?: ServerEntry[]) =>
    render(
        <MemoryRouter>
            <TabsTestRoot>
                <Harness tabList={tabList} />
            </TabsTestRoot>
        </MemoryRouter>,
    );

const panel = () => screen.getByTestId('panel').textContent;
const activeBoard = () => sLatest.boards.find((aBoard) => aBoard.id === sLatest.selectedTabId);
const item = (aName: string) => within(screen.getByTestId('workspace-nav')).getByRole('button', { name: aName });

beforeEach(() => localStorage.clear());

it('opens and closes a side panel from its item, which is never the current item', () => {
    setup();
    const sFiles = screen.getByTestId('gnb-item-EXPLORER');
    expect(sFiles).toHaveAttribute('aria-label', 'Files & Git');
    expect(sFiles).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(sFiles);
    expect(panel()).toBe('EXPLORER');
    expect(sFiles).toHaveAttribute('aria-expanded', 'true');
    expect(sFiles).not.toHaveAttribute('aria-current');
    fireEvent.click(sFiles);
    expect(panel()).toBe('');
});

it('opens a screen as one tab, its list with it, and closes only the new list when another tab is current', () => {
    setup();
    fireEvent.click(item('My workspace'));
    expect(activeBoard()?.type).toBe('library');
    expect(panel()).toBe('LIBRARY');
    expect(item('My workspace')).toHaveAttribute('aria-current', 'page');
    // the current screen again: only its list closes
    fireEvent.click(item('My workspace'));
    expect(activeBoard()?.type).toBe('library');
    expect(panel()).toBe('');
    fireEvent.click(item('My workspace'));
    expect(panel()).toBe('LIBRARY');
    fireEvent.click(item('Query history'));
    expect(activeBoard()?.type).toBe('history');
    expect(panel()).toBe('');
    // an existing panel stays open whichever item is picked
    fireEvent.click(screen.getByTestId('gnb-item-EXPLORER'));
    fireEvent.click(item('Home'));
    expect(panel()).toBe('EXPLORER');
    // a screen is one tab: picking it again selects the one there is
    const sCount = sLatest.boards.length;
    fireEvent.click(item('My workspace'));
    expect(sLatest.boards.length).toBe(sCount);
    expect(item('My workspace')).toHaveAttribute('aria-current', 'page');
    expect(item('Home')).not.toHaveAttribute('aria-current');
});

it("opens a tool's last tab, or a new editor of it", () => {
    setup([{ type: 'sql', label: 'SQL' }]);
    fireEvent.click(item('SQL editor'));
    const sSql = activeBoard();
    expect(sSql?.type).toBe('sql');
    expect(sSql?.name).toBe('SQL');
    fireEvent.click(item('Home'));
    fireEvent.click(item('SQL editor'));
    expect(sLatest.selectedTabId).toBe(sSql?.id);
    expect(sLatest.boards.filter((aBoard) => aBoard.type === 'sql')).toHaveLength(1);
});

it('shows JSH only when the server has it, and opens its terminal', () => {
    const { unmount } = setup();
    expect(screen.queryByRole('button', { name: 'JSH' })).toBeNull();
    unmount();
    setup([{ type: 'term', label: 'JSH', id: 'JSH', icon: 'jsh' }]);
    fireEvent.click(item('JSH'));
    expect(activeBoard()?.type).toBe('term');
    expect((activeBoard()?.shell as { id?: string } | undefined)?.id).toBe('JSH');
    expect(item('JSH')).toHaveAttribute('aria-current', 'page');
});

it('finds a menu with Ctrl K, but leaves the key to an editor, a terminal and a handler that took it', () => {
    setup();
    const sEditor = document.createElement('div');
    sEditor.className = 'monaco-editor';
    const sField = document.createElement('textarea');
    sEditor.appendChild(sField);
    document.body.appendChild(sEditor);
    fireEvent.keyDown(sField, { key: 'k', ctrlKey: true });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
    const sTaken = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    sTaken.preventDefault();
    act(() => {
        window.dispatchEvent(sTaken);
    });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
    sEditor.remove();

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    const sInput = screen.getByRole('combobox');
    fireEvent.change(sInput, { target: { value: 'query' } });
    expect(screen.getAllByRole('option').map((aOption) => aOption.textContent)).toEqual(['Query history']);
    fireEvent.keyDown(sInput, { key: 'Enter' });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
    expect(activeBoard()?.type).toBe('history');

    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
});

it('moves through the menu with the arrow keys, Home and End, and folds a group', () => {
    setup();
    const sHome = item('Home');
    sHome.focus();
    fireEvent.keyDown(sHome, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('My workspace'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(item('Reference'));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Workspace' }));

    const sGroup = screen.getByRole('button', { name: 'Data' });
    expect(sGroup).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(sGroup);
    expect(sGroup).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Stages' })).toBeNull();
});
