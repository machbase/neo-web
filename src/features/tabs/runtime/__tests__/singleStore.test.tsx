import { act, render, renderHook, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import App from '@/App';
import { useBeginOpen } from '@/components/side/FileExplorer/useOpenFileTab';
import { applyFileSaveResult, applyFileDeleteResult } from '@/utils/boardSaveResult';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import { SCREEN_KINDS } from '../../core/screens';
import { createBoardTransaction } from '../boardTransaction';
import { fromBoardDraft, toBoardView } from '../boardProjection';
import {
    createTabRecord, createTemplateBaseline, createNoBaseline, createUnconfirmedBaseline, createUnsavedFile,
    EDITABLE_TEXT_EXTENSIONS, resolveTabSaveStatus, TAB_KIND_RULES, type TabId, type TabKind,
} from '../../core';
import { createTabStore, defaultTabStore, useTabStoreApi, useTabOrder as useTypedOrder } from '../../store';
import { TabsTestRoot } from '../testUtils';
import { detailFields, useManagementTabs, useTabById, useTabListItem, useTabOrder, useTabPanelIds,
    useTabOwner, useTabRuntimeCommands, useTabsRuntimeStore, useTabTransaction, type GBoardListType } from '..';

jest.mock('@/plugin/monaco', () => ({ setMonacoConfig: jest.fn() }));
jest.mock('@/plugin/mermaid', () => ({ initMermaid: jest.fn() }));
jest.mock('@/view/Home/Home', () => () => <MockRoutes />);
jest.mock('@/components/rpcProbe/RpcProbe', () => () => null);

const board = (id: string, type = 'new', path = ''): GBoardListType => ({
    id, type, name: 'x.' + type, path, code: '', savedCode: false, panels: [], range_bgn: '', range_end: '',
});
function useWorkspace() {
    const order = useTabOrder();
    const id = order[0];
    return {
        store: useTabStoreApi(), runtime: useTabsRuntimeStore(), commands: useTabRuntimeCommands(),
        run: useTabTransaction(), management: useManagementTabs(), begin: useBeginOpen(), owner: useTabOwner(id),
        order, typedOrder: useTypedOrder(), panels: useTabPanelIds(), active: useTabById(id),
        item: useTabListItem(id, 'tabBar'), row: useTabListItem(id, 'openEditors'),
    };
}

let app: ReturnType<typeof useWorkspace>;
function MockRoutes() {
    app = useWorkspace();
    return <span>workspace</span>;
}

function setup(boards: GBoardListType[] = [board('a')]) {
    const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot initialBoards={boards}>{children}</TabsTestRoot>;
    return renderHook(useWorkspace, { wrapper }).result;
}

it('실제 App의 기본 저장소 하나로 두 방향에서 본문과 선택을 갱신한다', async () => {
    localStorage.setItem('accessToken', 'token');
    localStorage.setItem('refreshToken', `test.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.test`);
    window.history.replaceState({}, '', '/web/ui/');
    render(<App />);
    await screen.findByText('workspace');
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    expect(app.runtime).toBe(defaultTabStore);
    expect(app.store).toBe(app.runtime);
    const { commands } = app.store;
    act(() => {
        const id = commands.openTab({ kind: 'sql', fileLink: createUnsavedFile('draft.sql', 0), document: 'A', savedBaseline: createNoBaseline() });
        commands.closeOtherTabs(id);
    });
    expect(app.order).toBe(app.typedOrder);
    // the home screen stays when the others are closed
    expect(app.active).toMatchObject({ type: 'home' });
    expect(app.store.getActiveTab()).toMatchObject({ payload: { kind: 'sql', document: 'A' } });
    act(() => { app.commands.updateBoards(([home, tab]) => [home, { ...tab, code: 'B' }]); });
    expect(app.store.getActiveTab()).toMatchObject({ meta: { userEditRevision: 1 }, payload: { kind: 'sql', document: 'B' } });
});

it('테스트 루트의 숫자 ID와 세션 번호가 섞여도 드래그는 패널 순서를 바꾸지 않는다', () => {
    const ids = ['s1-t3', '2', 'owner', '1'];
    const result = setup(ids.map(id => board(id)));
    expect(result.current.runtime).toBe(result.current.store);
    expect(result.current.order).toBe(result.current.typedOrder);
    act(() => { result.current.commands.reorderTabById('1', 0); });
    expect(result.current.panels).toEqual(ids);
    expect(result.current.order).toEqual(['1', 's1-t3', '2', 'owner']);
    act(() => { result.current.store.commands.openTab({ kind: 'new' }); });
    expect(result.current.panels).toEqual([...ids, 's1-t4']);
});

it('목록을 모두 지우면 새로운 ID를 가진 탭 하나를 선택한다', () => {
    const result = setup([board('s1-t1')]);
    act(() => { result.current.commands.updateBoards(() => []); });
    expect(result.current.order).toEqual(['s1-t2']);
    const { activeTabId, tabById } = result.current.store.getState();
    expect(activeTabId).toBe('s1-t2');
    expect(tabById[activeTabId]?.payload.kind).toBe('new');
    expect(result.current.active?.id).toBe(activeTabId);
});

it('바깥 목록 변경이 안쪽의 번호 예약, 새 탭, 편집과 선택을 덮지 않고 한 번만 알린다', () => {
    const result = setup([board('s1-t3', 'sql'), board('b', 'sql')]);
    const { runtime, commands, run } = result.current;
    const notify = jest.fn();
    const unsubscribe = runtime.subscribe(notify);
    act(() => {
        commands.updateTabs(([a, b], selectedTabId) => {
            expect(commands.allocateTabId()).toBe('s1-t4');
            run(tx => tx.updateTabs(() => ({ boards: [a, { ...b, code: 'inner' }] })));
            commands.addNewTab();
            return { boards: [{ ...a, code: 'outer' }, b], selectedTabId };
        });
    });
    unsubscribe();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(run(tx => tx.getBoards().map(tab => tab.code))).toEqual(['outer', 'inner', '']);
    expect(run(tx => tx.getSelectedTabId())).toBe('s1-t5');
    expect(commands.allocateTabId()).toBe('s1-t6');
});

it.each(['timer', 'camera'] as const)('파일 x.%s을 열고 닫아도 관리 화면의 요청을 지킨다', async kind => {
    const result = setup();
    const { commands, management, store } = result.current;
    const fields = kind === 'camera'
        ? { name: 'CAMERA: first', code: { alias: 'A', camera_id: 'first', detailLoaded: false }, savedCode: false, mode: 'readonly' }
        : detailFields('TIMER', { id: 0, name: 'create' });
    const load = management.load(kind, async () => fields);
    act(() => { commands.appendAndSelectTab(board('file', kind, '/')); });
    expect(store.getTab('file' as TabId)?.payload).toMatchObject({
        kind: 'unknown', extension: kind, fileSource: { status: 'linked', file: { name: 'x.' + kind } },
    });
    act(() => { commands.selectTab('file'); commands.closeTab('file'); });
    await act(async () => { await load; });
    const page = store.getState().order.find(id => store.getTab(id)?.payload.kind === kind);
    expect(page).toBeDefined();
    if (kind === 'camera') expect(store.getTab(page!)?.payload).toMatchObject({ page: { cameraId: 'first', detailLoaded: false } });
    act(() => { commands.appendAndSelectTab(board('second', kind, '/')); management.open(kind, fields); });
    expect(store.getActiveTab().meta.id).toBe(page);
    expect(store.getTab('second' as TabId)?.payload.kind).toBe('unknown');
});

it('언어 설정을 다시 열면 같은 탭을 선택하고 저장하지 않은 SQL을 그대로 둔다', () => {
    const result = setup([{ ...board('draft', 'sql', '/'), code: 'SELECT 2', savedCode: 'SELECT 1' }]);
    const { commands, management, store } = result.current;
    const original = store.getActiveTab();
    const fields = { name: 'Language', code: '', savedCode: '' };
    act(() => management.open('language', fields));
    const page = store.getActiveTab();
    expect(page.payload.kind).toBe('language');
    act(() => commands.selectTab('draft'));
    act(() => management.open('language', { ...fields, name: '언어' }));
    expect(store.getActiveTab().meta.id).toBe(page.meta.id);
    expect(result.current.order).toHaveLength(2);
    expect(store.getTab(original.meta.id)?.payload).toEqual(original.payload);
    expect(result.current.item?.isSaved).toBe(false);
});

it('제목이 같은 생성 화면과 이름이 create인 0번 타이머 상세 화면을 구분한다', () => {
    const result = setup([{ ...board('a', 'timer'), ...detailFields('TIMER') }]);
    for (const item of [result.current.item, result.current.row]) {
        expect(item).toMatchObject({ titleKind: 'i18nKey', titleKey: 'tabs.timer.create', title: 'TIMER: create' });
        expect(item?.titleParam).toBeUndefined();
    }
    act(() => result.current.management.open('timer', detailFields('TIMER', { name: 'create', id: 0 })));
    for (const item of [result.current.item, result.current.row]) {
        expect(item).toMatchObject({ titleKey: 'tabs.timer.detail', titleParam: 'create', title: 'TIMER: create' });
    }
});

it('선택이 그대로인 저장과 삭제는 열기 요청을 유지하고 사용자 재선택만 취소한다', () => {
    const file = { ...board('file', 'sql', '/'), code: 'A' };
    const result = setup([board('a'), file]);
    const { commands, begin, owner } = result.current;
    const pending = begin(owner)!;
    act(() => { commands.updateTabs((boards, selectedTabId) => ({
        boards: applyFileSaveResult(boards, file, 'sql', 'A'), selectedTabId,
    })); });
    expect([pending.current(), pending.canFocus()]).toEqual([true, true]);
    act(() => { commands.updateTabs((boards, selectedTabId) => ({
        boards: applyFileDeleteResult(boards, () => 'same'), selectedTabId,
    })); });
    expect(result.current.order).toEqual(['a']);
    expect([pending.current(), pending.canFocus()]).toEqual([true, true]);
    act(() => { commands.selectTab('a'); });
    expect([pending.current(), pending.canFocus()]).toEqual([false, false]);
});

it('구독 번호가 같아도 브리지가 바뀌면 새 화면으로 열고 구독 정보를 보존한다', () => {
    const { management, store } = setup().current;
    const open = (name: string) => {
        const code = { bridge: { name }, subr: { id: 0, name: 'topic', bridge: name, task: '/src.tql' } };
        act(() => management.open('subscriber', { name: 'SUBR: topic', mode: 'detail', code, savedCode: code }));
        return code;
    };
    const first = open('a');
    const original = store.getActiveTab();
    const second = open('b');
    const current = store.getActiveTab();
    expect(current.meta.id).toBe(original.meta.id);
    expect(current.meta.remountRevision).toBe(original.meta.remountRevision + 1);
    expect(toBoardView(original).code).toEqual(first);
    expect(toBoardView(current).code).toEqual(second);
});

it('셸 생성 화면을 다시 열어도 입력한 내용과 화면이 유지된다', () => {
    const { management, store, commands } = setup().current;
    act(() => management.open('shell-manage', detailFields('SHELL')));
    const id = store.getActiveTab().meta.id;
    act(() => { commands.updateBoards(boards => boards.map(tab => tab.id === id ? { ...tab, code: { label: 'my shell' } } : tab)); });
    const edited = store.getActiveTab();
    act(() => management.open('shell-manage', detailFields('SHELL')));
    expect(store.getActiveTab()).toBe(edited);
    expect(toBoardView(edited).code).toEqual({ label: 'my shell' });
});

it('TAZ 저장 표시는 문서 번호와 키 순서에 영향받지 않고 화면 편집 여부를 반영한다', () => {
    const range = { start: '1', end: '2' };
    const savedCode = JSON.stringify({ id: 'old', type: 'taz', version: '2.1.0', panels: [], boardTimeRange: range, boardNumericRange: range });
    const result = setup([{ ...board('a', 'taz'), documentId: 'new', boardTimeRange: { end: '2', start: '1' },
        boardNumericRange: range, savedCode }]);
    expect(isBoardContentSaved(result.current.active)).toBe(true);
    expect(result.current.item?.isSaved).toBe(true);
    act(() => { result.current.commands.updateBoards(([a]) => [{ ...a, hasUnsavedTazChanges: true }]); });
    expect(result.current.item?.isSaved).toBe(false);
    expect(result.current.store.getActiveTab().meta.userEditRevision).toBe(0);
});

it('확장자를 알 수 없는 텍스트의 변경 사항은 삭제 후에도 남는다', () => {
    const file = { ...board('a', 'camera', '/'), code: 'edited', savedCode: 'old' };
    const result = setup([file]);
    expect(result.current.item?.isSaved).toBe(false);
    act(() => { result.current.commands.updateBoards(boards => applyFileDeleteResult(boards, () => 'same')); });
    expect(result.current.active).toMatchObject({ id: 'a', code: 'edited' });
});

it('원본 템플릿과 저장 기준을 유지하고 같은 탭은 같은 화면 객체를 돌려준다', () => {
    const template = { canonicalKey: 'starter/hello.sql', origin: 'starter' } as const;
    const savedBaseline = createTemplateBaseline('hello');
    const { store, commands } = setup([{ ...board('a', 'sql'), template, savedBaseline, savedCode: 'hello', code: 'hello' }]).current;
    const original = store.getActiveTab();
    expect(toBoardView(original)).toBe(toBoardView(original));
    act(() => { commands.updateBoards(([a]) => [{ ...a, code: 'world' }]); });
    const updated = store.getActiveTab();
    expect(updated.payload).toMatchObject({ fileLink: { template }, savedBaseline, document: 'world' });
    expect(toBoardView(updated)).not.toBe(toBoardView(original));
    expect(toBoardView(original).code).toBe('hello');
});

it('편집 안에서 연 새 탭과 저장한 내용은 바깥 편집이 끝나도 유지된다', () => {
    const result = setup([board('a', 'sql'), board('b', 'sql')]);
    const { commands, owner, run } = result.current;
    act(() => { owner.update(a => {
        commands.addNewTab();
        commands.updateBoards(boards => boards.map(tab => tab.id === 'b' ? { ...tab, code: 'inner' } : tab));
        return { ...a, code: 'outer' };
    }); });
    expect(run(tx => tx.getBoards().map(tab => tab.code))).toEqual(['outer', 'inner', '']);
    expect(run(tx => tx.getSelectedTabId())).toBe('s1-t1');
});

it('바깥에서 대시보드 제목을 고쳐도 안에서 바꾼 패널과 추가한 필드는 유지된다', () => {
    const dashboard = { title: 'before', panels: [{ id: 'old' }], obsolete: true };
    const { run, store } = setup([{ ...board('a', 'dsh'), dashboard }]).current;
    const panels = [{ id: 'new' }];
    act(() => {
        run(tx => tx.updateTabs(([a]) => {
            run(inner => inner.updateTabs(([b]) => ({
                boards: [{ ...b, dashboard: { ...b.dashboard, panels, variables: ['new'] } }],
            })));
            return { boards: [{ ...a, dashboard: { title: 'after', panels: [...a.dashboard.panels] } }] };
        }));
    });
    const tab = store.getActiveTab();
    expect(toBoardView(tab).dashboard).toEqual({ title: 'after', panels, variables: ['new'] });
    expect(toBoardView(tab).dashboard.panels).toBe(panels);
    expect(tab.meta.userEditRevision).toBe(2);
    expect(dashboard).toEqual({ title: 'before', panels: [{ id: 'old' }], obsolete: true });
});

it('안에서 B와 C의 순서를 바꾸고 바깥에서 A만 닫으면 C, B 순서가 남는다', () => {
    const { run, store } = setup(['A', 'B', 'C'].map(id => board(id, 'sql'))).current;
    const [a, b, c] = store.getState().order;
    const original = store.getState();
    act(() => {
        run(tx => tx.updateTabs(boards => {
            run(inner => inner.reorderTabById(c, b));
            return { boards: boards.filter(tab => tab.id !== a) };
        }));
    });
    expect(store.getState().order).toEqual([c, b]);
    expect(store.getTab(c)).toBe(original.tabById[c]);
    expect(store.getTab(b)).toBe(original.tabById[b]);
    expect(original.order).toEqual([a, b, c]);
});

it('저장 시 같은 워크시트를 복사해도 새 편집으로 세지 않는다', () => {
    const sheet = [{ query: 'select 1' }];
    const { commands, store } = setup([{ ...board('a', 'wrk'), sheet }]).current;
    act(() => { commands.updateBoards(([a]) => [{ ...a, sheet: [{ ...sheet[0] }], savedCode: JSON.stringify(sheet) }]); });
    expect(store.getActiveTab().meta.userEditRevision).toBe(0);
    expect(store.contentSaved(store.getActiveTab())).toBe(true);
});

it('실제 저장소가 42종의 저장 상태와 확인되지 않은 이동을 구분한다', () => {
    const { contentSaved } = setup().current.store;
    const seen = new Set<TabKind>();
    function check(kind: TabKind, fields: Partial<GBoardListType>, isSaved: boolean, isUnconfirmed = false) {
        const tab = fromBoardDraft({ ...board('owner', kind), ...fields });
        expect(tab.payload.kind).toBe(kind);
        seen.add(tab.payload.kind);
        expect(resolveTabSaveStatus(tab, { contentSaved })).toEqual({ isSaved, isUnconfirmed });
    }

    for (const kind of [...EDITABLE_TEXT_EXTENSIONS, 'unknown'] as const) {
        check(kind, { code: 'saved', savedCode: 'saved' }, true);
        check(kind, { code: 'edited', savedCode: 'saved' }, false);
    }
    const uncertain = { path: '/', savedCode: false, savedBaseline: createUnconfirmedBaseline() };
    check('image', { ...uncertain, name: 'X.PNG', type: 'png', code: 'base64' }, true, true);
    check('sql', { ...uncertain, name: 'X.SQL', code: 'select 1' }, false, true);
    check('wrk', { sheet: [null], savedCode: '[null]' }, true);
    check('wrk', { sheet: [null], savedCode: '[]' }, false);
    check('dsh', { dashboard: { panels: [] }, savedCode: '{"panels":[]}' }, true);
    check('dsh', { dashboard: { panels: [], variables: [1] }, savedCode: '{"panels":[]}' }, false);
    check('taz', { panels: [], savedCode: false }, false);

    const detail = { id: 0, name: 'create', label: 'shell' };
    for (const kind of ['timer', 'bridge', 'subscriber', 'token', 'key', 'shell-manage'] as const) {
        const code = kind === 'subscriber' ? { subr: detail, bridge: { name: 'mqtt' } } : detail;
        check(kind, { mode: 'detail', code, savedCode: code }, true);
        check(kind, { mode: 'detail', code, savedCode: false }, false);
    }
    check('backupdb', { code: { mode: 'CREATE', path: '' } }, false);
    check('backupdb', { code: { mode: 'VIEW', path: '/backup' } }, true);
    check('DataViewer', { code: { tableName: 'T' } }, false);
    check('DBTable', { code: { tableInfo: [0, 1, 'sys', 'T'], curUserNm: 'sys' } }, true);
    check('appView', { code: { appName: 'test' } }, true);
    check('appStore', { code: { app: { name: 'test' }, status: 'EXACT' } }, true);
    for (const kind of ['camera', 'event', 'blackboxsvr'] as const) check(kind, { code: { alias: 'a' } }, true);
    check('ssh-key', { savedCode: '' }, true);
    check('language', { savedCode: '' }, true);
    check('term', { shell: { id: 's', label: 'shell', icon: 'term' } }, true);
    check('new', {}, true);
    // the workspace screens keep nothing to save yet
    for (const kind of SCREEN_KINDS) check(kind, {}, true);
    expect(seen.size).toBe(42);
    expect([...seen].sort()).toEqual(Object.keys(TAB_KIND_RULES).sort());
});

test('nested reorder survives when the outer updateTabs appends or prepends a new tab', () => {
    const [a, b, c] = ['s1-t1', 's1-t2', 's1-t3'] as TabId[];
    const store = createTabStore({
        initialState: {
            sessionRevision: 1,
            order: [a, b, c],
            activeTabId: a,
            tabById: {
                [a]: createTabRecord(a, { kind: 'new' }),
                [b]: createTabRecord(b, { kind: 'new' }),
                [c]: createTabRecord(c, { kind: 'new' }),
            },
        },
    });
    const d = { id: store.commands.allocateTabId(), type: 'new', name: 'new', path: '', code: '', panels: [], range_bgn: '', range_end: '', savedCode: false };
    store.run(() => {
        const tx = createBoardTransaction(store);
        tx.updateTabs(boards => {
            store.commands.reorderTabById(c, b);
            return { boards: [...boards, d] };
        });
    });
    expect(store.getState().order).toEqual([a, c, b, d.id]);

    const e = { id: store.commands.allocateTabId(), type: 'new', name: 'new', path: '', code: '', panels: [], range_bgn: '', range_end: '', savedCode: false };
    store.run(() => {
        const tx = createBoardTransaction(store);
        tx.updateTabs(boards => {
            store.commands.reorderTabById(b, c);
            return { boards: [e, ...boards.slice(1)] };
        });
    });
    expect(store.getState().order).toEqual([e.id, b, c, d.id]);
});

test('nested closeTab (with or without reorder) preserves surviving order when outer updateTabs appends a tab', () => {
    const setupThree = () => {
        const [a, b, c] = ['s1-t1', 's1-t2', 's1-t3'] as TabId[];
        const store = createTabStore({
            initialState: {
                sessionRevision: 1,
                order: [a, b, c],
                activeTabId: b,
                tabById: {
                    [a]: createTabRecord(a, { kind: 'new' }),
                    [b]: createTabRecord(b, { kind: 'new' }),
                    [c]: createTabRecord(c, { kind: 'new' }),
                },
            },
        });
        const d = { id: store.commands.allocateTabId(), type: 'new', name: 'new', path: '', code: '', panels: [], range_bgn: '', range_end: '', savedCode: false };
        return { store, a, b, c, d };
    };

    const first = setupThree();
    first.store.run(() => {
        const tx = createBoardTransaction(first.store);
        tx.updateTabs(boards => {
            first.store.commands.closeTab(first.a);
            return { boards: [...boards, first.d] };
        });
    });
    expect(first.store.getState().order).toEqual([first.b, first.c, first.d.id]);

    const second = setupThree();
    second.store.run(() => {
        const tx = createBoardTransaction(second.store);
        tx.updateTabs(boards => {
            second.store.commands.closeTab(second.a);
            second.store.commands.reorderTabById(second.c, second.b);
            return { boards: [...boards, second.d] };
        });
    });
    expect(second.store.getState().order).toEqual([second.c, second.b, second.d.id]);

    const third = setupThree();
    third.store.run(() => {
        const tx = createBoardTransaction(third.store);
        tx.updateTabs(boards => ({ boards: [boards[0], boards[0], boards[1], boards[2]] }));
    });
    expect(third.store.getState().order).toEqual([third.a, third.b, third.c]);

    const fourth = setupThree();
    fourth.store.run(() => {
        const tx = createBoardTransaction(fourth.store);
        tx.updateTabs(boards => {
            fourth.store.commands.closeTab(fourth.a);
            fourth.store.commands.reorderTabById(fourth.c, fourth.b);
            return { boards: [boards[0], boards[1], boards[1], boards[2], fourth.d] };
        });
    });
    expect(fourth.store.getState().order).toEqual([fourth.c, fourth.b, fourth.d.id]);
});

test('nested insert and reorder of a new tab survives an outer content-only edit at every position', () => {
    for (const targetIndex of [0, 1, 2, 3]) {
        const [a, b, c] = ['s1-t1', 's1-t2', 's1-t3'] as TabId[];
        const store = createTabStore({
            initialState: {
                sessionRevision: 1,
                order: [a, b, c],
                activeTabId: a,
                tabById: {
                    [a]: createTabRecord(a, { kind: 'sql', fileLink: createUnsavedFile('a.sql', 0), document: 'before', savedBaseline: createNoBaseline() }),
                    [b]: createTabRecord(b, { kind: 'new' }),
                    [c]: createTabRecord(c, { kind: 'new' }),
                },
            },
        });
        const notify = jest.fn();
        const unsubscribe = store.subscribe(notify);
        let d!: TabId;
        store.run(() => {
            const tx = createBoardTransaction(store);
            tx.updateTabs(boards => {
                d = store.commands.openTab({ kind: 'new' });
                if (targetIndex < 3) store.commands.reorderTabById(d, [a, b, c][targetIndex]);
                return { boards: boards.map(item => item.id === a ? { ...item, code: 'after' } : item) };
            });
        });
        unsubscribe();
        const expected = [a, b, c];
        expected.splice(targetIndex, 0, d);
        expect(store.getState().order).toEqual(expected);
        expect(store.getState().activeTabId).toBe(d);
        expect(toBoardView(store.getTab(a)!).code).toBe('after');
        expect(notify).toHaveBeenCalledTimes(1);
    }
});

test('closed tab ids cannot be reinserted in the same session, while unused preallocated ids still insert out of order', () => {
    const store = createTabStore();
    const closedId = store.commands.allocateTabId();
    const preallocatedId = store.commands.allocateTabId();
    const laterId = store.commands.allocateTabId();
    const sqlPayload = (name: string, document: string) => ({
        kind: 'sql' as const,
        fileLink: createUnsavedFile(name, 0),
        document,
        savedBaseline: createNoBaseline(),
    });
    store.commands.insertTab(createTabRecord(closedId, sqlPayload('a.sql', 'A')));
    store.commands.insertTab(createTabRecord(laterId, sqlPayload('later.sql', 'LATER')));
    store.commands.closeTab(closedId);

    // Reinserting the closed ID in the same session must be rejected.
    store.commands.insertTab(createTabRecord(closedId, sqlPayload('b.sql', 'B')));
    expect(store.getTab(closedId)).toBeUndefined();
    expect(store.getState().order).not.toContain(closedId);

    // An unused preallocated ID that arrived later must still insert cleanly.
    store.commands.insertTab(createTabRecord(preallocatedId, sqlPayload('pre.sql', 'PRE')));
    expect(toBoardView(store.getTab(preallocatedId)!).code).toBe('PRE');
});

test('nested edit that prevents closing a tab preserves its relative order in tx.updateTabs', () => {
    const setup = () => {
        const [a, b, c] = ['s1-t1', 's1-t2', 's1-t3'] as TabId[];
        const store = createTabStore({
            initialState: {
                sessionRevision: 1,
                order: [a, b, c],
                activeTabId: b,
                tabById: {
                    [a]: createTabRecord(a, { kind: 'sql', fileLink: createUnsavedFile('a.sql', 0), document: 'A', savedBaseline: createNoBaseline() }),
                    [b]: createTabRecord(b, { kind: 'sql', fileLink: createUnsavedFile('b.sql', 0), document: 'B', savedBaseline: createNoBaseline() }),
                    [c]: createTabRecord(c, { kind: 'sql', fileLink: createUnsavedFile('c.sql', 0), document: 'C', savedBaseline: createNoBaseline() }),
                },
            },
        });
        return { store, a, b, c };
    };

    const first = setup();
    first.store.run(() => {
        const tx = createBoardTransaction(first.store);
        tx.updateTabs(boards => {
            first.store.commands.updateTabDocument({ sessionRevision: 1, ownerTabId: first.b, remountRevision: 0 }, { kind: 'sql', document: 'B-EDITED' });
            return { boards: boards.filter(item => item.id !== first.b) };
        });
    });
    expect(first.store.getState().order).toEqual([first.a, first.b, first.c]);
    expect(toBoardView(first.store.getTab(first.b)!).code).toBe('B-EDITED');

    const second = setup();
    const dId = second.store.commands.allocateTabId();
    second.store.run(() => {
        const tx = createBoardTransaction(second.store);
        tx.updateTabs(boards => {
            second.store.commands.updateTabDocument({ sessionRevision: 1, ownerTabId: second.b, remountRevision: 0 }, { kind: 'sql', document: 'B-EDITED' });
            const dBoard = { ...boards[0], id: dId, name: 'd.sql', code: 'D' };
            return { boards: [boards[0], dBoard, boards[2]] };
        });
    });
    expect(second.store.getState().order).toEqual([second.a, dId, second.b, second.c]);
});
