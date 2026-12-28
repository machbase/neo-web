import { act, renderHook } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { gSelectedExtension } from '@/recoil/recoil';
import { TabsTestRoot, type TabsTestRootProps } from '../testUtils';
import {
    useActiveTimer, useActiveBridge, useActiveCamera, useActiveKey, useActiveSubr, useActiveToken,
    useTabOrder, useTabPanelIds, useTabListItem,
    useTabBoards, useSelectedTabId, useReadTabsTransaction, useTabRuntimeCommands, useTabTransaction,
    useTabsRuntimeStore, type GBoardListType,
} from '..';

const board = (id: string, type = 'sql', code: unknown = ''): GBoardListType => ({
    id, name: id, type, path: '', code, savedCode: false, panels: [], range_bgn: '', range_end: '',
});

test('입력 중 두 목록의 원시값과 순서를 재사용하고, 터미널 아이콘만 다르게 표시한다', () => {
    const shell = { ...board('shell', 'term'), shell: { label: 'New', icon: 'bash' } };
    const sql = board('q.sql');
    const { result } = renderHook(() => ({
        order: useTabOrder(), panels: useTabPanelIds(),
        bar: useTabListItem(shell.id, 'tabBar'), row: useTabListItem(shell.id, 'openEditors'),
        commands: useTabRuntimeCommands(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={[sql, shell]}>{children}</TabsTestRoot> });
    const initial = result.current;
    expect(initial.bar).toMatchObject({ title: 'New', iconKey: 'bash', isActive: false });
    expect(initial.row).toEqual({ ...initial.bar, iconKey: 'term' });
    expect(Object.values(initial.bar!).every(value => ['string', 'boolean'].includes(typeof value))).toBe(true);
    act(() => { initial.commands.replaceTabById(sql.id, { ...sql, code: 'EDIT' }); });
    expect(result.current.bar).toBe(initial.bar);
    expect(result.current.row).toBe(initial.row);
    expect(result.current.order).toBe(initial.order);
    expect(result.current.panels).toBe(initial.panels);
    act(() => { initial.commands.reorderTabById(shell.id, sql.id); });
    expect(result.current.order).toEqual([shell.id, sql.id]);
    expect(result.current.panels).toBe(initial.panels);
    act(() => { initial.commands.selectTab(shell.id); });
    expect(result.current.bar?.isActive).toBe(true);
    expect(result.current.row?.isActive).toBe(true);
});

function setup(boards = [board('original')], initializeState?: TabsTestRootProps['initializeState']) {
    return renderHook(() => ({
        store: useTabsRuntimeStore(),
        read: useReadTabsTransaction(),
        openViews: useRecoilValue(gOpenPkgViews),
        activeView: useRecoilValue(gActivePkgView),
        extension: useRecoilValue(gSelectedExtension),
        commands: useTabRuntimeCommands(),
        other: useTabRuntimeCommands(),
        run: useTabTransaction(),
        boards: useTabBoards(),
        selected: useSelectedTabId(),
        timer: useActiveTimer(),
        camera: useActiveCamera(),
        otherHighlights: [useActiveBridge(), useActiveKey(), useActiveToken(), useActiveSubr()],
    }), {
        wrapper: ({ children }) => (
            <TabsTestRoot initialBoards={boards} initialSelectedTab={boards[0]?.id ?? 'gone'} initializeState={initializeState}>
                {children}
            </TabsTestRoot>
        ),
    });
}

test('한 트랜잭션에서 쓴 값이 즉시 보이고 비동기 작업 후에도 최신 선택과 본문을 읽는다', async () => {
    const { result } = setup();
    const { read, commands, run } = result.current;
    const next = board('second');
    act(() => {
        run(tx => {
            tx.updateTabs(boards => ({ boards: [...boards, next], selectedTabId: next.id }));
            expect(tx.getBoards()[1]).toBe(next);
            expect(tx.getSelectedTabId()).toBe(next.id);
            expect(tx.getTabMeta(next.id)?.remountRevision).toBe(0);
        });
        expect(read.getSelectedTabId()).toBe(next.id);
        expect(read.getBoards()[1]).toBe(next);
    });
    const pending = Promise.resolve().then(read.getStateSnapshot);
    act(() => {
        commands.replaceTabById(next.id, { ...next, code: 'new draft' });
        commands.selectTab('original');
    });
    const current = await pending;
    expect(current.boards).toBe(result.current.boards);
    expect(current.boards[1].code).toBe('new draft');
    expect(current.selectedTabId).toBe('original');
    expect(current.selectedTabId).toBe(result.current.selected);
});

test('탭 번호 예약부터 선택까지 한 번만 알리고 다시 그려도 같은 저장소를 유지한다', () => {
    const { result, rerender } = setup();
    const { store, commands } = result.current;
    const notify = jest.fn();
    const unsubscribe = store.subscribe(notify);
    act(() => commands.addNewTab());
    const state = result.current.read.getStateSnapshot();
    expect(store.getState()).toMatchObject({
        order: ['original', 's1-t1'], activeTabId: 's1-t1', tabById: { 's1-t1': { payload: { kind: 'new' } } },
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(state).toMatchObject({
        boards: [{ id: 'original' }, { id: 's1-t1' }], selectedTabId: 's1-t1',
        meta: { nextSeq: 2, panelOrder: ['original', 's1-t1'] },
    });
    rerender();
    expect(result.current.store).toBe(store);
    expect(result.current.boards).toBe(state.boards);
    act(() => commands.selectTab('s1-t1'));
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
});

test('다른 탭을 편집하고 순서를 바꾸어도 backupdb 탭과 pCode는 같은 객체다', () => {
    const backup = board('12', 'backupdb', { path: '/old', mode: 'VIEW' });
    const sql = board('2', 'sql', 'original');
    const { result } = setup([backup, sql]);
    const { commands, read } = result.current;
    act(() => {
        commands.updateTabs(boards => ({ boards: [{ ...boards[1], code: 'edited' }, { ...boards[0] }] }));
    });
    expect(result.current.boards[1]).toBe(backup);
    expect(result.current.boards[1].code).toBe(backup.code);
    expect(result.current.boards[0].code).toBe('edited');
    expect(sql.code).toBe('original');
    expect(read.getStateSnapshot().meta.panelOrder).toEqual(['12', '2']);
    const previous = result.current.boards;
    act(() => { commands.updateBoards(boards => boards.map(item => ({ ...item }))); });
    expect(result.current.boards).toBe(previous);
    act(() => {
        commands.updateBoards(boards => boards.map(item => item.id === backup.id
            ? { ...item, panels: [], code: { ...item.code } }
            : { ...item, code: 'new draft' }));
    });
    expect(result.current.boards[1]).toBe(backup);
    expect(result.current.boards[1].code).toBe(backup.code);
    expect(result.current.boards[0].code).toBe('new draft');
});

test('같은 루트의 명령은 번호와 요청을 공유하고 다른 루트에는 영향을 주지 않는다', () => {
    const left = setup().result.current;
    const right = setup().result.current;
    expect(left.read.getSessionRevision()).toBe(1);
    const controller = left.commands.getLatestRequestController();
    const ticket = controller.issue(['focus', 'main']);
    expect(left.other.getLatestRequestController()).toBe(controller);
    expect(right.read.getStateSnapshot().meta.storeKey).not.toBe(left.read.getStateSnapshot().meta.storeKey);
    expect(right.commands.getLatestRequestController().isCurrent(ticket)).toBe(false);
    right.commands.getLatestRequestController().issue(['focus', 'main']);
    expect(controller.isCurrent(ticket)).toBe(true);
    act(() => {
        expect(left.commands.allocateTabId()).toBe('s1-t1');
        expect(left.other.allocateTabId()).toBe('s1-t2');
        expect(right.commands.allocateTabId()).toBe('s1-t1');
    });
});

test('옆 패널과 앱 닫기는 명령을 실행한 저장소에만 적용된다', () => {
    const init: TabsTestRootProps['initializeState'] = ({ set }) => {
        set(gOpenPkgViews, ['app']);
        set(gActivePkgView, 'app');
    };
    const left = setup([board('left')], init);
    const right = setup([board('right')], init);
    act(() => {
        left.result.current.commands.selectSidePanel('TIMER');
        left.result.current.commands.closePkgSession('app');
    });
    expect(left.result.current).toMatchObject({ extension: 'TIMER', openViews: [], activeView: null });
    expect(right.result.current).toMatchObject({ extension: '', openViews: ['app'], activeView: 'app' });
});

test('기존 번호의 빈자리와 닫힌 ID를 다시 쓰지 않고 열린 순서와 선택을 유지한다', () => {
    const { result } = setup([board('s1-t1'), board('s1-t4')]);
    const { commands, read } = result.current;
    act(() => {
        const id = commands.allocateTabId();
        expect(id).toBe('s1-t5');
        commands.appendAndSelectTab(board(id));
        commands.updateTabs(boards => ({ boards: boards.slice(0, 1), selectedTabId: boards[0].id }));
        commands.selectTab(id);
        commands.openOrSelectTab(board('ignored'), existing => existing.name === 's1-t1');
        expect(commands.allocateTabId()).toBe('s1-t6');
        expect(read.getTabMeta(id)).toBeUndefined();
        expect(read.getStateSnapshot().meta.panelOrder).toEqual(['s1-t1']);
    });
    expect(result.current.selected).toBe('s1-t1');
    expect(result.current.boards).toHaveLength(1);
});

test('같은 코드가 복사돼도 제목 변경은 반영하고 값의 종류가 달라지면 본문도 바꾼다', () => {
    const original = board('t', 'backupdb', { path: '/old', options: [] });
    const { result } = setup([original]);
    const { replaceTabById } = result.current.commands;
    act(() => {
        replaceTabById('t', { ...original, name: 'renamed', code: { ...original.code } });
    });
    expect(result.current.boards[0].name).toBe('renamed');
    expect(result.current.boards[0].code).toBe(original.code);
    const changed = { ...original.code, options: {} };
    act(() => { replaceTabById('t', { ...original, name: 'renamed', code: changed }); });
    expect(result.current.boards[0].code).toBe(changed);
    expect(original.code.options).toEqual([]);
});

test('선택이 사라지면 남은 탭을 선택하고 오래된 다른 탭 닫기 요청은 초안을 보존한다', () => {
    const a = board('a'), b = board('b', 'sql', 'draft'), c = board('c');
    const { commands, read } = setup([a, b, c]).result.current;
    act(() => {
        commands.updateTabs(() => ({ boards: [b, c], selectedTabId: 'ghost' }));
        expect(read.getSelectedTabId()).toBe(b.id);
        commands.selectTab(c.id);
        commands.closeOtherTabs(a.id);
        expect(read.getSelectedTabId()).toBe(c.id);
        expect(read.getBoards()).toEqual([b, c]);
        commands.closeOtherTabs(b.id);
        expect(read.getSelectedTabId()).toBe(b.id);
        expect(read.getBoards()[0]).toBe(b);
        expect(read.getStateSnapshot().meta.panelOrder).toEqual([b.id]);
    });
});

test.each(['closeTab', 'closeOtherTabs'] as const)('%s은 빈 목록에서도 홈을 남기고 닫은 탭의 번호를 재사용하지 않는다', command => {
    const { commands, read } = setup([]).result.current;
    act(() => {
        commands[command]('missing');
        // a session starts on the home screen, which cannot be closed
        expect(read.getBoards()).toMatchObject([{ type: 'home', id: 's1-t1' }]);
        expect(read.getSelectedTabId()).toBe('s1-t1');
        commands.allocateTabId();
        commands.closeTab('s1-t1');
        expect(read.getBoards()).toMatchObject([{ type: 'home', id: 's1-t1' }]);
        commands.addNewTab();
        const opened = read.getSelectedTabId();
        commands.closeTab(opened);
        expect(read.getSelectedTabId()).toBe('s1-t1');
        expect(read.getTabMeta(opened)).toBeUndefined();
        expect(commands.allocateTabId()).not.toBe(opened);
    });
});

test('묶음 변경이 홈을 빼거나 뒤로 보내도 홈은 맨 앞에 남고 나머지만 그 순서로 놓인다', () => {
    const home = board('home', 'home', undefined), a = board('a'), b = board('b'), c = board('c');
    const { commands, read } = setup([home, a, b, c]).result.current;
    const ids = () => read.getBoards().map(({ id }) => id);
    act(() => { commands.updateBoards(() => [c, b, a]); });
    expect(ids()).toEqual(['home', 'c', 'b', 'a']);
    act(() => { commands.updateBoards(([first, ...rest]) => [...rest, first]); });
    expect(ids()).toEqual(['home', 'c', 'b', 'a']);
    act(() => { commands.updateBoards(() => [b]); });
    expect(ids()).toEqual(['home', 'b']);
});

test('다른 탭을 닫으면 남은 탭의 강조만 유지하고 닫힌 앱마다 한 번씩 처리한다', () => {
    const keep = board('keep', 'timer', { id: 0 });
    const others = ['timer', 'bridge', 'key', 'token', 'subscriber', 'shell-manage', 'event'];
    const apps = ['one', 'two'].map(appName => board(appName, 'appView', { appName }));
    const { result } = setup([...others.map(type => board(type, type)), ...apps, keep], ({ set }) => {
        set(gOpenPkgViews, ['one', 'two', 'side-only']);
        set(gActivePkgView, 'one');
    });
    const { commands, read } = result.current;
    const closePkgView = jest.fn();
    act(() => {
        commands.closeOtherTabs(keep.id, { closePkgView });
        commands.closeTab('one', { closePkgView });
        commands.closeOtherTabs(keep.id, { closePkgView });
        expect(closePkgView.mock.calls).toEqual([['one'], ['two']]);
        expect(read.getBoards()).toEqual([keep]);
    });
    expect(result.current.openViews).toEqual(['side-only']);
    expect(result.current.activeView).toBeNull();
    expect(result.current.timer).toBe(0);
    expect([...result.current.otherHighlights, result.current.camera]).toEqual(Array(5).fill(undefined));
    act(() => commands.closeTab(keep.id));
    expect(result.current.timer).toBeUndefined();
});

test('드래그 도중 먼저 닫은 탭, 대상 탭, 끌던 탭의 옛 위치를 쓰지 않는다', () => {
    const a = board('s1-t1'), b = board('s1-t4'), c = board('s1-t7', 'sql', 'draft');
    const { commands, read } = setup([a, b, c]).result.current;
    act(() => {
        commands.selectTab(c.id);
        commands.closeTab(a.id);
        commands.reorderTabById(c.id, b.id);
        expect(read.getBoards()).toEqual([c, b]);
        expect(read.getBoards()[0]).toBe(c);
        expect(read.getStateSnapshot().meta.panelOrder).toEqual([b.id, c.id]);
        commands.reorderTabById(c.id, 1);
        expect(read.getBoards()).toEqual([b, c]);
        commands.closeTab(c.id);
        const remaining = read.getBoards();
        commands.reorderTabById(c.id, 0);
        commands.reorderTabById(b.id, c.id);
        commands.reorderTabById(b.id, -1);
        expect(read.getBoards()).toBe(remaining);
        expect(remaining).toEqual([b]);
        expect(read.getSelectedTabId()).toBe(b.id);
        commands.closeTab(b.id);
        expect(read.getSelectedTabId()).toBe('s1-t8');
    });
});

test('주 화면 재선택과 닫기는 옆 패널의 선택을 취소하지 않는다', () => {
    const { commands } = setup([board('a'), board('b')]).result.current;
    const latest = commands.getLatestRequestController();
    const side = latest.issue(['focus', 'sidePanel']);
    const main = latest.issue(['focus', 'main']);
    act(() => {
        commands.selectTab('a');
        expect(latest.isCurrent(main)).toBe(false);
        const next = latest.issue(['focus', 'main']);
        commands.closeTab('b');
        expect(latest.isCurrent(next)).toBe(false);
        expect(latest.isCurrent(side)).toBe(true);
    });
});

test('옆 패널을 바꾸면 옆 패널의 대기 선택만 취소한다', () => {
    const { result } = setup();
    const { commands, read } = result.current;
    const latest = commands.getLatestRequestController();
    const main = latest.issue(['focus', 'main']);
    const side = latest.issue(['focus', 'sidePanel']);
    act(() => commands.selectSidePanel('TIMER'));
    expect(result.current.extension).toBe('TIMER');
    expect(read.getSelectedTabId()).toBe('original');
    expect(latest.isCurrent(main)).toBe(true);
    expect(latest.isCurrent(side)).toBe(false);
});

test('같은 종류의 다른 타이머를 남겼을 때 닫힌 타이머의 강조를 남기지 않는다', () => {
    const { result } = setup([board('a', 'timer', { id: 1 }), board('b', 'timer', { id: 0 })]);
    expect(result.current.timer).toBe(1);
    act(() => result.current.commands.closeTab('a'));
    expect(result.current.timer).toBe(0);
});

test('카메라와 이벤트를 번갈아 닫아도 선택된 항목만 강조된다', () => {
    const camera = board('cam', 'camera', { camera_id: 'front', alias: 'a' });
    const event = board('ev', 'event', { alias: 'b' });
    const { result } = setup([camera, event, board('sql')]);
    const { commands } = result.current;
    act(() => commands.selectTab('ev'));
    expect(result.current.camera).toBe('b::__events__');
    act(() => {
        commands.selectTab('cam');
        commands.closeTab('ev');
    });
    expect(result.current.camera).toBe('a::front');
    act(() => commands.closeTab('cam'));
    expect(result.current.camera).toBeUndefined();
});
