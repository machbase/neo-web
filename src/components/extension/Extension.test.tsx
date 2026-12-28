import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { getLogin } from '@/api/repository/login';
import { fetchPkgHubList, PKG_HUB_ALL_URL, PKG_HUB_URL } from '@/api/repository/appStore';
import { GlobalChecker } from '@/components/GlobalChecker';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { LOCAL_STORAGE_EXPERIMENT_KEY, storeExperiment } from '@/hooks/useExperiment';
import { createNewBoardTab } from '../mainContent/tabCloseUtils';
import i18n from '@/i18n';
import WorkspaceNav from '../workspaceNav/WorkspaceNav';

jest.mock('@/context/WebSocketContext', () => ({ useWebSocket: () => ({ disconnectWebSocket: jest.fn() }) }));
jest.mock('@/api/repository/login', () => ({ ...jest.requireActual('@/api/repository/login'), getLogin: jest.fn() }));

test.each([false, true])('a cached experiment flag cannot expose language settings before the login check returns %s', async enabled => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    localStorage.setItem(LOCAL_STORAGE_EXPERIMENT_KEY, 'true');
    const panel = (checked: boolean) => (
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TabsTestRoot>
                <WorkspaceNav pMini={false} pSetMini={jest.fn()} pTabList={[]} pOpenSideBar={jest.fn()} pCloseSideBar={jest.fn()} pIsSidebar pSetEula={jest.fn()} pLoginChecked={checked} />
            </TabsTestRoot>
        </MemoryRouter>
    );
    const { rerender } = render(panel(false));
    fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
    expect(screen.getByText('Change password')).toBeVisible();
    expect(screen.queryByTestId('settings-language')).toBeNull();
    expect(localStorage.getItem(LOCAL_STORAGE_EXPERIMENT_KEY)).toBe('true');

    act(() => storeExperiment(enabled));
    rerender(panel(true));
    expect(screen.getByText('Change password')).toBeVisible();
    if (enabled) expect(screen.getByTestId('settings-language')).toBeVisible();
    else expect(screen.queryByTestId('settings-language')).toBeNull();
});

test('only experiment mode offers language settings and turning it off closes just the language tools', async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    const draft = { ...createNewBoardTab('draft'), type: 'sql', name: 'test.sql', code: 'SELECT 42', savedCode: '' };
    const state = jest.fn();
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <TabsTestRoot initialBoards={[draft]}>
            <WorkspaceNav pMini={false} pSetMini={jest.fn()} pTabList={[]} pOpenSideBar={jest.fn()} pCloseSideBar={jest.fn()} pIsSidebar pSetEula={jest.fn()} pLoginChecked />
            <TabsStateObserver onChange={state} />
        </TabsTestRoot>
    </MemoryRouter>);
    const settings = () => fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
    settings();
    expect(screen.getByText('Change password')).toBeVisible();
    expect(screen.queryByTestId('settings-language')).toBeNull();
    act(() => storeExperiment(true));
    fireEvent.click(screen.getByTestId('settings-language'));
    fireEvent.click(screen.getByText('Open in tab'));
    expect(state.mock.lastCall?.[0].boards.map((tab: typeof draft) => tab.type)).toEqual(['sql', 'language']);
    settings();
    fireEvent.click(screen.getByTestId('settings-language'));
    expect(screen.getByTestId('language-modal')).toBeVisible();
    localStorage.setItem(LOCAL_STORAGE_EXPERIMENT_KEY, 'false');
    fireEvent(window, new StorageEvent('storage', { key: LOCAL_STORAGE_EXPERIMENT_KEY, storageArea: localStorage }));
    expect(screen.queryByTestId('language-modal')).toBeNull();
    expect(state.mock.lastCall?.[0].boards).toMatchObject([{ id: draft.id, code: draft.code, savedCode: '' }]);
    settings();
    expect(screen.getByText('Change password')).toBeVisible();
    expect(screen.queryByTestId('settings-language')).toBeNull();
    act(() => storeExperiment(true));
    expect(screen.getByTestId('settings-language')).toBeVisible();
    expect(screen.queryByTestId('language-modal')).toBeNull();
});

