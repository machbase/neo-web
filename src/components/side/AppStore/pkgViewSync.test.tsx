// THE THREE SYNC CONTRACTS between the App Store panel's pill switcher and the
// main area's tabs. They used to be spread over two atoms and six writers that
// had to agree; these are the rules that replaced that.
//
//   main area → sidebar   selecting an `APP: x` tab reveals x (MainContent)
//   sidebar → main area   selecting x's pill activates or CREATES its tab
//   closing either        ends the session on BOTH surfaces
//
// The reveal/select hooks are tested directly rather than through AppStoreSide,
// which would drag in the debounced catalog build and the health probe for a
// question about two state writes.

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import {
    getTabSessionRevision,
    useTabRuntimeCommands,
    useTabBoards,
    useSelectedTabId,
    type GBoardListType,
} from '@/features/tabs/runtime';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import { useTabStoreApi } from '@/features/tabs/store';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { TabsTestRoot, type TabsTestRootProps } from '@/features/tabs/runtime/testUtils';
import { useRecoilValue } from 'recoil';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { useClosePkgSession, useRevealPkgView, useSelectPkgView } from './pkgViews';
import { invalidatePkgHtmlCache, probePkgHtml } from './pkgHtml';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthExpired } from '@/features/tabs/runtime/useAuthExpired';
import MainContent from '@/components/mainContent/MainContent';
import OpenFile from '../FileExplorer/OpenFile';
import { PkgPillBar } from './PkgPillBar';
import * as lifecycle from '@/features/tabs/runtime/tabLifecycle';

let mockSqlError = false;
jest.mock('@/api/repository/database', () => ({
    fetchQuery: async () => ({ svrState: true, svrData: { rows: [[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1]] } }),
}));
jest.mock('@/components/sql', () => () => {
    if (mockSqlError) throw new Error('failed query');
    return <input aria-label="draft" />;
});
jest.mock('@/components/imageBox/ImageBox', () => ({}));
jest.mock('@/components/textExtension/TextExtension', () => ({}));
jest.mock('@/components/securityKey', () => ({}));
jest.mock('@/components/securityKey/apiToken', () => ({}));
jest.mock('@/components/timer', () => ({}));
jest.mock('@/components/ShellManage', () => ({}));
jest.mock('@/components/bridge', () => ({}));
jest.mock('@/components/sshkey', () => ({}));
jest.mock('@/components/bridge/subscriber', () => ({}));
jest.mock('@/components/database/backup', () => ({}));
jest.mock('@/components/unknownExtension', () => ({}));
jest.mock('@/components/tql', () => () => null);
jest.mock('@/components/dashboard', () => () => null);
jest.mock('@/components/newBoard', () => () => null);
jest.mock('@/components/newBoard/legacy', () => () => null);
jest.mock('@/components/shell/Shell', () => () => null);
jest.mock('@/components/worksheet/WorkSheet', () => ({}));
jest.mock('@/components/worksheet/Markdown', () => ({}));
jest.mock('@/components/tagAnalyzer/application/TagAnalyzer', () => () => null);
jest.mock('@/components/side/AppStore/info', () => ({}));
jest.mock('@/components/side/DBExplorer/tablePage', () => ({}));
jest.mock('@/components/side/FileExplorer/SaveModal', () => ({}));
jest.mock('@/components/dataViewer/DataViewerPage', () => () => {
    if (mockSqlError) throw new Error('failed table');
    return <input aria-label="draft" />;
});
jest.mock('@/components/appView/useInstalledReadme', () => ({ useInstalledReadme: () => ({ loading: false }) }));
jest.mock('@/components/appView/useAppFrameHealth', () => ({ useAppFrameHealth: () => ({}) }));
jest.mock('@/components/appView/AppFrameStatus', () => ({ AppFrameStatus: () => null }));
jest.mock('@/components/appView/AppReadmePanel', () => ({}));
jest.mock('@/utils/icons', () => (type: string) => <span data-testid={`icon-${type}`} />);

/** Which of the two files a package "ships" in a given test. */
const originalFetch = global.fetch;
let ships: { main: boolean; side: boolean } = { main: false, side: false };

const wrapper =
    (props: Omit<TabsTestRootProps, 'children'> = {}) =>
    ({ children }: { children: React.ReactNode }) =>
        <TabsTestRoot {...props}>{children}</TabsTestRoot>;

