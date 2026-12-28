import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { preProcessFile } from 'typescript';
import {
    captureOverwriteSnapshot,
    createConfirmedBaseline,
    createLinkedFile,
    createManagementDetail,
    createTabRecord,
    createTemplateBaseline,
    createUnconfirmedBaseline,
    createUnsavedFile,
    SessionExitReason,
} from '@/features/tabs/core';
import type { OwnerSnapshot, TabId, TabPayload, TazDocument } from '@/features/tabs/core';
import { createEmptyTazDocument, decodeTaz, encodeTaz } from '@/features/tabs/codecs/tazCodec';
import {
    appTabOptions,
    createTabStore,
    defaultTabStore,
    TabStoreProvider,
    useActiveTabId,
    useActiveTabKind,
    useTabById,
    useTabCommands,
    useTabListItem,
    useTabOrder,
    useTabPanelIds,
    useTabSelector,
    useTabStoreApi,
} from '..';
import type { TabStoreApi } from '..';

const file = { path: '/db/', name: 'a.sql' };
const sql = {
    kind: 'sql',
    fileLink: createLinkedFile(file, 0),
    document: 'SELECT',
    savedBaseline: createConfirmedBaseline('SELECT', 'token', file, 0),
} as const;

function taz(name: string): TabPayload {
    const doc = createEmptyTazDocument(() => name);
    return {
        kind: 'taz',
        fileLink: createUnsavedFile(name, 0),
        document: doc,
        savedBaseline: createTemplateBaseline(encodeTaz(doc)),
    };
}

function wrapper(store: TabStoreApi) {
    return function Provider({ children }: { children: ReactNode }) {
        return <TabStoreProvider store={store}>{children}</TabStoreProvider>;
    };
}

function owner(store: TabStoreApi, id: TabId): OwnerSnapshot {
    return {
        sessionRevision: store.getState().sessionRevision,
        ownerTabId: id,
        remountRevision: store.getTab(id)!.meta.remountRevision,
    };
}

/** A session whose first tab is an ordinary one, for what holds of any tab but the pinned home. */
const plainStore = () => createTabStore({
    initialState: { sessionRevision: 1, order: ['s1-t1' as TabId], activeTabId: 's1-t1' as TabId, tabById: { ['s1-t1' as TabId]: createTabRecord('s1-t1' as TabId, { kind: 'new' }) } },
});

it('목록의 원시값 8개가 같으면 같은 결과를 유지하며 반복 렌더 오류가 없다', () => {
    const store = createTabStore();
    const { commands } = store;
    const id = commands.openTab({ kind: 'timer', page: createManagementDetail({ name: 'create', id: 0 }) });
    const other = commands.openTab(sql, false);
    const errors = jest.spyOn(console, 'error');
    try {
        const { result, rerender } = renderHook(() => useTabListItem(id, 'tabBar'), { wrapper: wrapper(store) });
        const initial = result.current;
        expect(initial).toStrictEqual({
            titleKind: 'i18nKey', titleKey: 'tabs.timer.detail', titleText: undefined, titleParam: 'create',
            iconKey: 'timer', isSaved: true, isUnconfirmed: false, isActive: true,
        });
        act(() => commands.updateTabDocument(owner(store, other), { kind: 'sql', document: 'draft' }));
        act(() => commands.bumpRemountRevision(id));
        rerender();
        expect(result.current).toBe(initial);
        act(() => commands.selectTab(other));
        expect(result.current).toEqual({ ...initial, isActive: false });
        act(() => commands.closeTab(id));
        expect(result.current).toBeUndefined();
        expect(errors.mock.calls.flat().join(' ')).not.toMatch(/Maximum update depth exceeded|getSnapshot should be cached/i);
    } finally {
        errors.mockRestore();
    }
});

