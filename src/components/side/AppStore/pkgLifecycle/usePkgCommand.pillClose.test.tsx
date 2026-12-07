import { invalidateRequestSession } from '@/api/core/requestSession';
jest.mock('@/extensions/discovery', () => ({ discoverManagedPackages: jest.fn(async () => new Map()) }));
import { showPkgPlanNotice } from '../pkgPlanNotice';
// A SUCCESSFUL UNINSTALL TAKES THE PILL WITH IT (spec §2).
//
// The package view onto an uninstalled package is a dead end — its cgi-bin is
// gone, so the tree can only report "No hierarchy items" and every switch in it
// is disabled. The cleanup lives in this hook rather than on the Uninstall button
// because uninstall is reachable from BOTH the catalog card and the detail tab,
// and this callback is the single path they share.
//
// Everything below the hook is stubbed, exactly as in usePkgCommand.warnings —
// the subject is the two atom writes, not the lifecycle steps.

import { renderHook, act } from '@testing-library/react';
import { exitTabSession, SessionExitReason, useTabBoards, useSelectedTabId, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useRecoilValue, useSetRecoilState, type MutableSnapshot } from 'recoil';
import type { ReactNode } from 'react';
import { usePkgCommand, usePkgPlanRunner } from './usePkgCommand';
import { runInstall, runUninstall } from '.';
import { gActivePkgView, gOpenPkgViews, gPkgBusy } from '@/recoil/appStore';
import { useAppStoreTabs } from '../appTabs';
import { useOpenPkgView } from '../pkgViews';
import { buildCatalog } from '../catalog';
import { getFiles } from '@/api/repository/fileTree';
import { Toast } from '@/design-system/components';
import type { Plan, PlanStep } from '../pkgPlan';
import type { APP_INFO } from '@/api/repository/appStore';

