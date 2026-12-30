import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useRecoilValue } from 'recoil';
import { gSelectedExtension } from '@/recoil/recoil';
import request, { getUserInitiatedLogout, setUserInitiatedLogout } from '@/api/core';
import { getRequestSession } from '@/api/core/requestSession';
import { postLogin, startAuthenticatedSession } from '@/api/repository/login';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { GBoardListType } from '@/features/tabs/runtime';
import i18n from '@/i18n';
import { CatalogScreen } from '../screens/CatalogScreen';
import { CollectScreen } from '../screens/CollectScreen';
import { ImportScreen } from '../screens/ImportScreen';
import { StagesScreen } from '../screens/StagesScreen';
import { StudioScreen } from '../screens/StudioScreen';
import { SystemScreen } from '../screens/SystemScreen';
import { panelTitle } from './menu';
import WorkspaceNav from './WorkspaceNav';
import type { ServerEntry } from './useNavActions';

jest.mock('@/context/WebSocketContext', () => ({ useWebSocket: () => ({ disconnectWebSocket: jest.fn() }) }));
jest.mock('@/api/repository/login', () => ({ ...jest.requireActual('@/api/repository/login'), logOut: jest.fn(async () => undefined) }));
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
    fireEvent.click(item('Load history'));
    expect(activeBoard()?.type).toBe('loads');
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
    fireEvent.change(sInput, { target: { value: 'load' } });
    expect(screen.getAllByRole('option').map((aOption) => aOption.textContent)).toEqual(['Load history']);
    fireEvent.keyDown(sInput, { key: 'Enter' });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
    expect(activeBoard()?.type).toBe('loads');

    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
});

it('leaves the hidden query history out of the menu and quick find', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'Query history' })).toBeNull();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'query history' } });
    expect(screen.queryByRole('option')).toBeNull();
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