it.each(['혼합', 'TAZ'])('30개 탭에서 20번 입력해도 비활성 %s 탭 29개의 목록과 편집기는 추가 렌더 0회', group => {
    const store = plainStore();
    const { commands } = store;
    const active = commands.openTab(sql);
    commands.closeOtherTabs(active);
    for (let i = 0; i < 29; i++) {
        const payload = group === '혼합' && i % 2 ? { ...sql, fileLink: createUnsavedFile(i + '.sql', 0) } : taz(i + '.taz');
        commands.openTab(payload, false);
    }
    const before = store.getState();
    const ids = before.order;
    expect(ids).toHaveLength(30);
    const listRenders = Array(30).fill(0);
    const editorRenders = Array(30).fill(0);
    function Item({ index }: { index: number }) {
        const item = useTabListItem(ids[index], 'tabBar')!;
        listRenders[index]++;
        return <span>{item.titleText}{item.isSaved ? '' : '*'}</span>;
    }
    function Editor({ index }: { index: number }) {
        const tab = useTabById(ids[index])!;
        const visible = useTabSelector(state => state.activeTabId === ids[index]);
        editorRenders[index]++;
        return <div hidden={!visible}>{tab.payload.kind === 'sql' ? tab.payload.document : tab.payload.kind}</div>;
    }
    const screen = render(
        <TabStoreProvider store={store}>
            {ids.map((id, index) => <Item key={id} index={index} />)}
            {ids.map((id, index) => <Editor key={id} index={index} />)}
        </TabStoreProvider>
    );
    expect(listRenders).toEqual(Array(30).fill(1));
    expect(editorRenders).toEqual(Array(30).fill(1));
    const editor = owner(store, active);
    // 매 입력을 따로 반영해 React가 20번의 변경을 한 번으로 묶지 않게 한다.
    for (let n = 1; n <= 20; n++) {
        act(() => commands.updateTabDocument(editor, { kind: 'sql', document: 'SELECT ' + n }));
    }
    expect(screen.getByText('SELECT 20')).toBeVisible();
    expect(editorRenders).toEqual([21, ...Array(29).fill(1)]);
    expect(listRenders).toEqual([2, ...Array(29).fill(1)]);
    for (const id of ids.slice(1)) expect(store.getTab(id)).toBe(before.tabById[id]);
    expect(before.tabById[active]?.payload).toEqual(sql);
});

it('두 목록 모두 저장 여부와 확인 여부의 네 조합을 구분한다', () => {
    const store = createTabStore();
    const { openTab } = store.commands;
    const uncertain = createUnconfirmedBaseline();
    const png = openTab({
        kind: 'image', extension: 'png', base64: 'abc', savedBaseline: uncertain,
        fileSource: createLinkedFile({ ...file, name: 'a.png' }, 0),
    });
    const examples = [
        [openTab(sql), true, false],
        [openTab({ ...sql, document: 'draft' }), false, false],
        [png, true, true],
        [openTab({ ...sql, savedBaseline: uncertain }), false, true],
    ] as const;
    for (const [id, isSaved, isUnconfirmed] of examples) {
        const { result } = renderHook(() => ({
            bar: useTabListItem(id, 'tabBar'),
            list: useTabListItem(id, 'openEditors'),
        }), { wrapper: wrapper(store) });
        expect(result.current.bar).toMatchObject({ isSaved, isUnconfirmed });
        if (id === png) expect(result.current.bar?.iconKey).toBe('png');
        expect(result.current.list).toEqual(result.current.bar);
    }
});

it('터미널은 두 목록에서 제목이 같고 아이콘만 다르다', () => {
    const store = createTabStore();
    const id = store.commands.openTab({ kind: 'term', shell: { id: '1', label: 'New', icon: 'bash' } });
    const { result } = renderHook(() => ({
        bar: useTabListItem(id, 'tabBar'),
        list: useTabListItem(id, 'openEditors'),
    }), { wrapper: wrapper(store) });
    expect(result.current.bar).toMatchObject({ titleKind: 'plainText', titleText: 'New', iconKey: 'bash' });
    expect(result.current.list).toEqual({ ...result.current.bar, iconKey: 'term' });
});

it('탭 순서를 바꿔도 패널 DOM 순서와 노드를 유지하고 닫은 패널만 뺀다', () => {
    const store = plainStore();
    const { commands } = store;
    const first = store.getState().activeTabId;
    const second = commands.openTab({ kind: 'appView', page: { appName: 'demo' } });
    const third = commands.openTab(sql);
    let renders = 0;
    function Panels() {
        const ids = useTabPanelIds();
        renders++;
        return <>{ids.map(id => <section key={id} id={id} />)}</>;
    }
    const { container } = render(<Panels />, { wrapper: wrapper(store) });
    const nodes = Array.from(container.children);
    const { result } = renderHook(() => ({
        order: useTabOrder(), active: useActiveTabId(), kind: useActiveTabKind(),
    }), { wrapper: wrapper(store) });
    expect(nodes.map(node => node.id)).toEqual([first, second, third]);
    act(() => commands.reorderTabById(third, first));
    expect(result.current).toEqual({ order: [third, first, second], active: third, kind: 'sql' });
    act(() => commands.updateTabDocument(owner(store, third), { kind: 'sql', document: 'edited' }));
    expect(renders).toBe(1);
    nodes.forEach((node, i) => expect(container.children[i]).toBe(node));
    act(() => commands.closeTab(first));
    expect(container.children).toHaveLength(2);
    expect(container.children[0]).toBe(nodes[1]);
    expect(container.children[1]).toBe(nodes[2]);
    act(() => commands.selectTab(second));
    expect(result.current).toEqual({ order: [third, second], active: second, kind: 'appView' });
});

