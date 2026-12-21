// Two shell paths used to fail without a word:
//
//   1. "Make a copy" — `handleCreateShell` had an `else` that only did `setActiveShellName(undefined)`,
//      so a rejected copy looked exactly like a dead button.
//   2. create → icon/theme follow-up — `createShell` calls `shell.add` and then a separate
//      `shell.update` for icon/theme. On update failure the code deliberately kept going (the shell
//      DOES exist), but said nothing, so the icon the user picked silently vanished.
//
// Both are asserted here, plus the shellRpcEnvelope quirk that makes them easy to get wrong: it
// leaves top-level `reason` UNSET on error, so the message only exists under data.reason /
// statusText. Every failure mock below uses that real shape on purpose.

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import i18n from '@/i18n';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { detailFields, exitTabSession, SessionExitReason, useManagementTabs, useTabBoards, useTabMetaById } from '@/features/tabs/runtime';
import { useRecoilValue } from 'recoil';
import { ShellManage } from './index';
import { addShell, copyShell, postShell } from '@/api/repository/api';
import { getLogin } from '@/api/repository/login';
import { Toast } from '@/design-system/components';
import { gShellList } from '@/recoil/recoil';

jest.mock('@/api/repository/api', () => ({
    addShell: jest.fn(),
    copyShell: jest.fn(),
    postShell: jest.fn(),
    removeShell: jest.fn(),
}));
jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

/** the failure envelope `shellRpcEnvelope` actually produces — no top-level `reason` */
const shellErr = (aMsg: string) => ({ success: false, elapse: '', statusText: aMsg, data: { reason: aMsg } });

const SHELL: any = {
    id: 'SHELL-1',
    type: 'term',
    label: 'my-shell',
    command: '/bin/neo shell',
    icon: 'console',
    theme: 'default',
    attributes: [{ removable: true }, { cloneable: true }, { editable: true }],
};

const renderShell = (aCode: any = SHELL) =>
    render(
        <TabsTestRoot
            // `as any`: GBoardListType also demands dashboard-only fields no shell board carries
            initialBoards={[{ id: 'board-1', type: 'shell-manage', mode: aCode.id == null ? 'create' : 'detail', name: 'SHELL: my-shell', code: aCode, savedCode: aCode, path: '' }] as any}
            initializeState={({ set }) => set(gShellList, [SHELL])}
        >
            <ShellManage ownerTabId="board-1" pCode={aCode} />
        </TabsTestRoot>
    );

const clickButton = async (aText: string) => {
    await act(async () => {
        fireEvent.click(screen.getByText(aText));
    });
};

beforeEach(() => {
    jest.clearAllMocks();
    (getLogin as jest.Mock).mockReset().mockResolvedValue({ success: true, shells: [SHELL] });
});

test('셸 생성 중 로그아웃하면 아이콘과 테마를 다음 로그인에서 저장하지 않는다', async () => {
    (addShell as jest.Mock).mockResolvedValueOnce({ success: true, data: 'shell-2', elapse: '' });
    renderShell({ ...SHELL, id: undefined, theme: 'indigo' });
    await act(async () => {
        fireEvent.click(screen.getByTestId('shell-create-submit'));
        exitTabSession(SessionExitReason.Logout);
    });
    expect(addShell).toHaveBeenCalledTimes(1);
    expect(getLogin).not.toHaveBeenCalled();
    expect(postShell).not.toHaveBeenCalled();
});

test('다른 셸을 편집하는 동안에도 새 셸의 아이콘과 테마를 저장하고 목록을 갱신한다', async () => {
    const draft = { label: 'first', command: '/bin/bash', icon: 'console-network-outline', theme: 'indigo' };
    const created = { ...SHELL, id: 'shell-2', label: draft.label, command: draft.command };
    const styled = { ...created, ...draft };
    let finish!: () => void;
    (addShell as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ success: true, data: 'SHELL-2', elapse: '' });
    }));
    (getLogin as jest.Mock)
        .mockResolvedValueOnce({ success: true, shells: [SHELL, created] })
        .mockResolvedValueOnce({ success: true, shells: [SHELL, styled] });
    (postShell as jest.Mock).mockResolvedValue({ success: true, elapse: '', data: {} });
    let tabs!: ReturnType<typeof useManagementTabs>, list!: unknown, board!: ReturnType<typeof useTabBoards>[number];
    function Host() {
        tabs = useManagementTabs();
        list = useRecoilValue(gShellList);
        board = useTabBoards()[0];
        const meta = useTabMetaById(board.id);
        return <ShellManage key={meta?.remountRevision} ownerTabId={board.id} mode={board.mode} pCode={board.code} />;
    }
    render(<TabsTestRoot initialBoards={[{ id: 'shell', type: 'shell-manage', mode: 'create', code: draft }] as any}>
        <Host />
    </TabsTestRoot>);
    fireEvent.click(screen.getByTestId('shell-create-submit'));
    expect(addShell).toHaveBeenCalledWith(draft.label, draft.command);
    act(() => tabs.open('shell-manage', detailFields('SHELL', SHELL)));
    fireEvent.change(screen.getByTestId('shell-command'), { target: { value: '/bin/newer' } });
    await act(async () => finish());
    expect(postShell).toHaveBeenCalledTimes(1);
    expect(postShell).toHaveBeenCalledWith(styled);
    expect(list).toEqual([SHELL, styled]);
    expect(board.code).toEqual({ ...SHELL, command: '/bin/newer' });
    expect(board.savedCode).toEqual(SHELL);
    expect(screen.getByTestId('shell-command')).toHaveValue('/bin/newer');
});