beforeEach(() => {
    invalidatePkgHtmlCache();
    ships = { main: false, side: false };
    global.fetch = jest.fn((url: string) => {
        const wants = String(url).includes('main.html') ? 'main' : 'side';
        const ok = ships[wants as 'main' | 'side'];
        return Promise.resolve({ ok, headers: { get: () => (ok ? 'text/html' : 'text/plain') } });
    }) as any;
});

// ---------------------------------------------------------------------------
// MAIN AREA → SIDEBAR
// ---------------------------------------------------------------------------
describe('useRevealPkgView', () => {
    const setup = () =>
        renderHook(() => ({ reveal: useRevealPkgView(), open: useRecoilValue(gOpenPkgViews), active: useRecoilValue(gActivePkgView) }), {
            wrapper: wrapper(),
        });

    test('a package that ships side.html gets a pill and becomes active', async () => {
        ships = { main: true, side: true };
        const { result } = setup();

        await act(async () => {
            await result.current.reveal('neo-pkg-a');
        });

        expect(result.current.open).toEqual(['neo-pkg-a']);
        expect(result.current.active).toBe('neo-pkg-a');
    });

    test('a package with NO side.html gets no pill — there would be nothing to show', async () => {
        ships = { main: true, side: false };
        const { result } = setup();

        let revealed: boolean | undefined;
        await act(async () => {
            revealed = await result.current.reveal('neo-pkg-a');
        });

        expect(revealed).toBe(false);
        expect(result.current.open).toEqual([]);
        expect(result.current.active).toBeNull();
    });

    test('revealing the same package twice does not duplicate its pill', async () => {
        ships = { main: false, side: true };
        const { result } = setup();

        await act(async () => {
            await result.current.reveal('neo-pkg-a');
            await result.current.reveal('neo-pkg-a');
        });

        expect(result.current.open).toEqual(['neo-pkg-a']);
    });
});

// ---------------------------------------------------------------------------
// SIDEBAR → MAIN AREA
// ---------------------------------------------------------------------------
describe('useSelectPkgView', () => {
    const other = createNewBoardTab('other');
    const setup = (boards: any[] = []) =>
        renderHook(
            () => ({
                select: useSelectPkgView(),
                active: useRecoilValue(gActivePkgView),
                boards: useTabBoards(),
                selectedTab: useSelectedTabId(),
            }),
            {
                wrapper: wrapper({ initialBoards: boards.length ? boards : [other], initialSelectedTab: 'other' }),
            }
        );

    test('selecting a pill makes it the active view', async () => {
        ships = { main: false, side: true };
        const { result } = setup();

        await act(async () => {
            await result.current.select('neo-pkg-a');
        });

        expect(result.current.active).toBe('neo-pkg-a');
    });

    test('a package with main.html and no tab gets one CREATED and selected', async () => {
        ships = { main: true, side: true };
        const { result } = setup([]);

        await act(async () => {
            await result.current.select('neo-pkg-a');
        });

        await waitFor(() => expect(result.current.boards).toHaveLength(2));
        expect(result.current.boards[0]).toBe(other);
        expect(result.current.boards[1]).toMatchObject({ type: 'appView', name: 'APP: neo-pkg-a', code: { appName: 'neo-pkg-a' } });
        expect(result.current.selectedTab).toBe(result.current.boards[1].id);
    });

    test('an existing tab is reused rather than duplicated', async () => {
        ships = { main: true, side: true };
        const existing = { id: 'tab-a', type: 'appView', name: 'APP: neo-pkg-a', code: { appName: 'neo-pkg-a' } };
        const { result } = setup([existing]);

        await act(async () => {
            await result.current.select('neo-pkg-a');
        });

        await waitFor(() => expect(result.current.selectedTab).toBe('tab-a'));
        expect(result.current.boards).toHaveLength(1);
    });

    test('a package with no main.html switches the panel but opens no tab', async () => {
        ships = { main: false, side: true };
        const { result } = setup([]);

        await act(async () => {
            await result.current.select('neo-pkg-a');
        });

        expect(result.current.active).toBe('neo-pkg-a');
        expect(result.current.boards).toEqual([other]);
        expect(result.current.boards[0]).toBe(other);
    });

    test('selecting the catalog goes back to it and touches no tab', async () => {
        ships = { main: true, side: true };
        const { result } = setup([]);

        await act(async () => {
            await result.current.select(null);
        });

        expect(result.current.active).toBeNull();
        expect(result.current.boards).toEqual([other]);
        expect(result.current.boards[0]).toBe(other);
        expect(result.current.selectedTab).toBe('other');
    });
});