it('기본 저장소와 두 공급자의 명령, 요청, 세션이 서로 섞이지 않는다', () => {
    const onSessionReset = jest.fn();
    const left = createTabStore({ onSessionReset });
    const right = createTabStore();
    expect(renderHook(useTabStoreApi).result.current).toBe(defaultTabStore);
    const a = renderHook(useTabCommands, { wrapper: wrapper(left) });
    const b = renderHook(useTabCommands, { wrapper: wrapper(right) });
    expect(a.result.current).toBe(left.commands);
    expect(b.result.current).toBe(right.commands);
    expect(a.result.current).not.toBe(b.result.current);
    const oldId = a.result.current.openTab(sql);
    const oldOwner = owner(left, oldId);
    expect(b.result.current.openTab(sql)).toBe(oldId);
    const otherBefore = right.getState();
    const key = ['singletonTab', 'DataViewer'] as const;
    const old = left.latestRequests.issue(key);
    const foreign = right.latestRequests.issue(key);
    const focus = left.latestRequests.issue(['focus', 'sidePanel']);
    expect(left.latestRequests.isCurrent(foreign)).toBe(false);
    const observations: unknown[] = [];
    const unsubscribe = left.subscribe(state => observations.push([
        state.sessionRevision, state.order, state.activeTabId, left.latestRequests.isCurrent(old),
    ]));
    expect(Object.keys(a.result.current)).not.toContain('resetSession');
    left.exitSession(SessionExitReason.Logout, 2);
    unsubscribe();
    expect(observations).toEqual([[2, ['s2-t1'], 's2-t1', false]]);
    left.exitSession(SessionExitReason.Logout, 2);
    expect(left.getState().sessionRevision).toBe(3);
    expect(onSessionReset).toHaveBeenCalledTimes(2);
    expect(left.latestRequests.isCurrent(focus)).toBe(false);
    expect(right.latestRequests.isCurrent(foreign)).toBe(true);
    expect(right.getState()).toBe(otherBefore);
    expect(defaultTabStore.getState().order).toHaveLength(1);
    expect(left.getTab(oldId)).toBeUndefined();
    expect(left.commands.openTab(sql)).toBe('s3-t2');
    const after = left.getState();
    left.commands.updateTabDocument(oldOwner, { kind: 'sql', document: '이전 세션의 입력' });
    expect(left.getState()).toBe(after);
});

it('앱 자동 닫기(userAction=false)는 진행 중이던 파일 포커스 티켓을 보존하고 직접 닫기는 무효화한다', () => {
    const store = createTabStore();
    const { commands, latestRequests } = store;
    const appA = commands.openTab({ kind: 'appView', page: { appName: 'A' } });
    const appB = commands.openTab({ kind: 'appView', page: { appName: 'B' } });
    const other = commands.openTab(sql);
    expect(store.getState().activeTabId).toBe(other);

    const pendingOpenFocus = latestRequests.issue(['focus', 'main']);
    commands.closePkgSession('A', false);
    expect(store.getTab(appA)).toBeUndefined();
    expect(latestRequests.isCurrent(pendingOpenFocus)).toBe(true);

    commands.closePkgSession('B');
    expect(store.getTab(appB)).toBeUndefined();
    expect(latestRequests.isCurrent(pendingOpenFocus)).toBe(false);
});

