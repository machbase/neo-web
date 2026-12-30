import { packageSession } from '@/extensions/packageSession';
import { discoverManagedPackages } from '@/extensions/discovery';
import type { APP_INFO } from '@/api/repository/appStore';
import { invalidateRequestSession } from '@/api/core/requestSession';
jest.mock('@/extensions/discovery', () => ({ discoverManagedPackages: jest.fn(async () => new Map()) }));
import { showPkgPlanNotice } from '../pkgPlanNotice';
// issue #1587 — the plan runner: steps in plan order, dependencies first; a failure
// stops the run and undoes nothing; the progress bar hears every phase; the panel is
// rebuilt once, at the end. The lifecycle flows below the hook are stubbed.

import { render, renderHook, act } from '@testing-library/react';
import i18n from '@/i18n';
import { stepPkgCopy } from './steps/pkgCopy';
import { stepRmPkg } from './steps/rmPkg';
import { waitForPkgRemoved } from './fsProbe';
import { runShell } from './shell';
import { pkgLogText } from '../pkgPlanText';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { ReactNode } from 'react';
import { usePkgCommand, usePkgPlanRunner } from './usePkgCommand';
import { stillAsPlanned } from './stillAsPlanned';
import { buildCatalog } from '../catalog';
import { readManifest, checkPkgHealth, runInstall, runStart, runUninstall, runUpdate } from '.';
import { gCatalogAll, gPkgHealth, gCatalogStatus, gPkgBusy, type CatalogMode } from '@/recoil/appStore';
import { Toast } from '@/design-system/components';
import { segmentsOf, type StepProgress } from './runProgress';
import type { Plan } from '../pkgPlan';