// ---------------------------------------------------------------------------
// THE PROBE THEY BOTH SHARE
// ---------------------------------------------------------------------------
describe('probePkgHtml', () => {
    test('asks once and remembers — a pill switch must not re-issue the requests', async () => {
        ships = { main: true, side: true };

        await probePkgHtml('neo-pkg-a');
        await probePkgHtml('neo-pkg-a');
        await probePkgHtml('neo-pkg-a');

        // Two URLs, one round each.
        expect((global.fetch as jest.Mock).mock.calls).toHaveLength(2);
    });

    test('concurrent askers share one round of requests', async () => {
        ships = { main: true, side: true };

        await Promise.all([probePkgHtml('neo-pkg-a'), probePkgHtml('neo-pkg-a'), probePkgHtml('neo-pkg-a')]);

        expect((global.fetch as jest.Mock).mock.calls).toHaveLength(2);
    });

    // A network blip makes `checkHtmlExists` answer `false` for both, which is
    // indistinguishable from "ships nothing". Caching that would pin a healthy
    // package to "no pill, no app" until the next install.
    test('an all-false answer is NOT remembered, so a blip is retried', async () => {
        ships = { main: false, side: false };
        await probePkgHtml('neo-pkg-a');
        const afterFirst = (global.fetch as jest.Mock).mock.calls.length;

        ships = { main: true, side: true };
        const second = await probePkgHtml('neo-pkg-a');

        expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(afterFirst);
        expect(second).toEqual({ main: true, side: true });
    });

    test('an empty name never reaches the network', async () => {
        expect(await probePkgHtml('')).toEqual({ main: false, side: false });
        expect(global.fetch).not.toHaveBeenCalled();
    });

    test('invalidating drops what was remembered', async () => {
        ships = { main: true, side: true };
        await probePkgHtml('neo-pkg-a');
        const before = (global.fetch as jest.Mock).mock.calls.length;

        invalidatePkgHtmlCache();
        await probePkgHtml('neo-pkg-a');

        expect((global.fetch as jest.Mock).mock.calls.length).toBe(before * 2);
    });
});

// ---------------------------------------------------------------------------
// CLOSING EITHER SURFACE
// ---------------------------------------------------------------------------
// ONE PACKAGE IS ONE SESSION ACROSS TWO SURFACES. The earlier design left the two
// independent, which meant tidying up took two closes and doing only one left the
// other half quietly alive.
describe('useClosePkgSession', () => {
    const setup = (boards: any[], open: string[], active: string | null) =>
        renderHook(
            () => ({
                close: useClosePkgSession(),
                open: useRecoilValue(gOpenPkgViews),
                active: useRecoilValue(gActivePkgView),
                boards: useTabBoards(),
            }),
            {
                wrapper: wrapper({
                    initialBoards: boards,
                    initialSelectedTab: boards[0]?.id ?? 'none',
                    initializeState: ({ set }) => {
                        set(gOpenPkgViews, open);
                        set(gActivePkgView, active);
                    },
                }),
            }
        );

    const appTab = (name: string, id = `tab-${name}`) => ({ id, type: 'appView', name: `APP: ${name}`, code: { appName: name } });

    test('closing the pill closes the package’s APP: tab too', () => {
        const { result } = setup([appTab('neo-pkg-a'), { id: 'sql', type: 'new', name: 'new' }], ['neo-pkg-a'], 'neo-pkg-a');

        act(() => result.current.close('neo-pkg-a'));

        expect(result.current.open).toEqual([]);
        expect(result.current.boards.map((b: any) => b.id)).toEqual(['sql']);
    });

    test('and falls back to the catalog when the closed pill was the active one', () => {
        const { result } = setup([appTab('neo-pkg-a')], ['neo-pkg-a'], 'neo-pkg-a');

        act(() => result.current.close('neo-pkg-a'));

        expect(result.current.active).toBeNull();
    });

    test('closing an INACTIVE pill leaves the view where it was', () => {
        const { result } = setup([appTab('neo-pkg-a'), appTab('neo-pkg-b', 'tab-b')], ['neo-pkg-a', 'neo-pkg-b'], 'neo-pkg-a');

        act(() => result.current.close('neo-pkg-b'));

        expect(result.current.open).toEqual(['neo-pkg-a']);
        expect(result.current.active).toBe('neo-pkg-a');
        expect(result.current.boards.map((b: any) => b.id)).toEqual(['tab-neo-pkg-a']);
    });

    // A package with side.html but no main.html never had a tab. Closing its pill
    // must not disturb the tab strip.
    test('a package with no APP: tab closes cleanly, leaving other tabs untouched', () => {
        const { result } = setup([{ id: 'sql', type: 'new', name: 'new' }], ['neo-pkg-a'], 'neo-pkg-a');

        act(() => result.current.close('neo-pkg-a'));

        expect(result.current.open).toEqual([]);
        expect(result.current.boards.map((b: any) => b.id)).toEqual(['sql']);
    });

    test('closing the last tab leaves a fresh empty one rather than nothing', () => {
        const { result } = setup([appTab('neo-pkg-a')], ['neo-pkg-a'], 'neo-pkg-a');

        act(() => result.current.close('neo-pkg-a'));

        // `closeTabState`'s own rule, reached through the session close rather than
        // reimplemented beside it.
        expect(result.current.boards).toHaveLength(1);
        expect(result.current.boards[0].type).toBe('new');
    });
});

