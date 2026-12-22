// A theme package has no service: its card shows no Start/Stop switch (it is chosen in
// Settings → Theme, per browser). Any other installed package keeps the switch.

import { act, fireEvent, render, screen } from '@testing-library/react';
import toast, { Toaster } from 'react-hot-toast';
import i18n from '@/i18n';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { AppItem } from './item';
import type { PkgCommandNotice } from './pkgLifecycle/usePkgCommand';
import { gCatalogStatus, gPkgHealth, gServerVersion } from '@/recoil/appStore';

jest.mock('@/api/repository/appStore', () => ({}));
jest.mock('@/hooks/useExperiment', () => ({
    useExperiment: () => ({ getExperiment: () => false }),
}));
const mockCommand = jest.fn();
jest.mock('./pkgLifecycle/usePkgCommand', () => ({
    ...jest.requireActual('./pkgLifecycle/usePkgCommand'),
    usePkgCommand: (notify: (notice: PkgCommandNotice) => void) => (app: { name: string }, command: 'start' | 'stop') =>
        notify({ ...mockCommand(command), name: app.name, command }),
}));
jest.mock('@/utils', () => ({
    ...jest.requireActual('@/utils'),
    isCurUserEqualAdmin: jest.fn(() => true),
}));

const renderItem = (app: any, running = false) => {
    const init = ({ set }: MutableSnapshot) => {
        set(gServerVersion, '8.7.2');
        set(gPkgHealth, { [app.name]: { reachable: true, running } });
        set(gCatalogStatus, { mode: 'offline' });
    };
    return render(
        <RecoilRoot initializeState={init}>
            <AppItem pItem={app} onPlan={jest.fn()} />
        </RecoilRoot>
    );
};

const installed = (extra: object) => ({
    name: 'neo-pkg-x',
    github: { organization: 'machbase', description: 'x' },
    installed_frontend: true,
    installed_version: '1.0.0',
    versions: [{ version: '1.0.0', minServer: '8.0.0', origin: { from: 'local', ref: '1.0.0' } }],
    ...extra,
});

test('an installed theme package: no run switch', () => {
    renderItem(installed({ name: 'neo-pkg-theme-light', installed_theme: true }));
    expect(screen.queryByTitle(/^(Start|Stop)$/)).toBeNull();
});

test('any other installed package keeps its run switch', () => {
    renderItem(installed({}));
    expect(screen.getByTitle('Start')).toBeInTheDocument();
});

describe('a visible service notification follows the current language', () => {
    const matchMedia = window.matchMedia;
    beforeAll(() => { window.matchMedia = jest.fn().mockReturnValue({ matches: false }); });
    afterAll(() => { window.matchMedia = matchMedia; });
    afterEach(async () => {
        act(() => { toast.remove(); });
        await act(async () => { await i18n.changeLanguage('en'); });
        mockCommand.mockReset();
    });

    const reason = 'SERVER DENIED /public/Media {{name}}';
    test.each([
        ['Start', 'success', 'neo-pkg-x 시작 완료', 'neo-pkg-xを起動しました'],
        ['Stop', 'success', 'neo-pkg-x 중지 완료', 'neo-pkg-xを停止しました'],
        ['Start', 'failure', 'neo-pkg-x 시작 실패: ' + reason, 'neo-pkg-xの起動に失敗しました：' + reason],
        ['Stop', 'failure', 'neo-pkg-x 중지 실패: ' + reason, 'neo-pkg-xの停止に失敗しました：' + reason],
    ])('%s %s changes in place without running the command again', async (button, kind, ko, ja) => {
        mockCommand.mockReturnValue(kind === 'failure' ? { kind, reason } : { kind });
        renderItem(installed({}), button === 'Stop');
        render(<Toaster />);
        fireEvent.click(screen.getByTitle(button));
        const notice = screen.getByRole('status');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(notice.textContent).toBe(ko);
        await act(async () => { await i18n.changeLanguage('ja'); });
        expect(screen.getByRole('status')).toBe(notice);
        expect(notice.textContent).toBe(ja);
        expect(mockCommand.mock.calls).toEqual([[button.toLowerCase()]]);
    });
});
