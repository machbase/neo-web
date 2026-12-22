// issue #1570 F-144 — after Create succeeds the tab must move to the new timer's detail (the
// filled form used to stay and a second click created a duplicate), and Create must not send
// a second `timer.add` while the first is still in flight.

import { render, screen, fireEvent, act } from '@testing-library/react';
import { detailFields, exitTabSession, SessionExitReason, useManagementTabs, useTabBoards, useTabListItem, useActiveTimer } from '@/features/tabs/runtime';
import { useRecoilValue } from 'recoil';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTranslation } from 'react-i18next';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { Timer } from './index';
import i18n from '@/i18n';
import en from '@/i18n/locales/en.json';
import { genTimer, getTimer } from '@/api/repository/timer';
import { gTimerList } from '@/recoil/recoil';

jest.mock('@/api/repository/timer', () => ({
    ...jest.requireActual('@/api/repository/timer'),
    genTimer: jest.fn(),
    getTimer: jest.fn(),
    getTimerItem: jest.fn(),
    modTimer: jest.fn(),
    delTimer: jest.fn(),
}));
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn(async () => ({ success: true, data: { children: [] } })) }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

const CREATED: any = { id: 42, name: 'nightly', type: 'TIMER', state: 'STOP', task: '/a.tql', schedule: '@every 1h', autoStart: false };

// the tab body re-reads its code from the board list, as MainContent does
const Host = () => {
    const [board] = useTabBoards();
    const item = useTabListItem(board.id, 'tabBar')!;
    const { t } = useTranslation();
    return (
        <>
            <output data-testid="timer-title" data-key={item.titleKey}>{localizeTabTitle(item, t)}</output>
            <Timer ownerTabId={board.id} mode={board.mode} pCode={board.code} />
        </>
    );
};

const renderCreate = () =>
    render(
        <TabsTestRoot
            initialBoards={[{ id: 'board-1', type: 'timer', mode: 'create', name: 'TIMER: create', code: undefined, savedCode: false, path: '' }] as any}
            initializeState={({ set }) => set(gTimerList, [])}
        >
            <Host />
        </TabsTestRoot>
    );

const fill = () => {
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'nightly' } });
    fireEvent.change(screen.getByTestId('timer-schedule'), { target: { value: '@every 1h' } });
    fireEvent.change(screen.getByTestId('timer-path'), { target: { value: '/a.tql' } });
};

beforeEach(() => {
    jest.clearAllMocks();
    (getTimer as jest.Mock).mockResolvedValue({ success: true, data: [CREATED] });
});

test('로그아웃 뒤 도착한 타이머 생성 응답은 새 목록을 요청하지 않는다', async () => {
    (genTimer as jest.Mock).mockResolvedValueOnce({ success: true, id: CREATED.id });
    renderCreate();
    fill();
    await act(async () => {
        fireEvent.click(screen.getByTestId('timer-create-submit'));
        exitTabSession(SessionExitReason.Logout);
    });
    expect(genTimer).toHaveBeenCalledTimes(1);
    expect(getTimer).not.toHaveBeenCalled();
});

test.each([
    { ...CREATED, id: 0, name: 'other' },
    { ...CREATED, id: 7, name: 'create', task: '/b.tql', schedule: '@every 5m' },
])('타이머 생성 중 $name 항목을 열면 목록만 새로 읽고 선택을 유지한다', async (other) => {
    let finish!: () => void;
    (genTimer as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ success: true, reason: 'success', elapse: '', id: CREATED.id });
    }));
    (getTimer as jest.Mock).mockResolvedValueOnce({ success: true, data: [other, CREATED] });
    let tabs!: ReturnType<typeof useManagementTabs>, list!: unknown;
    let active: ReturnType<typeof useActiveTimer>, board!: ReturnType<typeof useTabBoards>[number];
    function Workspace() {
        tabs = useManagementTabs();
        list = useRecoilValue(gTimerList);
        active = useActiveTimer();
        [board] = useTabBoards();
        return <Host />;
    }
    render(<TabsTestRoot initialBoards={[{ id: 'form', type: 'timer', mode: 'create' }] as any}>
        <Workspace />
    </TabsTestRoot>);
    fill();
    fireEvent.click(screen.getByTestId('timer-create-submit'));
    act(() => tabs.open('timer', detailFields('TIMER', other)));
    await act(async () => finish());
    expect(getTimer).toHaveBeenCalledTimes(1);
    expect(list).toEqual([other, CREATED]);
    expect(screen.getByText(other.name)).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(active).toBe(other.id);
        expect(board).toMatchObject({ mode: 'detail', code: other, savedCode: other });
        expect(screen.getByTestId('timer-title')).toHaveAttribute('data-key', 'tabs.timer.detail');
        expect(screen.getByTestId('timer-title')).toHaveTextContent('타이머: ' + other.name);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('타이머 생성이 완료돼도 대기 중인 다른 타이머 조회를 취소하지 않고 중복 생성도 막는다', async () => {
    const target: any = { ...CREATED, id: 7, name: 'group-target' };
    let finishCreate!: () => void;
    let finishLoad!: () => void;
    (genTimer as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finishCreate = () => resolve({ success: true, reason: 'success', elapse: '', id: CREATED.id });
    }));
    (getTimer as jest.Mock).mockResolvedValueOnce({ success: true, data: [target, CREATED] });
    let tabs!: ReturnType<typeof useManagementTabs>, list!: unknown;
    function Workspace() {
        tabs = useManagementTabs();
        list = useRecoilValue(gTimerList);
        return <Host />;
    }
    render(<TabsTestRoot initialBoards={[{ id: 'form', type: 'timer', mode: 'create' }] as any}>
        <Workspace />
    </TabsTestRoot>);
    fill();
    fireEvent.click(screen.getByTestId('timer-create-submit'));
    const loading = tabs.load('timer', () => new Promise(resolve => {
        finishLoad = () => resolve(detailFields('TIMER', target));
    }));
    await act(async () => finishCreate());
    expect(list).toEqual([target, CREATED]);
    expect(screen.getByText('nightly')).toBeInTheDocument();
    expect(screen.queryByTestId('timer-create-submit')).not.toBeInTheDocument();
    await act(async () => {
        finishLoad();
        await loading;
    });
    expect(screen.getByText('group-target')).toBeInTheDocument();
    expect(genTimer).toHaveBeenCalledTimes(1);
});