type Controls = { store: ReturnType<typeof useTabStoreApi>; overwrite: ReturnType<typeof useExternalOverwrite> };

function Workspace({ onReady }: { onReady: (controls: Controls) => void }) {
    const boards = useTabBoards();
    const selected = useSelectedTabId();
    const { selectTab } = useTabRuntimeCommands();
    onReady({ store: useTabStoreApi(), overwrite: useExternalOverwrite() });
    const close = useClosePkgSession();
    const location = useLocation();
    useAuthExpired();
    return <>
        <MainContent />
        <div data-testid="editors">
            {boards.map((board, index) => <OpenFile key={board.id} pIdx={index} pBoard={board} pSetSelectedTab={selectTab} />)}
        </div>
        <PkgPillBar pOpen={useRecoilValue(gOpenPkgViews)} pActive={useRecoilValue(gActivePkgView)} onSelect={useSelectPkgView()} onClose={close} />
        <output data-testid="state">{[location.pathname, selected, ...boards.map(board => board.id)].join('|')}</output>
    </>;
}

function renderWorkspace(revision?: string) {
    let controls!: Controls;
    ships = { main: true, side: true };
    const board = (id: string, type: string, code: unknown): GBoardListType => ({
        id, type, code, savedCode: code, name: id, path: '', panels: [], range_bgn: '', range_end: '',
    });
    const query = revision === 'selectedTableRevision' ? board('query', 'DataViewer', { tableName: 'A' })
        : board('query', 'sql', 'original');
    if (revision === 'externalSyncRevision') Object.assign(query, { path: '/', name: 'query.sql' });
    render(
        <TabsTestRoot
            initialBoards={[board('app', 'appView', { appName: 'pkg' }), query]}
            initialSelectedTab="app"
            initializeState={({ set }) => {
                set(gOpenPkgViews, ['pkg', 'other']);
                set(gActivePkgView, 'pkg');
            }}
        >
            <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Workspace onReady={update => { controls = update; }} />
            </MemoryRouter>
        </TabsTestRoot>
    );
    return controls;
}

afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    mockSqlError = false;
});