/** What is under /public/, and at which version. `undefined`: it cannot be read. */
let mockInstalled: Record<string, string> | undefined;
jest.mock('./shell', () => ({ runShell: jest.fn() }));
jest.mock('./fsProbe', () => ({
    waitForPkgPopulated: jest.fn(async () => false),
    waitForPkgRemoved: jest.fn(async () => false),
    listPublicDirs: jest.fn(async () => mockInstalled && new Set(Object.keys(mockInstalled))),
}));
jest.mock('../catalog', () => ({
    buildCatalog: jest.fn(async () => ({ all: [], mode: 'offline', scanWarnings: [] })),
    installedIconOf: jest.fn(() => undefined),
}));
jest.mock('./stillAsPlanned', () => ({ stillAsPlanned: jest.fn(async () => ({ now: 'yes' })) }));
jest.mock('.', () => ({
    checkPkgHealth: jest.fn(async () => ({ reachable: false, running: false, status: 'unknown' })),
    readManifest: jest.fn(async (name: string) => (mockInstalled?.[name] === undefined ? null : { version: mockInstalled[name] })),
    runInstall: jest.fn(),
    runUpdate: jest.fn(),
    runUninstall: jest.fn(async () => ({ ok: true, log: '' })),
    runStart: jest.fn(async () => ({ ok: true, log: '' })),
    runStop: jest.fn(async () => ({ ok: true, log: '' })),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({ getInstalledIcons: jest.fn(() => undefined), invalidateLocalArchiveCache: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ deleteFile: jest.fn(async () => ({})), getFiles: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/utils/fileTreeParser', () => ({ fileTreeParser: jest.fn(() => []) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }) }));
jest.mock('@/design-system/components', () => ({ Toast: { warning: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const mockInstall = runInstall as jest.Mock;
const mockUpdate = runUpdate as jest.Mock;

/** media 3.2.0 → 3.3.2 out of an archive, then dashboard-video 1.2.0 (released as v1.2.0) from the hub — the design's example plan. */
const PLAN: Plan = {
    request: { kind: 'install', name: 'neo-pkg-dashboard-video' },
    target: { name: 'neo-pkg-dashboard-video', version: '1.2.0' },
    steps: [
        { name: 'neo-pkg-media', kind: 'update', from: '3.2.0', to: '3.3.2', origin: { from: 'local', ref: '3.3.2' }, reason: 'dependency', neededBy: [] },
        { name: 'neo-pkg-dashboard-video', kind: 'install', to: '1.2.0', origin: { from: 'hub', ref: 'v1.2.0' }, repo: 'machbase/neo-pkg-dashboard-video', reason: 'requested', neededBy: [] },
    ],
    keeps: [],
    dependents: [],
};

const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot>{children}</TabsTestRoot>;
const renderRunner = () => renderHook(() => ({ run: usePkgPlanRunner(showPkgPlanNotice), busy: useRecoilValue(gPkgBusy) }), { wrapper });

/** The refresh after a run is not part of the run: let it land. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(() => {
    jest.clearAllMocks();
    mockInstalled = { 'neo-pkg-media': '3.2.0', 'neo-pkg-old': '1.0.0' };
});

test('the run switch supplies the installed build and repository shown on the card', async () => {
    const { result } = renderHook(() => usePkgCommand(), { wrapper });
    const app = { name: 'service', installed_version: '1.0.0+local', github: { full_name: 'org/repo' } } as APP_INFO;
    await act(async () => { await result.current(app, 'start'); });
    expect(runStart).toHaveBeenCalledWith(expect.objectContaining({ appName: app.name, expectedVersion: '1.0.0+local', fullName: 'org/repo' }));
});

test('runs the steps in plan order, asking each source for the version by the name IT uses, then rebuilds the panel once', async () => {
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

    expect(calls).toEqual(['update neo-pkg-media@3.3.2 local', 'install neo-pkg-dashboard-video@v1.2.0 hub']);
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ dependency: true, expectedVersion: '3.2.0' }));
    expect(mockInstall).toHaveBeenCalledWith(expect.objectContaining({ dependency: false }));
    expect(outcome).toMatchObject({ ok: true, completed: 2 });
    expect(outcome.log).toContain('media log');
    await settle();
    expect(buildCatalog).toHaveBeenCalledTimes(1);
    expect(Toast.success).toHaveBeenCalledWith('neo-pkg-dashboard-video installed with 1 other package', expect.objectContaining({ content: expect.anything() }));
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
    expect(Toast.error).toHaveBeenCalledWith('neo-pkg-media update failed: pkg copy failed', expect.objectContaining({ content: expect.anything() }));
    // released even though it failed
    await settle();
    expect(result.current.busy['neo-pkg-dashboard-video']).toBeNull();
});

test('localizes the file check in the detail log without rewriting identical server lines', async () => {
    const server = '(fail) no package files\n== verify /public/neo-pkg-dashboard-video ==';
    jest.mocked(runShell).mockResolvedValueOnce({ ok: true, log: server });
    mockInstall.mockImplementationOnce(async ctx => {
        const result = await stepPkgCopy(ctx);
        return { ...result, log: ctx.logs.join('\n') };
    });
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ all: [], mode: 'online', scanWarnings: [] });
    const { result } = renderRunner();
    await act(async () => {
        const outcome = await result.current.run({ ...PLAN, steps: [PLAN.steps[1]] });
        if (!outcome) throw new Error('Expected an install log');
        const raw = outcome.log;
        expect(pkgLogText(outcome, i18n.getFixedT('en'))).toBe(raw);
        for (const [lang, text] of Object.entries({ ko: '패키지 파일이 없습니다', ja: 'パッケージファイルがありません', zh: '未找到软件包文件' })) {
            const translated = pkgLogText(outcome, i18n.getFixedT(lang));
            expect(translated).toContain(server);
            expect(translated.split('(fail) no package files')).toHaveLength(2);
            expect(translated).toContain(text);
            expect(translated).toContain(raw.split('\n')[1]);
        }
        expect(outcome.log).toBe(raw);
    });
    expect(runShell).toHaveBeenCalledTimes(1);
});

test('a shell fallback follows the active language while the same server message stays intact', async () => {
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ all: [], mode: 'online', scanWarnings: [] });
    const { result } = renderRunner();
    for (const local of [false, true]) {
        jest.mocked(runShell).mockResolvedValueOnce({
            ok: false, log: 'shell error', reason: 'shell error', issue: local ? { kind: 'shell-error' } : undefined,
        });
        mockInstall.mockImplementationOnce(async ctx => {
            const step = await stepPkgCopy(ctx);
            return { ...step, log: ctx.logs.join('\n') };
        });
        await act(async () => {
            const outcome = await result.current.run({ ...PLAN, steps: [PLAN.steps[1]] });
            if (!outcome) throw new Error('Expected an install log');
            expect(outcome.log).toContain('shell error');
            expect(pkgLogText(outcome, i18n.getFixedT('ko'))).toContain(local ? '셸 오류가 발생했습니다.' : 'shell error');
        });
        await settle();
    }
});

test('only a locally detected empty copy is translated, even when the server sends identical text', async () => {
    const name = 'neo-pkg-dashboard-video';
    const source = 'github.com/machbase/' + name + '@v1.2.0';
    const path = '/public/' + name;
    const reason = `could not download ${source} — it has no files`;
    const plan = { ...PLAN, steps: [PLAN.steps[1]] };
    mockInstall.mockImplementation(ctx => stepPkgCopy({ ...ctx, fullName: 'machbase/' + name }));
    (runShell as jest.Mock).mockResolvedValueOnce({ ok: true, log: 'copy output' }).mockResolvedValueOnce({ ok: false, log: 'server output', reason });
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ all: [], mode: 'online', scanWarnings: [] });
    const { result } = renderRunner();
    const seen: StepProgress[][] = [];
    try {
        await act(async () => {
            const local = await result.current.run(plan, steps => seen.push(steps));
            expect(local?.failed).toMatchObject({ name, reason });
            expect(local?.log).toContain('copy output');
            expect(seen[seen.length - 1][0]).toMatchObject({ ...local?.failed, state: 'failed' });
        });
        await settle();
        await act(async () => {
            const remote = await result.current.run(plan);
            expect(remote?.failed).toMatchObject({ name, reason: `could not download ${source} — ${reason}` });
            expect(remote?.log).toContain('server output');
        });
        const notices = (Toast.error as jest.Mock).mock.calls;
        const local = render(notices[0][1].content);
        const remote = render(notices[1][1].content);
        for (const [language, text] of Object.entries({ en: `pkg copy could not download ${source} — ${path} has no files`, ko: '파일이 없습니다', ja: 'ファイルがありません', zh: '没有文件' })) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(local.container.textContent).toContain(text);
            expect(local.container.textContent).toContain(source);
            expect(local.container.textContent).toContain(path);
            expect(remote.container.textContent).toContain(reason);
        }
        expect(mockInstall).toHaveBeenCalledTimes(2);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('a remaining directory is explained locally, while matching shell output stays verbatim', async () => {
    const name = 'neo-pkg-Media';
    const path = '/public/' + name;
    const reason = `${path} is still there, or could not be checked`;
    const plan: Plan = {
        request: { kind: 'uninstall', name },
        steps: [{ name, kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }],
        keeps: [], dependents: [],
    };
    jest.mocked(runUninstall).mockImplementationOnce(stepRmPkg).mockImplementationOnce(stepRmPkg);
    jest.mocked(runShell).mockResolvedValueOnce({ ok: true, log: 'ok' }).mockResolvedValueOnce({ ok: false, log: 'server', reason });
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ all: [], mode: 'online', scanWarnings: [] });
    const { result } = renderRunner();
    const seen: StepProgress[][] = [];
    await act(async () => {
        const local = await result.current.run(plan, steps => seen.push(steps));
        expect(local?.failed).toMatchObject({ name, reason });
        expect(seen[seen.length - 1][0]).toMatchObject({ ...local?.failed, state: 'failed' });
    });
    await settle();
    await act(async () => {
        const remote = await result.current.run(plan);
        expect(remote?.failed).toMatchObject({ name, reason });
    });
    const notices = (Toast.error as jest.Mock).mock.calls;
    const local = render(notices[0][1].content);
    const remote = render(notices[1][1].content);
    try {
        for (const [lang, text] of [['en', reason], ['ko', '삭제 여부를 확인할 수 없습니다'], ['ja', '削除を確認できません'], ['zh', '无法确认是否已删除']]) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(local.container.textContent).toContain(text);
            expect(local.container.textContent).toContain(path);
            expect(remote.container.textContent).toContain(reason);
        }
        expect(runShell).toHaveBeenCalledTimes(2);
        expect(waitForPkgRemoved).toHaveBeenCalledTimes(2);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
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

const renderWithHub = (mode: CatalogMode) =>
    renderHook(() => usePkgPlanRunner(showPkgPlanNotice), {
        wrapper: ({ children }: { children: ReactNode }) => <TabsTestRoot initializeState={({ set }) => set(gCatalogStatus, { mode })}>{children}</TabsTestRoot>,
    });

test('a hub step after the hub was unreachable: it is asked again, and an answer lets the run go on', async () => {
    mockUpdate.mockResolvedValue({ ok: true, log: '' });
    mockInstall.mockResolvedValue({ ok: true, log: '' });
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ all: [], hub: { pkgs: [] }, mode: 'online', scanWarnings: [] });
    const { result } = renderWithHub('offline');
    await act(async () => {
        expect(await result.current(PLAN)).toMatchObject({ ok: true, completed: 2 });
    });
});

test('a hub step while the hub is unreachable is refused before anything runs', async () => {
    const { result } = renderWithHub('offline');
    let outcome: any;
    await act(async () => {
        outcome = await result.current(PLAN);
    });
    expect(outcome).toMatchObject({ ok: false, failed: { name: 'neo-pkg-dashboard-video', reason: 'hub_unreachable' } });
    expect(Toast.warning).toHaveBeenCalledWith(expect.stringContaining('neo-pkg-dashboard-video: the package hub is unreachable'), expect.objectContaining({ content: expect.anything() }));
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

// An archive is a file on this server, and removing a package needs nobody: neither waits
// for a hub, and neither is refused for one that is gone.
test.each(['offline', 'waiting'] as const)('hub %s: archives install and packages are removed all the same', async (mode) => {
    mockUpdate.mockResolvedValue({ ok: true, log: '' });
    const { result } = renderWithHub(mode);
    const plan = (step: Plan['steps'][number]): Plan => ({ request: { kind: 'install', name: step.name }, steps: [step], keeps: [], dependents: [] });
    await act(async () => {
        expect(await result.current(plan(PLAN.steps[0]))).toMatchObject({ ok: true });
    });
    await settle();
    await act(async () => {
        expect(await result.current(plan({ name: 'neo-pkg-old', kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }))).toMatchObject({ ok: true });
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(runUninstall).toHaveBeenCalledTimes(1);
});

test('GitHub is asked for the repository the step names, whatever the catalog holds by then', async () => {
    mockInstall.mockResolvedValue({ ok: true, log: '' });
    const { result } = renderRunner();
    await act(async () => void (await result.current.run({ ...PLAN, steps: [PLAN.steps[1]] })));
    expect(mockInstall).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'machbase/neo-pkg-dashboard-video', tag: 'v1.2.0' }));
});

test('a package with a service still running is not removed, and is free again afterwards', async () => {
    (checkPkgHealth as jest.Mock).mockResolvedValueOnce({ reachable: true, running: true, status: 'running' });
    const { result } = renderRunner();
    let outcome: any;
    await act(async () => {
        outcome = await result.current.run({
            request: { kind: 'uninstall', name: 'neo-pkg-old' },
            steps: [{ name: 'neo-pkg-old', kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }],
            keeps: [],
            dependents: [],
        });
    });
    expect(outcome).toMatchObject({ ok: false, failed: { name: 'neo-pkg-old', reason: 'services_running' } });
    expect(runUninstall).not.toHaveBeenCalled();
    expect(result.current.busy['neo-pkg-old']).toBeNull();
});

// What it looks at is `stillAsPlanned.test.ts`.
describe('the server is asked once more right before the first step', () => {
    const run = async (...args: Parameters<ReturnType<typeof usePkgPlanRunner>>) => {
        const { result } = renderRunner();
        let outcome: any;
        await act(async () => {
            outcome = await result.current.run(...args);
        });
        for (const step of args[0].steps) expect(result.current.busy[step.name] ?? null).toBeNull();
        return outcome;
    };
    const nothingRan = () => [runInstall, runUpdate, runUninstall].forEach((f) => expect(f).not.toHaveBeenCalled());

    test('it is not what the plan was made from: nothing runs', async () => {
        (stillAsPlanned as jest.Mock).mockResolvedValueOnce({ now: 'changed' });
        const outcome = await run(PLAN);
        expect(outcome).toMatchObject({ ok: false, completed: 0, outdated: true });
        expect(outcome.failed).toBeUndefined();
        nothingRan();
    });

    test('it cannot be read: not known is not "unchanged"', async () => {
        (stillAsPlanned as jest.Mock).mockResolvedValueOnce({ now: 'unread' });
        expect(await run(PLAN)).toMatchObject({ ok: false, completed: 0, failed: { name: 'neo-pkg-dashboard-video', reason: 'server_unread' } });
        nothingRan();
    });

    test.each([
        ['2.0.0', '2.0.0'],
        ['v2.0.0', 'v2.0.0'],
        ['2.0.0+other', '1.0.0'],
        ['1.5.0', '1.0.0'],
        ['1.0.0', '1.0.0'],
    ])('an explicit update Retry with %s on disk expects only the original or exact target build', async (there, expectedVersion) => {
        const name = 'demo', version = '2.0.0';
        const plan: Plan = {
            request: { kind: 'update', name, version }, target: { name, version }, keeps: [], dependents: [],
            steps: [{ name, kind: 'update', from: '1.0.0', to: version, origin: { from: 'hub', ref: 'v2.0.0' },
                repo: 'owner/repo', reason: 'requested', neededBy: [] }],
        };
        (stillAsPlanned as jest.Mock).mockResolvedValueOnce({ now: 'yes', there });
        mockUpdate.mockResolvedValue({ ok: true, log: '' });
        const { result } = renderRunner();
        await act(async () => void (await result.current.run(plan, undefined, { redo: { name, before: { version: '1.0.0' } } })));
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        expect(mockUpdate.mock.calls[0][0]).toMatchObject({ appName: name, expectedVersion, source: 'hub', tag: 'v2.0.0', fullName: 'owner/repo' });
        expect(mockUpdate.mock.calls[0][0].retryPublication).toBeFalsy();
        expect(plan.steps[0].from).toBe('1.0.0');
    });

    test('a Retry copies over what the failed attempt left there', async () => {
        (stillAsPlanned as jest.Mock).mockResolvedValueOnce({ now: 'yes', there: '1.2.0' });
        mockUpdate.mockResolvedValue({ ok: true, log: '' });
        const rest = { ...PLAN, steps: [PLAN.steps[1]] };
        const redo = { name: 'neo-pkg-dashboard-video', before: undefined };
        const { result } = renderRunner();
        await act(async () => void (await result.current.run(rest, undefined, { redo })));
        expect(stillAsPlanned).toHaveBeenCalledWith(expect.anything(), rest, { redo });
        expect(mockInstall).not.toHaveBeenCalled();
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ appName: 'neo-pkg-dashboard-video', tag: 'v1.2.0' }));
    });
});

test('the outcome does not wait for the list; the packages stay busy until it is there', async () => {
    mockUpdate.mockResolvedValue({ ok: true, log: '' });
    mockInstall.mockResolvedValue({ ok: true, log: '' });
    const { result } = renderRunner();
    let landed!: (v: unknown) => void;
    (buildCatalog as jest.Mock).mockReturnValueOnce(new Promise((r) => (landed = r)));
    let outcome: any;
    await act(async () => {
        outcome = await result.current.run(PLAN);
    });
    await settle();
    expect(outcome).toMatchObject({ ok: true });
    expect(result.current.busy['neo-pkg-media']?.command).toBe('update');
    await act(async () => landed({ all: [], mode: 'offline', scanWarnings: [] }));
    await settle();
    expect(result.current.busy['neo-pkg-media']).toBeNull();
});

test('leaving the page asks first while it runs, and only then', async () => {
    const leave = () => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
    };
    const seen: boolean[] = [];
    mockUpdate.mockImplementation(async () => {
        seen.push(leave());
        return { ok: false, log: '', reason: 'no' };
    });
    const { result } = renderRunner();
    await act(async () => void (await result.current.run(PLAN)));
    expect(seen).toEqual([true]);
    expect(leave()).toBe(false);
});

test('a panel that never finishes catching up does not keep the packages busy for good', async () => {
    jest.useFakeTimers();
    try {
        mockUpdate.mockResolvedValue({ ok: true, log: '' });
        mockInstall.mockResolvedValue({ ok: true, log: '' });
        (checkPkgHealth as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
        const { result } = renderRunner();
        await act(async () => void (await result.current.run(PLAN)));
        expect(result.current.busy['neo-pkg-media']?.command).toBe('update');
        await act(async () => void (await jest.advanceTimersByTimeAsync(30_000)));
        expect(result.current.busy['neo-pkg-media']).toBeNull();
    } finally {
        jest.useRealTimers();
    }
});

test('a login change during the dependency stops the target, refresh and success notice', async () => {
    const session = packageSession();
    mockUpdate.mockImplementationOnce(async () => {
        invalidateRequestSession();
        return { ok: true, log: '' };
    });
    const { result } = renderRunner();
    await act(async () => {
        expect(await result.current.run(PLAN)).toBeNull();
    });
    expect(mockUpdate.mock.calls[0][0].session).toBe(session);
    expect(mockInstall).not.toHaveBeenCalled();
    expect(buildCatalog).not.toHaveBeenCalled();
    expect(Toast.success).not.toHaveBeenCalled();
});

test('a stale confirmation cannot start the first dependency while the target has an unresolved job', async () => {
    const name = PLAN.request.name;
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(new Map([[name, { installName: name, corrupt: true, reason: 'incomplete' }]]));
    const { result } = renderRunner();
    await act(async () => {
        expect(await result.current.run(PLAN)).toMatchObject({ completed: 0, failed: { name, needsRecovery: true } });
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();
});

test('the installed version of a kept dependency is not proof of job completion', async () => {
    const name = PLAN.steps[0].name;
    const kept = { ...PLAN, steps: PLAN.steps.slice(1), keeps: [{ name, version: '3.3.2', neededBy: [] }] };
    const { result } = renderHook(() => usePkgPlanRunner(showPkgPlanNotice), {
        wrapper: ({ children }: { children: ReactNode }) => (
            <TabsTestRoot initializeState={({ set }) => set(gCatalogAll, [{ name, pendingJob: { installName: name } } as APP_INFO])}>{children}</TabsTestRoot>
        ),
    });
    await act(async () => {
        expect(await result.current(kept)).toMatchObject({ completed: 0, failed: { name, needsRecovery: true } });
    });
    expect(mockInstall).not.toHaveBeenCalled();
});

test('an unverified dependency stops the run and stays non-retryable even when discovery has no card', async () => {
    mockUpdate.mockResolvedValueOnce({ ok: false, reason: 'missing receipt', log: '', needsRecovery: true });
    const { result } = renderRunner();
    await act(async () => {
        expect(await result.current.run(PLAN)).toMatchObject({
            completed: 0, failed: { name: PLAN.steps[0].name, reason: 'missing receipt', needsRecovery: true },
        });
    });
    expect(mockInstall).not.toHaveBeenCalled();
    expect(buildCatalog).toHaveBeenCalledTimes(1);
});

test('a package named constructor is not a busy lock inherited from Object.prototype', async () => {
    const name = 'constructor';
    mockInstall.mockResolvedValueOnce({ ok: true, log: '' });
    const { result } = renderRunner();
    await act(async () => {
        expect(await result.current.run({ ...PLAN, request: { kind: 'install', name }, steps: [{ ...PLAN.steps[1], name }] })).toMatchObject({ ok: true });
    });
    expect(mockInstall).toHaveBeenCalledTimes(1);
});

test('a failed uninstall hook reports that file removal already completed', async () => {
    const name = PLAN.request.name;
    const reason = 'Uninstall hook exited with 1. Package files were removed.';
    jest.mocked(runUninstall).mockResolvedValueOnce({ ok: false, gone: true, reason, log: '' });
    const { result } = renderRunner();
    await act(async () => {
        const outcome = await result.current.run({ ...PLAN, request: { kind: 'uninstall', name },
            steps: [{ name, kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }] });
        expect(outcome).toMatchObject({ ok: false, failed: { name, reason, gone: true } });
    });
});

test('failed removal retains a live service status and passes the health probe into the managed command', async () => {
    const name = PLAN.request.name;
    mockInstalled = { [name]: '1.0.0' };
    const before = { reachable: true, running: false };
    const after = { reachable: true, running: true };
    jest.mocked(checkPkgHealth).mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    jest.mocked(runUninstall).mockResolvedValueOnce({ ok: false, reason: 'services_running', log: '' });
    const { result } = renderHook(() => ({ run: usePkgPlanRunner(showPkgPlanNotice), health: useRecoilValue(gPkgHealth) }), { wrapper });
    await act(async () => {
        await result.current.run({ ...PLAN, request: { kind: 'uninstall', name }, steps: [{ name, kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }] });
    });
    expect(runUninstall).toHaveBeenCalledWith(expect.objectContaining({ appName: name, session: packageSession() }), before);
    expect(result.current.health[name]).toEqual(after);
});

test('late health results cannot clear another login’s lock for the same command', async () => {
    const name = PLAN.request.name;
    const owner = Symbol();
    const { result } = renderHook(() => ({
        run: usePkgPlanRunner(showPkgPlanNotice), busy: useRecoilValue(gPkgBusy), replace: useSetRecoilState(gPkgBusy), health: useRecoilValue(gPkgHealth),
    }), { wrapper });
    jest.mocked(checkPkgHealth).mockImplementationOnce(async () => {
        invalidateRequestSession();
        result.current.replace({ [name]: { command: 'uninstall', owner } });
        return { reachable: true, running: true };
    });
    await act(async () => {
        const outcome = await result.current.run({ ...PLAN, request: { kind: 'uninstall', name },
            steps: [{ name, kind: 'uninstall', from: '1.0.0', reason: 'requested', neededBy: [] }] });
        expect(outcome).toBeNull();
    });
    expect(result.current.busy[name]?.owner).toBe(owner);
    expect(result.current.health).toEqual({});
    expect(runUninstall).not.toHaveBeenCalled();
    expect(Toast.warning).not.toHaveBeenCalled();
});

test('an unreadable job listing fails before any mutation and releases the reservation', async () => {
    jest.mocked(discoverManagedPackages).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderRunner();
    await act(async () => {
        expect(await result.current.run(PLAN)).toMatchObject({ ok: false, completed: 0 });
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();
    expect(result.current.busy).toEqual({ 'neo-pkg-media': null, 'neo-pkg-dashboard-video': null });
});

test('a stale publication retry checks the withdrawal again before any write', async () => {
    const name = 'neo-pkg-media';
    const retry: Plan = {
        request: { kind: 'update', name, version: '3.3.2', retryPublication: true },
        steps: [{ ...PLAN.steps[0], kind: 'update', origin: { from: 'local', ref: '3.3.2' }, to: '3.3.2', from: '3.3.2', reason: 'requested' }], keeps: [], dependents: [],
    };
    const { result } = renderRunner();
    jest.mocked(readManifest).mockResolvedValueOnce({ version: '3.3.2' });
    await act(async () => {
        expect(await result.current.run(retry)).toMatchObject({ completed: 0, failed: { name } });
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    jest.mocked(readManifest).mockResolvedValueOnce({ version: '3.3.2' });
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(Object.assign(new Map([[name, null]]), { unpublished: new Set([name]) }));
    await act(async () => {
        expect(await result.current.run(retry)).toMatchObject({ ok: true });
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
});

test('a reset first install rechecks the extension and exact release before executing any dependency', async () => {
    const name = 'notes', version = '1.0.0';
    const retry: Plan = {
        request: { kind: 'update', name, version, retryPublication: true },
        steps: [PLAN.steps[0], { ...PLAN.steps[1], kind: 'update', origin: { from: 'local', ref: version }, name, from: version, to: version }], keeps: [], dependents: [],
    };
    const { result } = renderRunner();
    const neoExtensions = { apiVersion: 1, features: {} };
    const check = async (manifest: Awaited<ReturnType<typeof readManifest>>) => {
        jest.mocked(discoverManagedPackages).mockResolvedValueOnce(Object.assign(new Map(), { registryNames: new Set<string>() }));
        jest.mocked(readManifest).mockResolvedValueOnce(manifest);
        await act(async () => {
            expect(await result.current.run(retry)).toMatchObject({ ok: false, completed: 0 });
        });
    };
    await check({ version });
    await check({ version: '2.0.0', neoExtensions });
    await check({ version: '1.0.0+other', neoExtensions });
    await check(null);
    expect(mockUpdate).not.toHaveBeenCalled();
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(Object.assign(new Map(), { registryNames: new Set<string>() }));
    jest.mocked(readManifest).mockResolvedValueOnce({ version, neoExtensions });
    mockUpdate.mockResolvedValue({ ok: true, log: 'updated' });
    await act(async () => {
        expect(await result.current.run(retry)).toMatchObject({ ok: true, completed: 2 });
    });
    expect(mockUpdate.mock.calls[0][0].retryPublication).toBeFalsy();
    expect(mockUpdate.mock.calls[1][0]).toMatchObject({ appName: name, retryPublication: true });
});