describe('localized workspace navigation', () => {
    const changeLanguage = (code: string) => act(async () => { await i18n.changeLanguage(code); });
    afterEach(async () => { await changeLanguage('en'); });

    it('translates groups, screens, tools and side panels while preserving the saved folds', async () => {
        setup();
        fireEvent.click(item('Data'));
        await changeLanguage('ko');
        expect(JSON.parse(localStorage.getItem('neo.workspaceNav.folded')!)).toEqual(['Data']);
        expect(item('데이터')).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(item('데이터'));
        const labels = within(screen.getByTestId('workspace-nav')).getAllByRole('button').map(button => button.textContent);
        expect(labels).toEqual(expect.arrayContaining([
            '작업 공간', '데이터', '수집', '분석', '시각화', '모니터링', '개발', '관리', '도움말',
            '홈', '내 작업 공간', '데이터 탐색기', '스테이지', '데이터 가져오기', '적재 이력', '분석 스튜디오', '시스템 상태', '수집 상태',
            'SQL 편집기', 'TQL 편집기', '워크시트', '태그 분석기', '대시보드',
        ]));
        const t = i18n.getFixedT('ko');
        expect(panelTitle('LIBRARY', t)).toBe('내 작업 공간');
        expect(panelTitle('CATALOG', t)).toBe('데이터 탐색기');
        expect(panelTitle('STAGES', t)).toBe('스테이지');
        expect(panelTitle('EXPLORER', t)).toBe('파일과 Git');
        fireEvent.click(item('작업 공간'));
        expect(JSON.parse(localStorage.getItem('neo.workspaceNav.folded')!)).toEqual(['Workspace']);
        await changeLanguage('en');
        expect(item('Workspace')).toHaveAttribute('aria-expanded', 'false');
    });

    it('keeps an English search and updates the results while the dialog is open', async () => {
        setup();
        fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
        const input = screen.getByRole('combobox');
        fireEvent.change(input, { target: { value: ' LoAd ' } });
        for (const [code, title] of [['ko', '적재 이력'], ['ja', '読み込み履歴'], ['zh', '加载历史'], ['en', 'Load history']]) {
            await changeLanguage(code);
            expect(input).toHaveValue(' LoAd ');
            expect(screen.getByRole('option')).toHaveTextContent(title);
        }
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(activeBoard()?.type).toBe('loads');
    });

    it.each([
        ['ko', '상태', 'collect'],
        ['ja', 'エディター', 'tql'],
        ['zh', '编辑器', 'tql'],
    ])('leaves the search keys to the %s input method until composition ends', async (code, query, second) => {
        setup();
        await changeLanguage(code);
        fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
        const input = screen.getByRole('combobox');
        fireEvent.compositionStart(input);
        fireEvent.change(input, { target: { value: query } });
        const options = screen.getAllByRole('option');
        expect(options).toHaveLength(2);

        const confirm = fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        expect(activeBoard()?.type).toBe('home');
        expect(confirm).toBe(true);
        expect(fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true })).toBe(true);
        expect(input).toHaveAttribute('aria-activedescendant', options[0].id);
        expect(fireEvent.keyDown(input, { key: 'Escape', isComposing: true })).toBe(true);
        // Some browsers clear isComposing on the key that commits the text.
        expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(true);
        expect(screen.getByRole('combobox')).toHaveValue(query);
        expect(activeBoard()?.type).toBe('home');

        fireEvent.compositionEnd(input);
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(activeBoard()?.type).toBe(second);
        expect(screen.queryByTestId('workspace-nav-find')).toBeNull();
    });

    it('opens a translated search result by its original identity and keeps tool names out of the translation', async () => {
        setup();
        fireEvent.click(item('Load history'));
        const loadsId = sLatest.selectedTabId;
        await changeLanguage('ko');
        for (const [query, type] of [['적재 이력', 'loads'], ['내 작업 공간', 'library'], ['SQL 편집기', 'sql']]) {
            fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
            const field = screen.getByRole('combobox');
            fireEvent.change(field, { target: { value: query } });
            // an open tab is found too, before its menu item
            expect(screen.getAllByRole('option')[0]).toHaveTextContent(query);
            fireEvent.keyDown(field, { key: 'Enter' });
            expect(activeBoard()?.type).toBe(type);
            if (type === 'loads') expect(sLatest.selectedTabId).toBe(loadsId);
            if (type === 'library') expect(panel()).toBe('LIBRARY');
        }
        expect(activeBoard()?.name).toBe('SQL editor');
    });

    it('updates the six screen headings in place', async () => {
        render(<MemoryRouter><TabsTestRoot><CatalogScreen /><StagesScreen /><ImportScreen /><StudioScreen /><SystemScreen /><CollectScreen /></TabsTestRoot></MemoryRouter>);
        await changeLanguage('ko');
        // the studio with no source yet also has a heading in its body
        expect(screen.getAllByRole('heading').map(heading => heading.textContent)).toEqual([
            '데이터 탐색기', '스테이지', '데이터 가져오기', '분석 스튜디오', '비교할 원본을 고르세요', '시스템 상태', '수집 상태',
        ]);
    });
});

it('brings the item of another screen into the list, and leaves the list where the user scrolls it', async () => {
    setup();
    const sList = item('Home').parentElement!;
    const box = (aTop: number, aBottom: number) => () => ({ top: aTop, bottom: aBottom }) as DOMRect;
    sList.getBoundingClientRect = box(100, 500);
    sList.scrollTop = 0;

    // under the list's end: up to 48px over it
    const sSystem = screen.getByTestId('nav-item-system');
    sSystem.getBoundingClientRect = box(490, 522);
    await act(async () => void fireEvent.click(sSystem));
    expect(sList.scrollTop).toBe(70);

    // the same screen again: the user's own scrolling stays
    sList.scrollTop = 10;
    await act(async () => void fireEvent.click(sSystem));
    expect(sList.scrollTop).toBe(10);

    // over its top: down to the top. In sight: not at all
    const sHome = item('Home');
    sHome.getBoundingClientRect = box(92, 124);
    await act(async () => void fireEvent.click(sHome));
    expect(sList.scrollTop).toBe(2);
    sSystem.getBoundingClientRect = box(300, 332);
    await act(async () => void fireEvent.click(sSystem));
    expect(sList.scrollTop).toBe(2);
});