describe('앱 탭과 옆 패널', () => {
    // Unmount file-queue subscribers before the global test server reset.
    afterEach(cleanup);

    test.each(['tab', 'editors', 'pill'])('%s에서 닫으면 앱 탭과 해당 앱 표시만 한 번에 사라진다', async source => {
        const close = jest.spyOn(lifecycle, 'closePkgView');
        renderWorkspace();
        const draft = screen.getByLabelText('draft');
        fireEvent.change(draft, { target: { value: 'unsaved SQL' } });
        if (source === 'pill') {
            fireEvent.click(screen.getByRole('button', { name: 'Close pkg' }));
        } else if (source === 'tab') {
            const tab = screen.getByTestId('main-tab-app');
            fireEvent.mouseEnter(tab);
            fireEvent.click(within(tab).getByTestId('close'));
        } else {
            const editors = within(screen.getByTestId('editors'));
            fireEvent.mouseOver(editors.getByText('APP: pkg'));
            fireEvent.click(editors.getByTestId('icon-close'));
        }
        // Resolve the side.html probe started before the close.
        await act(async () => { await probePkgHtml('pkg'); });
        expect(screen.queryByTestId('main-tab-app')).toBeNull();
        expect(screen.queryByTestId('main-panel-app')).toBeNull();
        expect(screen.queryByTitle('pkg')).toBeNull();
        expect(screen.getByTitle('Catalog')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTitle('other')).toBeInTheDocument();
        expect(screen.getByTestId('state')).toHaveTextContent('/|query|query');
        expect(screen.getByLabelText('draft')).toBe(draft);
        expect(draft).toHaveValue('unsaved SQL');
        expect(close).toHaveBeenCalledTimes(1);
        expect(close.mock.calls[0][0]).toBe('pkg');
    });

    test('드래그 뒤 표시 순서와 숫자 단축키만 바뀌고 실제 앱 iframe과 입력 내용은 남는다', async () => {
        renderWorkspace();
        await act(async () => { await probePkgHtml('pkg'); });
        const frame = screen.getByTestId('app-frame-pkg') as HTMLIFrameElement;
        const doc = frame.contentDocument!;
        doc.open();
        doc.write('<input value="original">');
        doc.close();
        const input = doc.querySelector('input')!;
        input.value = 'unsaved';
        const panels = screen.getAllByTestId(/^main-panel-/);
        const drag = screen.getByTestId('main-tab-app').querySelector('[draggable]')!;
        fireEvent.dragStart(drag);
        fireEvent.dragOver(screen.getByTestId('main-tab-query'));
        fireEvent.dragEnd(drag);
        expect(screen.getAllByTestId(/^main-tab-/).map(tab => tab.dataset.testid)).toEqual(['main-tab-query', 'main-tab-app']);
        expect(screen.getByTestId('editors').textContent).toBe('queryAPP: pkg');
        fireEvent.keyDown(document, { key: '1', keyCode: 49, ctrlKey: true, altKey: true });
        expect(screen.getByTestId('state')).toHaveTextContent('/|query|query|app');
        screen.getAllByTestId(/^main-panel-/).forEach((panel, i) => expect(panel).toBe(panels[i]));
        expect(screen.getByTestId('app-frame-pkg')).toBe(frame);
        expect(frame.contentDocument?.querySelector('input')).toBe(input);
        expect(input.value).toBe('unsaved');
    });

    test('주 화면 인증 만료는 한 번만 세션을 바꾸고 로그인으로 이동한다', async () => {
        const before = getTabSessionRevision();
        renderWorkspace();
        act(() => {
            window.dispatchEvent(new Event('logoutEvent'));
            window.dispatchEvent(new Event('logoutEvent'));
        });
        await act(async () => { await probePkgHtml('pkg'); });
        const id = `s${before + 1}-t1`;
        expect(screen.getByTestId('state')).toHaveTextContent(`/login|${id}|${id}`);
        expect(screen.queryByTitle('pkg')).toBeNull();
        expect(getTabSessionRevision()).toBe(before + 1);
    });

    test('앱 버튼을 누르고 카탈로그로 돌아오면 뒤늦게 열린 탭이 카탈로그를 가리지 않는다', async () => {
        renderWorkspace();
        await act(async () => { await probePkgHtml('pkg'); });
        fireEvent.click(screen.getByTitle('other'));
        expect(screen.getByTitle('other')).toHaveAttribute('aria-selected', 'true');
        fireEvent.click(screen.getByTitle('Catalog'));
        await act(async () => { await probePkgHtml('other'); });
        expect(screen.getByTitle('Catalog')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTitle('other')).toHaveAttribute('aria-selected', 'false');
        const other = screen.getAllByTestId(/^main-tab-/).find(tab => tab.textContent?.includes('APP: other'))!;
        fireEvent.click(other);
        await act(async () => { await probePkgHtml('other'); });
        expect(screen.getByTestId('app-frame-other')).toBeInTheDocument();
        expect(screen.getByTitle('other')).toHaveAttribute('aria-selected', 'true');
    });

    test('카탈로그를 골라도 주 화면 선택은 유효하고 이전 앱의 늦은 응답은 옆 패널을 바꾸지 않는다', async () => {
        ships = { main: true, side: true };
        const { result } = renderHook(() => ({
            select: useSelectPkgView(), reveal: useRevealPkgView(), commands: useTabRuntimeCommands(),
            active: useRecoilValue(gActivePkgView),
        }), { wrapper: wrapper() });
        const latest = result.current.commands.getLatestRequestController();
        const main = latest.issue(['focus', 'main']);
        await act(async () => {
            const reveal = result.current.reveal('pkg');
            await result.current.select(null);
            await reveal;
        });
        expect(latest.isCurrent(main)).toBe(true);
        expect(result.current.active).toBeNull();
    });

    test.each(['remountRevision', 'selectedTableRevision', 'externalSyncRevision'] as const)(
        '탭 오류 화면은 %s 변경만으로 복구된다',
        async revision => {
            jest.spyOn(console, 'error').mockImplementation(() => {});
            mockSqlError = true;
            const { store, overwrite } = renderWorkspace(revision);
            await act(async () => { await probePkgHtml('pkg'); });
            const panel = screen.getByTestId('main-panel-query');
            expect(within(panel).getByText('This tab failed to render.')).toBeInTheDocument();
            mockSqlError = false;
            act(() => {
                const id = store.getState().order[1];
                if (revision === 'remountRevision') store.commands.bumpRemountRevision(id);
                else if (revision === 'selectedTableRevision') store.commands.bumpSelectedTableRevision(id, { tableName: 'B' });
                else overwrite('/', 'query.sql', true)('original');
            });
            expect(within(panel).getByLabelText('draft')).toBeInTheDocument();
        }
    );

    test('오류 화면에서도 실패한 탭만 닫을 수 있다', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        mockSqlError = true;
        renderWorkspace();
        fireEvent.click(within(screen.getByTestId('main-panel-query')).getByText('Close tab'));
        await act(async () => { await probePkgHtml('pkg'); });
        expect(screen.getByTestId('state')).toHaveTextContent('/|app|app');
        expect(screen.getByTestId('app-frame-pkg')).toBeInTheDocument();
        expect(screen.getByTitle('pkg')).toHaveAttribute('aria-selected', 'true');
    });

    test('앱을 여는 동안 두 번 닫아도 한 번만 처리하고 늦은 응답은 앱을 다시 열지 않는다', async () => {
        const close = jest.spyOn(lifecycle, 'closePkgView');
        ships = { main: true, side: true };
        const { result } = renderHook(() => ({
            select: useSelectPkgView(), close: useClosePkgSession(),
            boards: useTabBoards(), open: useRecoilValue(gOpenPkgViews),
        }), { wrapper: wrapper({ initializeState: ({ set }) => set(gOpenPkgViews, ['pkg']) }) });
        const original = result.current.boards;
        await act(async () => {
            const pending = result.current.select('pkg');
            result.current.close('pkg');
            result.current.close('pkg');
            await pending;
        });
        expect(close).toHaveBeenCalledTimes(1);
        expect(result.current.open).toEqual([]);
        expect(result.current.boards).toBe(original);
    });

    test('앱 확인을 기다리는 동안 사용자가 선택한 주 화면과 초안을 보존한다', async () => {
        ships = { main: true, side: true };
        const { result } = renderHook(() => ({
            select: useSelectPkgView(), commands: useTabRuntimeCommands(),
            boards: useTabBoards(), selected: useSelectedTabId(), active: useRecoilValue(gActivePkgView),
        }), { wrapper: wrapper() });
        const draft = { ...result.current.boards[0], id: 'draft', type: 'sql', code: 'unsaved' };
        await act(async () => {
            const pending = result.current.select('pkg');
            result.current.commands.appendAndSelectTab(draft);
            await pending;
        });
        expect(result.current.selected).toBe('draft');
        expect(result.current.boards[1]).toBe(draft);
        expect(result.current.boards[2].code).toEqual({ appName: 'pkg' });
        expect(result.current.active).toBe('pkg');
    });
});