test.each([false, true])('a delayed poll cannot undo the App Store check that set experiment mode to %s', async enabled => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    storeExperiment(!enabled);
    const draft = { ...createNewBoardTab('draft'), type: 'sql', name: 'test.sql', code: 'SELECT 42', savedCode: '' };
    const state = jest.fn();
    const check = getLogin as jest.Mock;
    const answer = (experimentMode: boolean) => ({ success: true, reason: 'success', licenseStatus: 'VALID', experimentMode });
    let release!: () => void;
    check.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(answer(!enabled)); }))
        .mockResolvedValueOnce(answer(enabled));
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] });
    jest.useFakeTimers();
    try {
        render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TabsTestRoot initialBoards={[draft]}>
                <GlobalChecker />
                <WorkspaceNav pMini={false} pSetMini={jest.fn()} pTabList={[]} pOpenSideBar={jest.fn()} pCloseSideBar={jest.fn()} pIsSidebar pSetEula={jest.fn()} pLoginChecked />
                <TabsStateObserver onChange={state} />
            </TabsTestRoot>
        </MemoryRouter>);
        await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
        expect(check).toHaveBeenCalledTimes(1);
        await act(async () => { await fetchPkgHubList(); });
        expect(global.fetch).toHaveBeenCalledWith(enabled ? PKG_HUB_ALL_URL : PKG_HUB_URL, expect.anything());
        fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
        if (enabled) {
            fireEvent.click(screen.getByTestId('settings-language'));
            fireEvent.click(screen.getByText('Open in tab'));
        } else {
            expect(screen.queryByTestId('settings-language')).toBeNull();
        }
        await act(async () => { release(); });
        if (!enabled) expect(screen.queryByTestId('settings-language')).toBeNull();
        expect(state.mock.lastCall?.[0].boards).toMatchObject([
            { id: draft.id, code: draft.code, savedCode: '' },
            ...(enabled ? [{ type: 'language' }] : []),
        ]);
        expect(localStorage.getItem(LOCAL_STORAGE_EXPERIMENT_KEY)).toBe(String(enabled));
    } finally {
        jest.useRealTimers();
        global.fetch = originalFetch;
        check.mockReset();
    }
});

test.each([false, true])('only a successful check disabling experiment mode closes language settings (storage full: %s)', async full => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    storeExperiment(true);
    const draft = { ...createNewBoardTab('draft'), type: 'sql', name: 'test.sql', code: 'SELECT 42', savedCode: '' };
    const state = jest.fn();
    const check = getLogin as jest.Mock;
    const ok = { success: true, reason: 'success', licenseStatus: 'VALID', eulaRequired: false };
    check.mockResolvedValueOnce({ status: 503, data: { success: false, reason: 'Service unavailable' } })
        .mockResolvedValueOnce(new Error('Network Error'))
        .mockRejectedValueOnce(new Error('canceled'))
        .mockResolvedValueOnce({ ...ok, experimentMode: true })
        .mockResolvedValueOnce({ ...ok, experimentMode: false });

    jest.useFakeTimers();
    try {
        render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TabsTestRoot initialBoards={[draft]}>
                <GlobalChecker />
                <WorkspaceNav pMini={false} pSetMini={jest.fn()} pTabList={[]} pOpenSideBar={jest.fn()} pCloseSideBar={jest.fn()} pIsSidebar pSetEula={jest.fn()} pLoginChecked />
                <TabsStateObserver onChange={state} />
            </TabsTestRoot>
        </MemoryRouter>);
        const openSettings = () => {
            fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
            fireEvent.click(screen.getByTestId('settings-language'));
        };
        openSettings();
        fireEvent.click(screen.getByText('Open in tab'));
        openSettings();
        const modal = screen.getByTestId('language-modal');
        const poll = () => act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
        for (let i = 0; i < 4; i++) {
            await poll();
            expect(modal).toBeVisible();
            expect(state.mock.lastCall?.[0].boards).toMatchObject([{ code: 'SELECT 42' }, { type: 'language' }]);
        }
        const write = jest.spyOn(Storage.prototype, 'setItem');
        try {
            if (full) write.mockImplementationOnce(() => { throw new DOMException('Storage full', 'QuotaExceededError'); });
            await poll();
            expect(write).toHaveBeenCalledWith(LOCAL_STORAGE_EXPERIMENT_KEY, 'false');
        } finally {
            write.mockRestore();
        }
        expect(check).toHaveBeenCalledTimes(5);
        expect(screen.queryByTestId('language-modal')).toBeNull();
        expect(state.mock.lastCall?.[0].boards).toMatchObject([{ id: draft.id, code: 'SELECT 42', savedCode: '' }]);
        fireEvent.click(screen.getByTestId('gnb-item-SETTINGS'));
        expect(screen.getByText('Change password')).toBeVisible();
        expect(screen.queryByTestId('settings-language')).toBeNull();
    } finally {
        jest.useRealTimers();
        check.mockReset();
    }
});
