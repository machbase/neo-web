import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { detailFields, exitTabSession, SessionExitReason, useManagementTabs, useTabBoards } from '@/features/tabs/runtime';
// issue #1570 F-31 — the server stores a new bridge under its lower-cased name and matches
// names case-sensitively. The list entry and the toast must use that same name, or Test and
// Delete go out as 'MyBridge' and fail with "not found" until the list is reloaded.

import { render, screen, fireEvent, act } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { CreateBridge } from './createBridge';
import { genBridge, getBridge } from '@/api/repository/bridge';
import { Toast } from '@/design-system/components';
import { gBridgeList } from '@/recoil/recoil';

jest.mock('@/api/repository/bridge', () => ({
    ...jest.requireActual('@/api/repository/bridge'),
    genBridge: jest.fn(),
    getBridge: jest.fn(),
}));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

let sList: any[] = [];
const Spy = () => {
    sList = useRecoilValue<any[]>(gBridgeList);
    return null;
};

test('a mixed-case name is listed under the name the server stored', async () => {
    (genBridge as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '' });
    (getBridge as jest.Mock).mockResolvedValueOnce({ success: true, data: [{ name: 'mybridge', type: 'mqtt', path: '' }] });
    render(
        <TabsTestRoot initialBoards={[{ id: 'form', type: 'bridge', mode: 'create' }] as any}>
            <CreateBridge ownerTabId="form" />
            <Spy />
        </TabsTestRoot>
    );
    fireEvent.change(screen.getByTestId('bridge-name').querySelector('input') ?? screen.getByTestId('bridge-name'), { target: { value: 'MyBridge' } });
    await act(async () => {
        fireEvent.click(screen.getByText('Create'));
    });

    expect((genBridge as jest.Mock).mock.calls[0][0].name).toBe('MyBridge');
    expect(sList.map((b) => b.name)).toEqual(['mybridge']);
    expect((Toast.success as jest.Mock).mock.calls[0][0]).toBe("Bridge 'mybridge' created");
});

test('브리지 생성 중 다른 항목을 열면 구독자와 선택을 유지하고 서버 목록을 갱신한다', async () => {
    jest.clearAllMocks();
    const other = { name: 'other', type: 'mqtt', path: 'broker=127.0.0.1:1883' };
    const branch = { ...other, childs: [{ id: 0, name: 'keep', bridge: other.name }] };
    const created = { name: 'demo', type: 'sqlite', path: '/demo.db' };
    let finish!: () => void;
    (genBridge as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ success: true, reason: 'success', elapse: '' });
    }));
    (getBridge as jest.Mock).mockResolvedValueOnce({ success: true, data: [other, created] });
    let tabs!: ReturnType<typeof useManagementTabs>, boards!: ReturnType<typeof useTabBoards>;
    function Workspace() {
        tabs = useManagementTabs();
        boards = useTabBoards();
        return boards[0].mode === 'create' ? <CreateBridge ownerTabId="form" /> : null;
    }
    render(<TabsTestRoot initialBoards={[{ id: 'form', type: 'bridge', mode: 'create' }] as any}
        initializeState={({ set }) => set(gBridgeList, [branch])}>
        <Workspace /><Spy />
    </TabsTestRoot>);
    fireEvent.change(screen.getByTestId('bridge-name'), { target: { value: 'Demo' } });
    fireEvent.click(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByTestId('option-SQLite'));
    fireEvent.change(screen.getByTestId('bridge-path'), { target: { value: created.path } });
    fireEvent.click(screen.getByText('Create'));
    act(() => tabs.open('bridge', detailFields('BRIDGE', other)));
    await act(async () => finish());
    expect(getBridge).toHaveBeenCalledTimes(1);
    expect(sList).toEqual([branch, created]);
    expect(boards[0]).toMatchObject({ code: other, savedCode: other });
});

test('브리지 목록을 읽는 동안 로그아웃하면 이전 목록을 적용하지 않는다', async () => {
    jest.clearAllMocks();
    let finish!: () => void;
    (genBridge as jest.Mock).mockResolvedValueOnce({ success: true, elapse: '' });
    (getBridge as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ success: true, data: [{ name: 'old', type: 'mqtt', path: '' }] });
    }));
    render(<TabsTestRoot initialBoards={[{ id: 'form', type: 'bridge', mode: 'create' }] as any}>
        <CreateBridge ownerTabId="form" /><Spy />
    </TabsTestRoot>);
    fireEvent.change(screen.getByTestId('bridge-name'), { target: { value: 'Old' } });
    await act(async () => { fireEvent.click(screen.getByText('Create')); });
    expect(getBridge).toHaveBeenCalledTimes(1);
    act(() => exitTabSession(SessionExitReason.Logout));
    await act(async () => finish());
    expect(sList).toEqual([]);
});