it('insertTab과 replaceTabPayload도 싱글턴 탭과 동일 appView 중복을 거부한다', () => {
    const store = createTabStore();
    const { commands } = store;
    const timer0 = commands.openTab({ kind: 'timer', page: createManagementDetail({ id: 0, name: 'zero' }) });
    const appA = commands.openTab({ kind: 'appView', page: { appName: 'A' } });
    const appB = commands.openTab({ kind: 'appView', page: { appName: 'B' } });
    const before = store.getState();

    const dupTimerId = commands.allocateTabId();
    commands.insertTab(createTabRecord(dupTimerId, { kind: 'timer', page: createManagementDetail({ id: 1, name: 'one' }) }));
    const dupAppId = commands.allocateTabId();
    commands.insertTab(createTabRecord(dupAppId, { kind: 'appView', page: { appName: 'A' } }));
    commands.replaceTabPayload(owner(store, appB), { kind: 'appView', page: { appName: 'A' } });
    commands.replaceTabPayload(owner(store, appB), { kind: 'timer', page: createManagementDetail({ id: 1, name: 'one' }) });

    expect(store.getState()).toBe(before);
    expect(store.getTab(dupTimerId)).toBeUndefined();
    expect(store.getTab(dupAppId)).toBeUndefined();
    expect(store.getTab(timer0)).toBeDefined();
    expect(store.getTab(appA)).toBeDefined();
    expect(store.getTab(appB)).toBeDefined();
    expect(store.getDerivedSidebarActive().timer).toBe(0);
});

it('닫힌 탭의 번호나 마지막 탭의 번호를 다시 쓰지 않는다', () => {
    const store = plainStore();
    const { commands } = store;
    const first = store.getState().activeTabId;
    const second = commands.openTab(sql);
    const third = commands.openTab(sql);
    commands.closeTab(second);
    commands.closeTab(third);
    commands.closeTab(first);
    expect(store.getState().order).toEqual(['s1-t4']);
    expect(store.getActiveTab()).toMatchObject({ meta: { id: 's1-t4' }, payload: { kind: 'new' } });
    const state = store.getState();
    commands.closeTab(first);
    commands.closeOtherTabs(second);
    commands.selectTab(second);
    commands.reorderTabById(third, state.activeTabId);
    expect(store.getState()).toBe(state);
});

it('다시 선택하거나 닫을 때 관련 요청만 취소하고 늦은 열기는 선택을 바꾸지 않는다', () => {
    const { commands, latestRequests, getState } = createTabStore();
    const main = latestRequests.issue(['focus', 'main']);
    const side = latestRequests.issue(['focus', 'sidePanel']);
    const background = latestRequests.issue(['templateFile', 'example']);
    const initial = getState().activeTabId;
    const viewer = commands.openTab({ kind: 'DataViewer', page: { tableName: 'A', selectedTableRevision: 0 } }, false);
    expect(getState().activeTabId).toBe(initial);
    expect(latestRequests.isCurrent(main)).toBe(true);
    commands.selectTab(initial);
    expect(latestRequests.isCurrent(main)).toBe(false);
    const load = latestRequests.issue(['singletonTab', 'DataViewer']);
    const replace = latestRequests.issue(['replaceTab', viewer]);
    commands.closeOtherTabs(initial);
    expect(latestRequests.isCurrent(load)).toBe(false);
    expect(latestRequests.isCurrent(replace)).toBe(false);
    expect(latestRequests.isCurrent(side)).toBe(true);
    expect(latestRequests.isCurrent(background)).toBe(true);
});

it('앱별로 탭을 재사용하고 실제 닫힌 앱에만 한 번씩 알린다', () => {
    const onCloseAppView = jest.fn();
    const store = createTabStore({ onCloseAppView });
    const { commands } = store;
    const app = (appName: string) => ({ kind: 'appView', page: { appName } } as const);
    const a = commands.openTab(app('A'));
    const b = commands.openTab(app('B'));
    const before = store.getState();
    expect(commands.openTab(app('A'), false)).toBe(a);
    expect(store.getState()).toBe(before);
    expect(commands.openTab(app('A'))).toBe(a);
    expect(store.getState().activeTabId).toBe(a);
    expect(onCloseAppView).not.toHaveBeenCalled();
    commands.closeOtherTabs(a);
    commands.closeTab(b);
    commands.closeTab(a);
    commands.closeTab(a);
    expect(onCloseAppView.mock.calls).toEqual([['B'], ['A']]);
});

