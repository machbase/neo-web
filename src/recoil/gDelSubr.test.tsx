// #1570 F-146 — deletion must move the title, body and both saved markers together.
import { act, render, renderHook } from '@testing-library/react';
import { useTabRuntimeCommands, useTabBoards, useActiveSubr, type GBoardListType } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useRecoilState } from 'recoil';
import { commandSubr, delSubr, getSubrItem, type BridgeItemType, type SUBR_ITEM_RES_TYPE } from '@/api/repository/bridge';
import { useSubscriberTabActions } from '@/components/bridge/subscriber/useSubscriberTabActions';
import OpenFile from '@/components/side/FileExplorer/OpenFile';
import Tab from '@/design-system/components/Tabs/Tab';
import { isBoardContentSaved, isBoardSaved } from '@/utils/boardSaveStatus';
import { gBridgeList } from './recoil';

jest.mock('@/api/repository/bridge', () => ({ commandSubr: jest.fn(), delSubr: jest.fn(), getSubrItem: jest.fn() }));
jest.mock('@/components/side/AppStore/pkgViews', () => ({ useClosePkgView: () => jest.fn() }));
jest.mock('@/utils/icons', () => () => null);
jest.mock('@/design-system/components', () => ({
    Button: () => <button data-testid="sidebar-unsaved" />,
    Side: { Item: ({ children }: React.PropsWithChildren) => <div>{children}</div>, ItemContent: 'div', ItemIcon: 'div', ItemText: 'div', ItemAction: 'div' },
}));

const BRIDGE: BridgeItemType = { name: 'mq', type: 'MQTT', path: '' };
const SUBRS = ['subr-a', 'subr-b', 'subr-c'].map((name, index) => ({
    id: index + 1, name, bridge: BRIDGE.name, state: 'STOP', autoStart: false, topic: 'topic', task: 'task',
}));
const TARGET = { bridge: BRIDGE, subr: SUBRS[0] };
const RESPONSE = { success: true, reason: 'success', elapse: '' };
const RUNNING = { ...RESPONSE, data: { ...TARGET.subr, state: 'RUNNING' } };

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(commandSubr).mockResolvedValue(RESPONSE);
    jest.mocked(delSubr).mockResolvedValue(RESPONSE);
    jest.mocked(getSubrItem).mockResolvedValue(RUNNING);
});

function setup(childs = SUBRS) {
    const initial = {
        id: 't', type: 'subscriber', name: 'SUBR: subr-a', path: '', code: TARGET, savedCode: TARGET,
        panels: [], range_bgn: '', range_end: '',
    };
    return renderHook(() => {
        const [tree, setTree] = useRecoilState<BridgeItemType[]>(gBridgeList);
        return {
            ...useSubscriberTabActions(),
            commands: useTabRuntimeCommands(),
            board: useTabBoards()[0],
            active: useActiveSubr(),
            tree,
            setTree,
        };
    }, {
        wrapper: ({ children }) => (
            <TabsTestRoot
                initialBoards={[initial]}
                initialSelectedTab={initial.id}
                initializeState={({ set }) => set(gBridgeList, [{ ...BRIDGE, childs }])}
            >{children}</TabsTestRoot>
        ),
    });
}

function checkMarkers(board: GBoardListType, saved: boolean) {
    expect(isBoardContentSaved(board)).toBe(saved);
    expect(isBoardSaved(board)).toBe(saved);
    const view = render(
        <TabsTestRoot initialSelectedTab={board.id}>
            <OpenFile pBoard={board} pSetSelectedTab={jest.fn()} pIdx={0} />
            <Tab pBoard={board} pSelectedTab={board.id} pIdx={0} pTabDragInfo={{}} pSetSelectedTab={jest.fn()}
                pSetTabDragInfo={jest.fn()} pOnCloseTab={jest.fn()} pOnContextMenu={jest.fn()} />
        </TabsTestRoot>
    );
    expect(view.getByTestId('main-tab-t').getAttribute('data-file-state')).toBe(saved ? 'saved' : 'unsaved');
    expect(view.queryAllByTestId('sidebar-unsaved')).toHaveLength(saved ? 0 : 1);
    expect(view.getAllByText(board.name)).toHaveLength(2);
    view.unmount();
}

test('삭제 후 마지막 상세 화면의 제목과 본문이 같고 두 목록 모두 저장됨으로 표시한다', async () => {
    const { result } = setup();
    await act(async () => { await result.current.deleteSubscriber(TARGET); });
    expect(delSubr).toHaveBeenCalledWith(1);
    expect(result.current.tree[0].childs).toEqual(SUBRS.slice(1));
    const detail = { bridge: BRIDGE, subr: SUBRS[2] };
    expect(result.current.board).toMatchObject({ name: 'SUBR: subr-c', mode: 'detail', code: detail, savedCode: detail });
    expect(result.current.active).toBe(3);
    checkMarkers(result.current.board, true);
});