it('keeps the second click of a double click from the item the list scrolled under it', async () => {
    setup();
    await act(async () => void fireEvent.click(screen.getByTestId('nav-item-system'), { detail: 1 }));
    await act(async () => void fireEvent.click(screen.getByTestId('nav-item-collect'), { detail: 2 }));
    expect(screen.getByTestId('nav-item-system')).toHaveAttribute('aria-current', 'page');

    // on the same button it is a click like any other, and so is a click of its own on another
    const sFiles = screen.getByTestId('gnb-item-EXPLORER');
    fireEvent.click(sFiles, { detail: 1 });
    expect(panel()).toBe('EXPLORER');
    fireEvent.click(sFiles, { detail: 2 });
    expect(panel()).toBe('');
    await act(async () => void fireEvent.click(screen.getByTestId('nav-item-collect'), { detail: 1 }));
    expect(screen.getByTestId('nav-item-collect')).toHaveAttribute('aria-current', 'page');
});

describe('logout notification timeout', () => {
    const originalAdapter = request.defaults.adapter;
    const logout = () => {
        fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
        fireEvent.click(screen.getByText(i18n.t('settings.logout.label')));
    };
    const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => {
        request.defaults.adapter = originalAdapter;
        setUserInitiatedLogout(false);
        jest.useRealTimers();
    });

    it.each(['HTTP 404', 'network error'])('resets five seconds after logout even if signing in fails with %s', async (failure) => {
        const view = setup();
        logout();
        expect(getUserInitiatedLogout()).toBe(true);
        view.unmount();
        advance(1000);
        const session = getRequestSession();
        request.defaults.adapter = async config => {
            if (failure === 'network error') throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
            throw new AxiosError('Not Found', AxiosError.ERR_BAD_REQUEST, config, undefined, {
                config, status: 404, statusText: 'Not Found', headers: {}, data: { success: false, reason: 'wrong password' },
            });
        };
        const result = await postLogin({ loginName: 'test', password: 'wrong' });
        expect(result).toMatchObject(failure === 'network error' ? { code: AxiosError.ERR_NETWORK } : { status: 404 });
        expect(getRequestSession()).toBe(session + 1);
        advance(3999);
        expect(getUserInitiatedLogout()).toBe(true);
        advance(1);
        const atFiveSeconds = getUserInitiatedLogout();
        advance(55000);
        expect([atFiveSeconds, getUserInitiatedLogout()]).toEqual([false, false]);
    });

    it('leaves a successful new login active when the timer expires', () => {
        const view = setup();
        logout();
        view.unmount();
        advance(1000);
        startAuthenticatedSession({ accessToken: 'new', refreshToken: 'new-refresh' });
        expect(getUserInitiatedLogout()).toBe(false);
        advance(4000);
        expect(getUserInitiatedLogout()).toBe(false);
        expect(localStorage.getItem('accessToken')).toBe('new');
        expect(localStorage.getItem('refreshToken')).toBe('new-refresh');
    });

    it.each([false, true])('each logout stays silent for its own five seconds (signed in again: %s)', (signIn) => {
        const view = setup();
        logout();
        expect(getUserInitiatedLogout()).toBe(true);
        advance(1000);
        if (signIn) {
            view.unmount();
            startAuthenticatedSession({ accessToken: 'new', refreshToken: 'new-refresh' });
            expect(getUserInitiatedLogout()).toBe(false);
            setup();
        }
        logout();
        advance(4000);
        expect(getUserInitiatedLogout()).toBe(true);
        advance(1000);
        expect(getUserInitiatedLogout()).toBe(false);
    });
});

it('puts the screen in light and back from the account menu', () => {
    setup();
    const choose = (aName: string) => {
        fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
        fireEvent.click(screen.getByText(aName));
    };
    choose('Switch to light theme');
    expect(document.documentElement.dataset.neoScheme).toBe('light');
    choose('Switch to dark theme');
    expect(document.documentElement.dataset.neoScheme).toBeUndefined();
});