/** What is under /public/: everything at 1.0.0, less what an uninstall took away. */
let mockInstalled: Record<string, string> = {};
jest.mock('./fsProbe', () => ({ listPublicDirs: jest.fn(async () => mockInstalled && new Set(Object.keys(mockInstalled))) }));
jest.mock('../catalog', () => ({
    buildCatalog: jest.fn(async () => ({ all: [], mode: 'online', hubError: undefined, lastSyncAt: 1, scanWarnings: [] })),
    installedIconOf: jest.fn(() => undefined),
}));
jest.mock('./stillAsPlanned', () => ({ stillAsPlanned: jest.fn(async () => ({ now: 'yes' })) }));
jest.mock('.', () => ({
    checkPkgHealth: jest.fn(async () => ({ reachable: false, running: false, status: 'unknown' })),
    readManifest: jest.fn(async (name: string) => (mockInstalled?.[name] === undefined ? null : { version: mockInstalled[name] })),
    runInstall: jest.fn(async () => ({ ok: true, log: '' })),
    runUpdate: jest.fn(async () => ({ ok: true, log: '' })),
    runUninstall: jest.fn(async ({ appName }: { appName: string }) => {
        delete mockInstalled[appName];
        return { ok: true, log: '' };
    }),
    runStart: jest.fn(async () => ({ ok: true, log: '' })),
    runStop: jest.fn(async () => ({ ok: true, log: '' })),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({
    getInstalledIcons: jest.fn(() => undefined),
    invalidateLocalArchiveCache: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/utils/fileTreeParser', () => ({ fileTreeParser: jest.fn(() => []) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }), isExperimentOn: () => true, EXPERIMENT_CHANGE_EVENT: 'experiment-change', LOCAL_STORAGE_EXPERIMENT_KEY: 'experimentMode' }));
jest.mock('@/design-system/theme', () => ({ ...jest.requireActual('@/design-system/theme'), checkThemeOwner: jest.fn(async () => undefined) }));
jest.mock('@/design-system/components', () => ({
    Toast: { warning: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const planOf = (step: PlanStep): Plan => ({ request: { kind: step.kind, name: step.name }, steps: [step], keeps: [], dependents: [] });
const uninstall = (name: string) => planOf({ name, kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] });

const renderCommand = (open: string[], active: string | null) => {
    const init = ({ set }: MutableSnapshot) => {
        set(gOpenPkgViews, open);
        set(gActivePkgView, active);
    };
    const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot initializeState={init}>{children}</TabsTestRoot>;
    return renderHook(
        () => ({
            run: usePkgPlanRunner(showPkgPlanNotice),
            command: usePkgCommand(showPkgPlanNotice),
            ...useAppStoreTabs(),
            boards: useTabBoards(),
            openView: useOpenPkgView(),
            busy: useRecoilValue(gPkgBusy),
            setBusy: useSetRecoilState(gPkgBusy),
            openViews: useRecoilValue(gOpenPkgViews),
            activeView: useRecoilValue(gActivePkgView),
            setOpen: useSetRecoilState(gOpenPkgViews),
        }),
        { wrapper }
    );
};

/** The refresh after a run is not part of the run: let it land. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(() => {
    jest.clearAllMocks();
    mockInstalled = { 'neo-pkg-a': '1.0.0', 'neo-pkg-b': '1.0.0', 'neo-pkg-zzz': '1.0.0', 'neo-pkg-theme-builder': '1.0.0' };
});

/** One call that does not end until it is told to. */
const held = (fn: unknown, value: unknown) => {
    let finish!: () => void;
    const started = new Promise<void>((notify) => {
        (fn as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {
            finish = () => resolve(value);
            notify();
        }));
    });
    return { started, finish: () => finish() };
};
const plan = (kind: PlanStep['kind'], name: string) => planOf({ name, kind, reason: 'requested', neededBy: [] } as unknown as PlanStep);

// issue #1602 — what a command still has to say after a logout is not the next login's.
test.each(['uninstall', 'files'])('a login made before the %s answer keeps its own tab, pill and busy mark', async (step) => {
    mockInstalled.demo = '1.0.0';
    const { result } = renderCommand(['demo'], 'demo');
    const { started, finish } = held(step === 'uninstall' ? runUninstall : getFiles, step === 'uninstall' ? { ok: true, log: '' } : { data: { children: [] } });
    let pending!: Promise<unknown>;
    await act(async () => {
        pending = result.current.run(plan('uninstall', 'demo'));
        await started;
    });
    (Toast.success as jest.Mock).mockClear(); // (at `files` the run itself was over, and said so)
    expect(result.current.busy.demo?.command).toBe('uninstall');
    act(() => exitTabSession(SessionExitReason.Logout));
    expect(result.current.busy.demo).toBeFalsy();
    act(() => {
        result.current.openAppViewTab('demo');
        result.current.openView('demo');
        result.current.setBusy({ demo: { command: 'start', owner: Symbol() } });
    });
    const next = result.current.boards;
    expect(next[1]).toMatchObject({ type: 'appView', code: { appName: 'demo' } });
    await act(async () => {
        finish();
        await pending;
    });
    await settle();
    expect(result.current.boards).toBe(next);
    expect(result.current.openViews).toEqual(['demo']);
    expect(result.current.activeView).toBe('demo');
    expect(result.current.busy).toMatchObject({ demo: { command: 'start' } });
    expect(Toast.success).not.toHaveBeenCalled();
});

test('a logout in the middle of a plan: the steps that are left are not run', async () => {
    const { result } = renderCommand([], null);
    const { started, finish } = held(runInstall, { ok: true, log: '' });
    const two: Plan = { ...plan('install', 'demo'), steps: ['lib', 'demo'].map((name) => ({ name, kind: 'install' }) as PlanStep) };
    let pending!: Promise<unknown>;
    await act(async () => {
        pending = result.current.run(two);
        await started;
    });
    act(() => exitTabSession(SessionExitReason.Logout));
    await act(async () => {
        finish();
        expect(await pending).toBeNull();
    });
    expect(runInstall).toHaveBeenCalledTimes(1);
});

const appNamed = (name: string) => ({ name, installed_frontend: false, github: {} }) as unknown as APP_INFO;

test.each<[string, string[]]>([
    ['opened during the install', []],
    ['of another package meanwhile, then of this one again', ['other']],
])('the detail tab %s says what was installed, and keeps what it was opened with', async (_, between) => {
    const { result } = renderCommand([], null);
    const { started, finish } = held(runInstall, { ok: true, log: '' });
    let pending!: Promise<unknown>;
    await act(async () => {
        pending = result.current.run(plan('install', 'demo'));
        await started;
    });
    act(() => {
        for (const name of between) result.current.openPkgDetailTab(appNamed(name), 'POSSIBLE');
        result.current.openPkgDetailTab({ ...appNamed('demo'), latest_version: '2.0.0' }, 'EXACT');
    });
    mockInstalled.demo = '1.0.0';
    await act(async () => {
        finish();
        await pending;
    });
    await settle();
    const detail = result.current.boards.find((board) => board.type === 'appStore')!;
    expect(detail.code).toMatchObject({ app: { name: 'demo', installed_frontend: true, installed_version: '1.0.0', latest_version: '2.0.0' }, status: 'EXACT' });
    expect(detail.savedCode).toEqual(detail.code);
});

test('the detail tab turned to another package during the install stays that package\'s', async () => {
    const { result } = renderCommand([], null);
    const other = appNamed('other');
    act(() => result.current.openPkgDetailTab(appNamed('demo'), 'POSSIBLE'));
    mockInstalled.demo = '1.0.0';
    await act(async () => {
        const pending = result.current.run(plan('install', 'demo'));
        result.current.openPkgDetailTab(other, 'POSSIBLE');
        await pending;
    });
    await settle();
    expect(result.current.boards.find((board) => board.type === 'appStore')!.code).toEqual({ app: other, status: 'POSSIBLE' });
});

test('uninstalling the package the panel is showing closes its pill and returns to the catalog', async () => {
    const { result } = renderCommand(['neo-pkg-a', 'neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        await result.current.run(uninstall('neo-pkg-b'));
    });
    await settle();

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBeNull();
});

test('uninstalling a package that is open in the BACKGROUND does not move the view', async () => {
    const { result } = renderCommand(['neo-pkg-a', 'neo-pkg-b'], 'neo-pkg-a');

    await act(async () => {
        await result.current.run(uninstall('neo-pkg-b'));
    });
    await settle();

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBe('neo-pkg-a');
});

test('uninstalling a package with no pill leaves the switcher untouched', async () => {
    const { result } = renderCommand(['neo-pkg-a'], 'neo-pkg-a');

    await act(async () => {
        await result.current.run(uninstall('neo-pkg-zzz'));
    });
    await settle();

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBe('neo-pkg-a');
});

test('uninstalling a package asks the page to look for the theme state\'s owner again (an uninstall cannot reach a browser\'s storage)', async () => {
    const { checkThemeOwner } = jest.requireMock('@/design-system/theme') as { checkThemeOwner: jest.Mock };
    checkThemeOwner.mockClear();
    const { result } = renderCommand([], null);

    await act(async () => {
        await result.current.run(uninstall('neo-pkg-theme-builder'));
    });
    await settle();

    expect(checkThemeOwner).toHaveBeenCalledWith('neo-pkg-theme-builder');
});

// A FAILED UNINSTALL LEAVES THE PACKAGE INSTALLED, so its view is still valid —
// closing the pill would hide a package the user still has and still has to deal
// with.
test('a failed uninstall keeps the pill open', async () => {
    (runUninstall as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'script exited 1', log: '' });
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        await result.current.run(uninstall('neo-pkg-b'));
    });
    await settle();

    expect(result.current.openViews).toEqual(['neo-pkg-b']);
    expect(result.current.activeView).toBe('neo-pkg-b');
});

// The other commands must not touch the switcher: stopping a package is not a
// reason to close the view you were using to stop it.
test.each(['start', 'stop', 'install', 'update'] as const)('%s leaves the pill alone', async (command) => {
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        if (command === 'start' || command === 'stop') await result.current.command({ name: 'neo-pkg-b' } as APP_INFO, command);
        else await result.current.run(planOf({ name: 'neo-pkg-b', kind: command, to: '1.1.0', origin: { from: 'hub', ref: 'v1.1.0' }, reason: 'requested', neededBy: [] }));
    });

    expect(result.current.openViews).toEqual(['neo-pkg-b']);
    expect(result.current.activeView).toBe('neo-pkg-b');
});

// Its files are gone all the same, so there is nothing left for the view to show.
test('an uninstall whose own script failed, but whose files are gone, closes the pill', async () => {
    (runUninstall as jest.Mock).mockImplementationOnce(async () => {
        delete mockInstalled['neo-pkg-b'];
        return { ok: false, reason: 'its uninstall script failed — boom (its files were removed)', log: '' };
    });
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');
    await act(async () => void (await result.current.run(uninstall('neo-pkg-b'))));
    await settle();
    expect(result.current.openViews).toEqual([]);
    expect(result.current.activeView).toBeNull();
});

// The window is done before the list has been read again, so the user may already be elsewhere.
test.each(['uninstall', 'list'])('the tab picked during the %s stays picked, with its draft', async (step) => {
    const base = { type: 'sql', name: 'draft.sql', path: '', savedCode: false, panels: [], range_bgn: '', range_end: '' };
    const draft: GBoardListType = { ...base, id: 'draft', code: 'select 42' };
    const view = { ...base, id: 'view', type: 'appView', code: { appName: 'neo-pkg-b' } };
    const neighbor = { ...base, id: 'neighbor', code: 'select 1' };
    const { result } = renderHook(() => ({ run: usePkgPlanRunner(showPkgPlanNotice), select: useTabRuntimeCommands().selectTab, boards: useTabBoards(), selected: useSelectedTabId() }), {
        wrapper: ({ children }: { children: ReactNode }) => (
            <TabsTestRoot initialBoards={[view, neighbor, draft]} initialSelectedTab={view.id}>
                {children}
            </TabsTestRoot>
        ),
    });
    const { started, finish } = held(step === 'uninstall' ? runUninstall : buildCatalog, step === 'uninstall' ? { ok: true, log: '' } : { all: [], mode: 'online', scanWarnings: [] });
    let pending!: Promise<unknown>;
    await act(async () => {
        pending = result.current.run(uninstall('neo-pkg-b'));
        await started;
    });
    act(() => result.current.select(draft.id));
    await act(async () => {
        delete mockInstalled['neo-pkg-b'];
        finish();
        await pending;
    });
    await settle();
    expect(result.current.selected).toBe(draft.id);
    expect(result.current.boards).toEqual([neighbor, draft]);
    expect(result.current.boards[1]).toBe(draft);
});

test('an account change during the file tree read preserves the new account’s package view', async () => {
    (getFiles as jest.Mock).mockImplementationOnce(async () => {
        invalidateRequestSession();
        return { data: { children: [] } };
    });
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');
    await act(async () => { await result.current.run(uninstall('neo-pkg-b')); });
    expect(result.current.openViews).toEqual(['neo-pkg-b']);
    expect(result.current.activeView).toBe('neo-pkg-b');
});