describe('Shell copy failure', () => {
    it('tells the user when the copy is rejected', async () => {
        (copyShell as jest.Mock).mockResolvedValue(shellErr('shell is not cloneable'));

        renderShell();
        await clickButton('Make a copy');

        await waitFor(() => expect(Toast.error).toHaveBeenCalled());
        // proves the message survived the missing top-level `reason`
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('shell is not cloneable');
    });

    it('confirms a successful copy', async () => {
        (copyShell as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', data: { ...SHELL, id: 'shell-2', label: 'my-shell copy' } });

        renderShell();
        await clickButton('Make a copy');

        await waitFor(() => expect(Toast.success).toHaveBeenCalled());
        expect(Toast.error).not.toHaveBeenCalled();
    });
});

describe('Shell create with a failing icon/theme follow-up', () => {
    // create mode = a code object with no `id`
    const CREATE_TEMPLATE: any = { label: 'new-shell', command: '/bin/neo shell', theme: 'default', icon: 'console-network-outline' };

    it('warns that the shell exists but its icon/theme were dropped', async () => {
        (addShell as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', data: 'SHELL-2' });
        (getLogin as jest.Mock).mockResolvedValue({ success: true, shells: [SHELL, { ...SHELL, id: 'SHELL-2', label: 'new-shell' }] });
        (postShell as jest.Mock).mockResolvedValue(shellErr('icon not recognized'));

        renderShell(CREATE_TEMPLATE);
        await clickButton('Create');

        await waitFor(() => expect(Toast.warning).toHaveBeenCalled());
        const sMsg = (Toast.warning as jest.Mock).mock.calls[0][0];
        expect(sMsg).toContain('icon not recognized');
        // the shell itself WAS created — the message must not read as a failed create
        expect(sMsg).toMatch(/created/i);
        // and the warning replaces the success toast rather than stacking on top of it
        expect(Toast.success).not.toHaveBeenCalled();
    });

    it('reports a plain success when the follow-up lands', async () => {
        (addShell as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', data: 'SHELL-2' });
        (getLogin as jest.Mock).mockResolvedValue({ success: true, shells: [SHELL, { ...SHELL, id: 'SHELL-2', label: 'new-shell' }] });
        (postShell as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', data: {} });

        renderShell(CREATE_TEMPLATE);
        await clickButton('Create');

        await waitFor(() => expect(Toast.success).toHaveBeenCalled());
        expect(Toast.warning).not.toHaveBeenCalled();
    });
});

test('translates shell theme choices while retaining the original stored values', async () => {
    const draft = { label: '', command: '/bin/bash', icon: 'console', theme: 'default' };
    const initial = {
        id: 'draft', type: 'shell-manage', path: '', panels: [], range_bgn: '', range_end: '',
        ...detailFields('SHELL'), code: draft,
    };
    let board!: ReturnType<typeof useTabBoards>[number];
    function Host() {
        [board] = useTabBoards();
        return <ShellManage ownerTabId={board.id} mode={board.mode} pCode={board.code} />;
    }
    render(<TabsTestRoot initialBoards={[initial]}><Host /></TabsTestRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByText('기본'));
        fireEvent.click(screen.getByText('어두운색'));
        expect(board.code).toEqual({ ...draft, theme: 'dark' });
        expect(draft).toEqual({ label: '', command: '/bin/bash', icon: 'console', theme: 'default' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps shell name, command, and server error unchanged in Korean', async () => {
    (postShell as jest.Mock).mockResolvedValue(shellErr('MACHCLI-ERR-2025'));
    renderShell();
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        expect(screen.getAllByText('이름').length).toBeGreaterThan(0);
        expect(screen.getByTestId('shell-name')).toHaveValue('my-shell');
        expect(screen.getByTestId('shell-command')).toHaveValue('/bin/neo shell');
        await clickButton('저장');
        expect(postShell).toHaveBeenCalledWith(expect.objectContaining({ label: 'my-shell', command: '/bin/neo shell' }));
        expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates local shell validation on language change without submitting', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        renderShell({ label: '', command: '/bin/neo shell', theme: 'default', icon: '' });
        await clickButton('만들기');
        expect(screen.getByText('이름을 입력하세요')).toBeInTheDocument();
        expect(addShell).not.toHaveBeenCalled();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('name is required')).toBeInTheDocument();
        expect(addShell).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