test('마지막 구독자 삭제 후 빈 생성 화면은 두 목록에서 모두 미저장이다', async () => {
    const { result } = setup([TARGET.subr]);
    await act(async () => { await result.current.deleteSubscriber(TARGET); });
    expect(result.current.tree[0].childs).toEqual([]);
    expect(result.current.board).toMatchObject({ name: 'SUBR: create', mode: 'create', savedCode: false });
    expect(result.current.board.code).toEqual({ bridge: BRIDGE, subr: {} });
    expect(result.current.active).toBeUndefined();
    checkMarkers(result.current.board, false);
});

test('같은 구독자가 열려 있으면 상태를 목록과 상세 화면에 함께 반영한다', async () => {
    const { result } = setup();
    await act(async () => { await result.current.updateSubscriberState(TARGET, 'start'); });
    expect(commandSubr).toHaveBeenCalledWith('start', 1);
    expect(getSubrItem).toHaveBeenCalledWith(1);
    expect(result.current.tree[0].childs?.[0]).toEqual(RUNNING.data);
    expect(result.current.board.code.subr).toEqual(RUNNING.data);
    expect(result.current.board.savedCode).toEqual(result.current.board.code);
    expect(result.current.active).toBe(1);
});

test.each(['B', 'create', 'B → A'])('A의 상태 조회가 늦어도 %s 화면과 선택은 보호한다', async destination => {
    const { result } = setup();
    let resolve!: (value: SUBR_ITEM_RES_TYPE) => void;
    jest.mocked(getSubrItem).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const pending = result.current.updateSubscriberState(TARGET, 'start');
    await Promise.resolve();
    expect(getSubrItem).toHaveBeenCalledWith(1);
    act(() => {
        result.current.openSubscriber(BRIDGE, destination === 'create' ? undefined : SUBRS[1]);
        if (destination === 'B → A') result.current.openSubscriber(BRIDGE, TARGET.subr);
    });
    const { board, active } = result.current;
    expect(active).toBe(destination === 'create' ? undefined : destination === 'B' ? 2 : 1);
    await act(async () => {
        resolve(RUNNING);
        await pending;
    });
    expect(result.current.tree[0].childs?.[0]).toEqual(RUNNING.data);
    expect(result.current.tree[0].childs?.[1]).toBe(SUBRS[1]);
    expect(result.current.board).toBe(board);
    expect(result.current.active).toBe(active);
});

test('정지 명령을 기다리기 전에 대상을 고정하고 다른 브리지의 같은 번호는 보호한다', async () => {
    const { result } = setup();
    const other = { ...BRIDGE, name: 'other' };
    let finish!: () => void;
    jest.mocked(commandSubr).mockReturnValueOnce(new Promise(done => { finish = () => done(RESPONSE); }));
    const pending = result.current.updateSubscriberState(TARGET, 'stop');
    act(() => { result.current.openSubscriber(other, { ...TARGET.subr, bridge: other.name }); });
    const { board } = result.current;
    await act(async () => {
        finish();
        await pending;
    });
    expect(commandSubr).toHaveBeenCalledWith('stop', 1);
    expect(result.current.tree[0].childs?.[0]).toEqual(RUNNING.data);
    expect(result.current.board).toBe(board);
});

test('같은 구독자를 새 탭에서 다시 열어도 닫힌 탭의 응답은 목록만 갱신한다', async () => {
    const { result } = setup();
    const pending = result.current.updateSubscriberState(TARGET, 'start');
    const reopened = { ...result.current.board, id: 'reopened' };
    act(() => {
        result.current.commands.updateTabs(() => ({ boards: [reopened], selectedTabId: reopened.id }));
    });
    await act(async () => { await pending; });
    expect(result.current.tree[0].childs?.[0]).toEqual(RUNNING.data);
    expect(result.current.board).toBe(reopened);
    expect(result.current.board.code).toBe(TARGET);
});

test.each([
    ['remaining', [SUBRS[1]], 'SUBR: subr-b', 'detail', 2],
    ['empty', [], 'SUBR: create', 'create', undefined],
] as const)('삭제 응답 전에 브리지 목록 새로고침으로 항목이 먼저 사라져도 상세 탭을 전환한다 (%s)', async (_label, refreshed, name, mode, active) => {
    const { result } = setup([SUBRS[0], SUBRS[1]]);
    let finishDelete!: () => void;
    jest.mocked(delSubr).mockReturnValueOnce(new Promise(resolve => {
        finishDelete = () => resolve(RESPONSE);
    }));
    const pending = result.current.deleteSubscriber(TARGET);
    act(() => { result.current.setTree([{ ...BRIDGE, childs: [...refreshed] }]); });
    await act(async () => {
        finishDelete();
        await pending;
    });
    expect(result.current.tree[0].childs).toEqual(refreshed);
    expect(result.current.board).toMatchObject({ name, mode });
    expect(result.current.active).toBe(active);
});