it('한 탭에서 앱을 바꾸면 두 앱의 이전 요청을 지우고 교체한 앱만 닫으며 세대 번호를 올린다', () => {
    const onCloseAppView = jest.fn();
    const store = createTabStore({ onCloseAppView });
    const { commands, latestRequests } = store;
    const id = commands.openTab({ kind: 'appView', page: { appName: 'A' } });
    const ownerA = owner(store, id);
    const a = latestRequests.issue(['appView', 'A']);
    const b = latestRequests.issue(['appView', 'B']);
    commands.replaceTabPayload(ownerA, { kind: 'appView', page: { appName: 'B' } });
    expect(latestRequests.isCurrent(a)).toBe(false);
    expect(latestRequests.isCurrent(b)).toBe(false);
    expect(onCloseAppView.mock.calls).toEqual([['A']]);
    expect(store.getTab(id)?.meta.remountRevision).toBe(1);
    commands.replaceTabPayload(owner(store, id), { kind: 'appView', page: { appName: 'A' } });
    expect(store.getTab(id)?.meta.remountRevision).toBe(2);
    commands.replaceTabPayload(ownerA, { kind: 'appView', page: { appName: 'STALE' } });
    expect(store.getTab(id)?.payload).toEqual({ kind: 'appView', page: { appName: 'A' } });
});

it('이미 선택된 앱 탭을 다시 누르거나 다른 탭을 닫아도 앱 패널 열기 요청을 취소하지 않는다', () => {
    const store = plainStore();
    const { commands, latestRequests } = store;
    const other = commands.openTab(sql);
    const appId = commands.openTab({ kind: 'appView', page: { appName: 'A' } });
    const appTicket = latestRequests.issue(['appView', 'A']);
    const mainFocus = latestRequests.issue(['focus', 'main']);
    const replaceTicket = latestRequests.issue(['replaceTab', appId]);

    commands.selectTab(appId);
    expect(latestRequests.isCurrent(appTicket)).toBe(true);
    expect(latestRequests.isCurrent(mainFocus)).toBe(false);
    expect(latestRequests.isCurrent(replaceTicket)).toBe(false);

    commands.closeOtherTabs(appId);
    expect(store.getState().order).toEqual([appId]);
    expect(latestRequests.isCurrent(appTicket)).toBe(true);

    // Switching back from another tab or closing A itself still invalidates A's ticket.
    const nextOther = commands.openTab(sql);
    expect(nextOther).not.toBe(other);
    commands.selectTab(appId);
    expect(latestRequests.isCurrent(appTicket)).toBe(false);

    const freshTicket = latestRequests.issue(['appView', 'A']);
    commands.closeTab(appId);
    expect(latestRequests.isCurrent(freshTicket)).toBe(false);
});

it('같은 탭에서 표나 본문이 바뀌면 예전 편집기의 쓰기를 막고 사이드바 ID 0을 유지한다', () => {
    const store = createTabStore();
    const { commands } = store;
    commands.openTab({ kind: 'timer', page: createManagementDetail({ id: 0, name: 'create' }) });
    const viewer = commands.openTab({ kind: 'DataViewer', page: { tableName: 'A', selectedTableRevision: 0 } });
    const oldTable = { ...owner(store, viewer), selectedTableRevision: 0 };
    commands.bumpSelectedTableRevision(viewer, { tableName: 'B' });
    commands.replaceTabPayload(oldTable, sql);
    expect(store.getActiveTab()).toMatchObject({
        meta: { remountRevision: 0 }, payload: { page: { tableName: 'B', selectedTableRevision: 1 } },
    });
    commands.replaceTabPayload(owner(store, viewer), sql);
    const stale = owner(store, viewer);
    commands.bumpRemountRevision(viewer);
    const before = store.getState();
    commands.updateTabDocument(stale, { kind: 'sql', document: 'old' });
    commands.setTabSavedBaseline(stale, createUnconfirmedBaseline());
    expect(store.getState()).toBe(before);
    expect(store.getDerivedSidebarActive()).toEqual({ timer: 0 });
});

