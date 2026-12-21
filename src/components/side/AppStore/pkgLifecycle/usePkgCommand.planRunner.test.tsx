// issue #1587 — the plan runner: steps in plan order, dependencies first; a failure
// stops the run and undoes nothing; the progress bar hears every phase; the panel is
// rebuilt once, at the end. The lifecycle flows below the hook are stubbed.

import { renderHook, act } from '@testing-library/react';
import { RecoilRoot, useRecoilValue } from 'recoil';
import type { ReactNode } from 'react';
import { usePkgPlanRunner } from './usePkgCommand';
import { buildCatalog } from '../catalog';
import { runInstall, runUpdate } from '.';
import { gCatalogStatus, gPkgBusy } from '@/recoil/appStore';
import { Toast } from '@/design-system/components';
import { segmentsOf, type StepProgress } from './runProgress';
import type { Plan } from '../pkgPlan';

jest.mock('../catalog', () => ({
    buildCatalog: jest.fn(async () => ({ pkgs: [], all: [], mode: 'online', scanWarnings: [] })),
    listInstalledNames: jest.fn(async () => new Set<string>()),
    installedIconOf: jest.fn(() => undefined),
}));
jest.mock('.', () => ({
    checkPkgHealth: jest.fn(async () => ({ reachable: false, running: false, status: 'unknown' })),
    readManifest: jest.fn(async () => null),
    runInstall: jest.fn(),
    runUpdate: jest.fn(),
    runUninstall: jest.fn(async () => ({ ok: true, log: '' })),
    runStart: jest.fn(async () => ({ ok: true, log: '' })),
    runStop: jest.fn(async () => ({ ok: true, log: '' })),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({ getInstalledIcons: jest.fn(() => undefined), invalidateLocalArchiveCache: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/utils/fileTreeParser', () => ({ fileTreeParser: jest.fn(() => []) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }) }));
jest.mock('@/components/mainContent/tabCloseUtils', () => ({ closeTabState: jest.fn(() => ({ nextBoardList: [], nextSelectedTabId: '' })) }));
jest.mock('@/design-system/components', () => ({ Toast: { warning: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const mockInstall = runInstall as jest.Mock;
const mockUpdate = runUpdate as jest.Mock;

/** media 3.2.0 → 3.3.2, then dashboard-video 1.2.0 — the design's example plan. */
const PLAN: Plan = {
    request: { kind: 'install', name: 'neo-pkg-dashboard-video' },
    target: { name: 'neo-pkg-dashboard-video', version: '1.2.0', source: 'hub' },
    steps: [
        { name: 'neo-pkg-media', kind: 'update', from: '3.2.0', to: '3.3.2', source: 'local', reason: 'dependency', neededBy: [] },
        { name: 'neo-pkg-dashboard-video', kind: 'install', to: '1.2.0', source: 'hub', reason: 'requested', neededBy: [] },
    ],
    keeps: [],
    dependents: [],
};

const wrapper = ({ children }: { children: ReactNode }) => <RecoilRoot>{children}</RecoilRoot>;
const renderRunner = () => renderHook(() => ({ run: usePkgPlanRunner(), busy: useRecoilValue(gPkgBusy) }), { wrapper });

beforeEach(() => jest.clearAllMocks());

test('runs the steps in plan order with each version and source, then rebuilds the panel once', async () => {
    const calls: string[] = [];
    mockUpdate.mockImplementation(async (ctx) => {
        calls.push(`update ${ctx.appName}@${ctx.tag} ${ctx.source}`);
        return { ok: true, log: 'media log' };
    });
    mockInstall.mockImplementation(async (ctx) => {
        calls.push(`install ${ctx.appName}@${ctx.tag} ${ctx.source}`);
        return { ok: true, log: 'video log' };
    });

    const { result } = renderRunner();
    let outcome: any;
    await act(async () => {
        outcome = await result.current.run(PLAN);
    });

    expect(calls).toEqual(['update neo-pkg-media@3.3.2 local', 'install neo-pkg-dashboard-video@1.2.0 hub']);
    expect(outcome).toMatchObject({ ok: true, completed: 2 });
    expect(outcome.log).toContain('media log');
    expect(buildCatalog).toHaveBeenCalledTimes(1);
    expect(Toast.success).toHaveBeenCalledWith('neo-pkg-dashboard-video installed with 1 other package');
    expect(result.current.busy).toEqual({ 'neo-pkg-media': null, 'neo-pkg-dashboard-video': null });
});

test('a failed step stops the run; what finished before it stays, nothing after it runs', async () => {
    mockUpdate.mockResolvedValue({ ok: false, log: '', reason: 'pkg copy failed' });
    const { result } = renderRunner();
    let outcome: any;
    await act(async () => {
        outcome = await result.current.run(PLAN);
    });

    expect(mockInstall).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'pkg copy failed' } });
    expect(Toast.error).toHaveBeenCalledWith('neo-pkg-media update failed: pkg copy failed');
    // released even though it failed
    expect(result.current.busy['neo-pkg-dashboard-video']).toBeNull();
});

test('the progress bar hears every phase the steps announce', async () => {
    mockUpdate.mockImplementation(async (ctx) => {
        ctx.onProgress?.('read package.json'); // the pre-update read: still phase 0
        ctx.onProgress?.('run stop');
        ctx.onProgress?.('extract archive -f');
        ctx.onProgress?.('verify extract');
        ctx.onProgress?.('read package.json');
        return { ok: true, log: '' };
    });
    mockInstall.mockImplementation(async (ctx) => {
        ctx.onProgress?.('pkg copy');
        ctx.onProgress?.('verify copy');
        return { ok: false, log: '', reason: 'verify failed' };
    });

    const seen: StepProgress[][] = [];
    const { result } = renderRunner();
    await act(async () => {
        await result.current.run(PLAN, (steps) => seen.push(steps));
    });

    const bars = seen.map((s) => segmentsOf(s).join(' '));
    expect(bars[0]).toBe('pending pending pending pending pending pending pending pending');
    expect(bars).toContain('done done running pending pending pending pending pending'); // media reading package.json after the copy
    expect(bars[bars.length - 1]).toBe('done done done done done failed pending pending'); // video failed at Verify
});

test('a hub step while the hub is unreachable is refused before anything runs', async () => {
    const { result } = renderHook(() => usePkgPlanRunner(), {
        wrapper: ({ children }: { children: ReactNode }) => (
            <RecoilRoot initializeState={({ set }) => set(gCatalogStatus, { mode: 'offline' })}>{children}</RecoilRoot>
        ),
    });
    let outcome: any;
    await act(async () => {
        outcome = await result.current(PLAN);
    });
    expect(outcome).toMatchObject({ ok: false, failed: { name: 'neo-pkg-dashboard-video', reason: 'hub_unreachable' } });
    expect(mockUpdate).not.toHaveBeenCalled();
});

test('a blocked plan is never run', async () => {
    const { result } = renderRunner();
    let outcome: any;
    await act(async () => {
        outcome = await result.current.run({ ...PLAN, steps: [], blocked: { code: 'unknown', name: 'neo-pkg-x' } });
    });
    expect(outcome).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
});