test('타이머 생성 중 대기하던 조회가 결과 없이 끝나면 생성된 타이머 상세를 유지한다', async () => {
    let finishCreate!: () => void;
    let finishLoad!: () => void;
    (genTimer as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finishCreate = () => resolve({ success: true, reason: 'success', elapse: '', id: CREATED.id });
    }));
    (getTimer as jest.Mock).mockResolvedValueOnce({ success: true, data: [CREATED] });
    let tabs!: ReturnType<typeof useManagementTabs>;
    function Workspace() {
        tabs = useManagementTabs();
        return <Host />;
    }
    render(<TabsTestRoot initialBoards={[{ id: 'form', type: 'timer', mode: 'create' }] as any}>
        <Workspace />
    </TabsTestRoot>);
    fill();
    fireEvent.click(screen.getByTestId('timer-create-submit'));
    const loading = tabs.load('timer', () => new Promise(resolve => {
        finishLoad = () => resolve(undefined);
    }));
    await act(async () => finishCreate());
    await act(async () => {
        finishLoad();
        await loading;
    });
    expect(screen.getByText('nightly')).toBeInTheDocument();
    expect(screen.queryByTestId('timer-create-submit')).not.toBeInTheDocument();
});

test('a successful create opens the created timer', async () => {
    (genTimer as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', id: 42 });
    renderCreate();
    fill();
    await act(async () => {
        fireEvent.click(screen.getByTestId('timer-create-submit'));
    });

    expect(screen.queryByTestId('timer-create-submit')).not.toBeInTheDocument();
    expect(screen.getByText('nightly')).toBeInTheDocument();
    expect(screen.getByTestId('timer-title')).toHaveAttribute('data-key', 'tabs.timer.detail');
    expect(genTimer).toHaveBeenCalledWith(expect.objectContaining({ continueOnError: true }), 'nightly');
});

test('clicking Create three times while the request is pending sends one request', async () => {
    let resolve: (v: any) => void = () => {};
    (genTimer as jest.Mock).mockImplementation(() => new Promise((r) => (resolve = r)));
    renderCreate();
    fill();
    const sButton = screen.getByTestId('timer-create-submit');
    fireEvent.click(sButton);
    fireEvent.click(sButton);
    fireEvent.click(sButton);
    await act(async () => {
        resolve({ success: true, reason: 'success', elapse: '', id: 42 });
    });

    expect(genTimer).toHaveBeenCalledTimes(1);
});

test('a rejected create keeps the form and its message', async () => {
    (genTimer as jest.Mock).mockResolvedValue({ success: false, reason: 'invalid schedule', elapse: '' });
    (getTimer as jest.Mock).mockResolvedValue({ success: true, data: [] });
    renderCreate();
    fill();
    await act(async () => {
        fireEvent.click(screen.getByTestId('timer-create-submit'));
    });

    expect(screen.getByTestId('timer-create-submit')).toBeInTheDocument();
    expect(screen.getByText('invalid schedule')).toBeInTheDocument();
});

test('create defaults to continue-on-error and can disable it', async () => {
    (genTimer as jest.Mock).mockResolvedValue({ success: false, reason: 'test' });
    (getTimer as jest.Mock).mockResolvedValue({ success: true, data: [] });
    renderCreate();
    fill();
    const option = screen.getByRole('checkbox', { name: en['timer-ui']['continue-on-error'].description });
    expect(option).toBeChecked();
    fireEvent.click(option);
    await act(async () => fireEvent.click(screen.getByTestId('timer-create-submit')));
    expect(genTimer).toHaveBeenCalledWith(expect.objectContaining({ continueOnError: false }), 'nightly');
});

test('create and detail describe continue-on-error with the same text', async () => {
    renderCreate();
    expect(screen.getByRole('checkbox', { name: en['timer-ui']['continue-on-error'].description })).toBeInTheDocument();
    const sTimer: any = { id: 7, name: 'nightly', type: 'TIMER', state: 'STOP', task: '/a.tql', schedule: '@every 1h', autoStart: false, continueOnError: true };
    render(
        <TabsTestRoot
            initialBoards={[{ id: 'board-2', type: 'timer', mode: 'detail', code: sTimer, savedCode: sTimer }] as any}
            initializeState={({ set }) => set(gTimerList, [sTimer])}
        >
            <Timer ownerTabId="board-2" pCode={sTimer} />
        </TabsTestRoot>
    );
    expect(screen.getAllByRole('checkbox', { name: en['timer-ui']['continue-on-error'].description })).toHaveLength(2);
});

test('keeps the create title when the refreshed list omits the new timer', async () => {
    (genTimer as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', id: 99 });
    (getTimer as jest.Mock).mockResolvedValue({ success: true, data: [], reason: 'success', elapse: '' });
    renderCreate();
    fill();
    await act(async () => { fireEvent.click(screen.getByTestId('timer-create-submit')); });

    expect(screen.getByTestId('timer-title')).toHaveAttribute('data-key', 'tabs.timer.create');
    expect(screen.getByTestId('timer-schedule')).toHaveValue('@every 1h');
});
