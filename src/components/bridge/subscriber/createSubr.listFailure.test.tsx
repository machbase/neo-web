import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { exitTabSession, SessionExitReason, useTabBoards } from '@/features/tabs/runtime';
// issue #1570 F-29 — after a subscriber is created the bridge list is read again. When that
// read fails the side tree used to be blanked (server error) or replaced by an empty
// "successful" list (network failure); it must keep what it shows and say the refresh failed.

import { render, screen, fireEvent, act } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { CreateSubr } from './createSubr';
import { useSubscriberTabActions } from './useSubscriberTabActions';
import { genSubr, getBridge, getSubr, type BridgeItemType } from '@/api/repository/bridge';
import { Toast } from '@/design-system/components';
import { gBridgeList } from '@/recoil/recoil';

jest.mock('@/api/repository/bridge', () => ({
    ...jest.requireActual('@/api/repository/bridge'),
    genSubr: jest.fn(),
    getBridge: jest.fn(),
    getSubr: jest.fn(),
}));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));
jest.mock('@/components/buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));
jest.mock('@/components/buttons/OpenFileBtn', () => ({ OpenFileBtn: () => null }));

const bridge: BridgeItemType = { name: 'mq', type: 'MQTT', path: 'broker=127.0.0.1:1883' };
const other = { id: 1, name: 'old-subr', bridge: 'mq', topic: 'old', task: 'db/append/old:json', autoStart: false, state: 'STOP' };
const created = { ...other, id: 9, name: 'new-subr', topic: 'new', task: 'db/append/new:json' };
const TREE = [{ ...bridge, childs: [other] }];
const success = { success: true, reason: 'success', elapse: '' };
const added = { ...success, id: created.id };
const bridges = { ...success, data: [bridge] };
const subscribers = { ...success, data: [other, created] };

let sTree: any[] = [];
const Spy = () => {
    sTree = useRecoilValue<any[]>(gBridgeList);
    return null;
};

const create = async () => {
    let actions!: ReturnType<typeof useSubscriberTabActions>;
    let boards!: ReturnType<typeof useTabBoards>;
    const init = { bridge, subr: {} };
    function Workspace() {
        actions = useSubscriberTabActions();
        boards = useTabBoards();
        return boards[0].mode === 'create' ? <CreateSubr ownerTabId="form" pInit={init} /> : null;
    }
    render(
        <TabsTestRoot
            initialBoards={[{ id: 'form', type: 'subscriber', mode: 'create', code: init }] as any}
            initializeState={({ set }) => set(gBridgeList, TREE)}
        >
            <Workspace />
            <Spy />
        </TabsTestRoot>
    );
    const [name, topic, table] = screen.getAllByRole('textbox');
    fireEvent.change(name, { target: { value: 'New-Subr' } });
    fireEvent.change(topic, { target: { value: 'new' } });
    fireEvent.change(table, { target: { value: 'new' } });
    await act(async () => {
        fireEvent.click(screen.getByText('Create'));
    });
    expect(genSubr).toHaveBeenCalledWith(expect.objectContaining({ name: 'New-Subr', bridge: 'mq', topic: 'new', task: created.task }));
    return { selectOther: () => actions.openSubscriber(bridge, other), board: () => boards[0] };
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(genSubr).mockResolvedValue(added);
    jest.mocked(getBridge).mockResolvedValue(bridges);
    jest.mocked(getSubr).mockResolvedValue(subscribers);
});

test('a failed bridge list re-read keeps the tree and reports the failure', async () => {
    (getBridge as jest.Mock).mockResolvedValue({ success: false, reason: 'Network Error', elapse: '', data: [] });
    await create();

    expect(sTree).toBe(TREE);
    expect(Toast.error).toHaveBeenCalledWith('Network Error', expect.objectContaining({ id: 'bridge-list' }));
});

test.each(['생성', '브리지 조회', '구독자 조회'])('%s 중 다른 구독자를 선택해도 같은 로그인에서는 목록만 갱신한다', async step => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    if (step === '생성') jest.mocked(genSubr).mockReturnValueOnce(pending.then(() => added));
    else if (step === '브리지 조회') jest.mocked(getBridge).mockReturnValueOnce(pending.then(() => bridges));
    else jest.mocked(getSubr).mockReturnValueOnce(pending.then(() => subscribers));
    const w = await create();
    expect(sTree).toBe(TREE);
    act(() => w.selectOther());
    const selected = w.board();
    expect(selected.code.subr.id).toBe(other.id);
    await act(async () => finish());

    expect(sTree).toEqual([{ ...bridge, childs: [other, created] }]);
    expect(w.board()).toBe(selected);
    if (step === '생성') expect(Toast.success).not.toHaveBeenCalled();
});

test('구독자 목록 갱신에 실패해도 기존 구독자는 목록에 남는다', async () => {
    jest.mocked(getSubr).mockResolvedValueOnce({ success: false, reason: 'Network Error', elapse: '', data: [] });
    await create();
    expect(sTree).toBe(TREE);
});

test('구독자 목록 조회 중 로그아웃하면 이전 목록을 적용하지 않는다', async () => {
    let finish!: () => void;
    jest.mocked(getSubr).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve(subscribers);
    }));
    await create();
    expect(getSubr).toHaveBeenCalledTimes(1);
    act(() => exitTabSession(SessionExitReason.Logout));
    await act(async () => finish());
    expect(sTree).toBe(TREE);
});