it('덮어쓰기 전 파일 확인을 거치고 확인 후 추가 입력은 보존한다', () => {
    const store = createTabStore();
    const { commands } = store;
    const id = commands.openTab(sql);
    const before = store.getState();
    const approved = captureOverwriteSnapshot(store.getActiveTab());
    const alias = { path: '/db/', name: 'A.SQL' };
    const saved = createConfirmedBaseline('A', 'new', alias, 1);
    const sameFile = (a: string, b: string) => a === '/db/a.sql' && b === '/db/A.SQL';
    commands.applyExternalSync(id, approved, 'A', saved);
    for (const ref of [{ ...alias, path: '/db/a.sql/' }, { ...file, name: 'a.tql' }]) {
        commands.applyExternalSync(id, approved, 'A', createConfirmedBaseline('A', 'new', ref, 1), sameFile);
    }
    expect(store.getState()).toBe(before);
    commands.applyExternalSync(id, approved, 'A', saved, sameFile);
    expect(store.getActiveTab()).toMatchObject({ meta: { externalSyncRevision: 1 }, payload: { document: 'A' } });
    const nextApproval = captureOverwriteSnapshot(store.getActiveTab());
    commands.updateTabDocument(owner(store, id), { kind: 'sql', document: 'draft' });
    const next = createConfirmedBaseline('B', 'next', alias, 2);
    commands.applyExternalSync(id, nextApproval, 'B', next);
    expect(store.getActiveTab()).toMatchObject({
        meta: { externalSyncRevision: 1, userEditRevision: 1 },
        payload: { document: 'draft', savedBaseline: next },
    });
    expect(before.tabById[id]?.payload).toEqual(sql);
});

it('TAZ 저장 비교를 재사용하면서 큐 상태와 화면 편집은 따로 반영한다', () => {
    const encodeTazSnapshot = jest.fn((document: TazDocument) => JSON.stringify(document.panels));
    const store = createTabStore({ encodeTazSnapshot });
    const { commands } = store;
    const id = commands.openTab(taz('a.taz'));
    const snapshot = owner(store, id);
    commands.setTabSavedBaseline(snapshot, createTemplateBaseline('[]'));
    const { result, rerender } = renderHook(
        (options: { isQueueBusy: boolean; isUnconfirmed: boolean }) => useTabListItem(id, 'tabBar', options),
        { wrapper: wrapper(store), initialProps: { isQueueBusy: false, isUnconfirmed: false } }
    );
    expect(result.current?.isSaved).toBe(true);
    rerender({ isQueueBusy: true, isUnconfirmed: true });
    expect(result.current).toMatchObject({ isSaved: false, isUnconfirmed: true });
    rerender({ isQueueBusy: false, isUnconfirmed: true });
    expect(result.current).toMatchObject({ isSaved: true, isUnconfirmed: true });
    act(() => commands.setTabUnsavedUiChanges(snapshot, true));
    expect(result.current?.isSaved).toBe(false);
    act(() => commands.setTabUnsavedUiChanges(snapshot, false));
    expect(result.current?.isSaved).toBe(true);
    expect(encodeTazSnapshot).toHaveBeenCalledTimes(1);
    act(() => commands.bumpRemountRevision(id));
    const before = store.getState();
    act(() => commands.setTabUnsavedUiChanges(snapshot, true));
    expect(store.getState()).toBe(before);
});

it('옵션 없는 기본 createTabStore도 실제 .taz 코덱 문서를 appTabOptions와 동일하게 저장됨으로 판정한다', () => {
    const encoded = encodeTaz(createEmptyTazDocument(() => 'stable'));
    const tazFile = { path: '/db/', name: 'x.taz' };
    const payload: TabPayload = {
        kind: 'taz',
        fileLink: createLinkedFile(tazFile, 0),
        document: decodeTaz(encoded),
        savedBaseline: createConfirmedBaseline(encoded, 'tok', tazFile, 0),
    };
    const bare = createTabStore();
    const configured = createTabStore(appTabOptions);
    const bareId = bare.commands.openTab(payload);
    const configuredId = configured.commands.openTab(payload);
    const bareItem = renderHook(() => useTabListItem(bareId, 'tabBar'), { wrapper: wrapper(bare) });
    const configuredItem = renderHook(() => useTabListItem(configuredId, 'tabBar'), { wrapper: wrapper(configured) });
    expect(bareItem.result.current?.isSaved).toBe(true);
    expect(configuredItem.result.current?.isSaved).toBe(true);
});

it('저장소의 모든 소스 파일에서 Recoil을 가져오거나 다시 내보내지 않는다', () => {
    const root = join(__dirname, '..');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter(name => /\.[cm]?[jt]sx?$/.test(name));
    expect(files).toContain('createTabStore.ts');
    const violations = files.flatMap(file => {
        const code = readFileSync(join(root, file), 'utf8');
        return preProcessFile(code, true, true).importedFiles
            .filter(({ fileName }) => /(^|\/)recoil(\/|$)/.test(fileName))
            .map(({ fileName }) => file + ' → ' + fileName);
    });
    expect(violations).toEqual([]);
});
