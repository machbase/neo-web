import { getFiles } from '@/api/repository/fileTree';
import { invalidateRequestSession } from '@/api/core/requestSession';
jest.mock('@/extensions/discovery', () => ({ discoverManagedPackages: jest.fn(async () => new Map()) }));
import { showPkgPlanNotice } from '../pkgPlanNotice';
// issue #1452 — THE REBUILD AFTER A COMMAND.
//
// Installing, updating or removing something is the ONE moment the archive directory
// and `/public/` can actually have changed, so what the scan found has to be put on
// screen again then, not only when the panel is opened or searched. This suite renders
// the real hook and asserts the atom is written.
//
// Everything below the hook is stubbed: the point is the wiring between
// buildCatalog's result and the recoil atom, not the lifecycle steps.

import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { runInstall, checkPkgHealth } from '.';
import { renderHook, act } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { ReactNode } from 'react';
import { usePkgPlanRunner } from './usePkgCommand';
import { buildCatalog } from '../catalog';
import { gCatalogScanWarnings } from '@/recoil/appStore';
import type { Plan } from '../pkgPlan';

let mockInstalled: Record<string, string> = {};
jest.mock('./fsProbe', () => ({ listPublicDirs: jest.fn(async () => mockInstalled && new Set(Object.keys(mockInstalled))) }));
jest.mock('../catalog', () => ({
    buildCatalog: jest.fn(),
    installedIconOf: jest.fn(() => undefined),
}));
jest.mock('./stillAsPlanned', () => ({ stillAsPlanned: jest.fn(async () => ({ now: 'yes' })) }));
jest.mock('.', () => ({
    checkPkgHealth: jest.fn(async () => ({ reachable: false, running: false, status: 'unknown' })),
    readManifest: jest.fn(async (name: string) => (mockInstalled?.[name] === undefined ? null : { version: mockInstalled[name] })),
    runInstall: jest.fn(async () => ({ ok: true, log: '' })),
    runUpdate: jest.fn(async () => ({ ok: true, log: '' })),
    runUninstall: jest.fn(async () => ({ ok: true, log: '' })),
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
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }) }));
jest.mock('@/design-system/components', () => ({
    Toast: { warning: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const mockBuildCatalog = buildCatalog as jest.MockedFunction<typeof buildCatalog>;

const step = { name: 'neo-pkg-foo', reason: 'requested' as const, neededBy: [] };
const INSTALL: Plan = { request: { kind: 'install', name: 'neo-pkg-foo' }, steps: [{ ...step, kind: 'install', to: '1.0.0', origin: { from: 'local', ref: '1.0.0' } }], keeps: [], dependents: [] };
const UNINSTALL: Plan = { request: { kind: 'uninstall', name: 'neo-pkg-foo' }, steps: [{ ...step, kind: 'uninstall', from: '1.0.0' }], keeps: [], dependents: [] };

const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot>{children}</TabsTestRoot>;

/** Renders the hook next to a reader of the atom it is supposed to write. */
const renderCommand = () => renderHook(() => ({ run: usePkgPlanRunner(showPkgPlanNotice), warnings: useRecoilValue(gCatalogScanWarnings) }), { wrapper });

const catalogResult = (scanWarnings: { archive: string; error: string }[]) => ({
    all: [],
    mode: 'online' as const,
    hubError: undefined,
    lastSyncAt: 1,
    scanWarnings,
});

/** The refresh after a run is not part of the run: let it land. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(() => {
    jest.clearAllMocks();
    mockInstalled = {};
});

test('the post-command rebuild publishes the scan findings, so a command cannot leave them stale', async () => {
    const warning = {
        archive: 'neo-pkg-foo-main',
        error: '"neo-pkg-foo-main" contains package "neo-pkg-foo" — looks manually extracted. Remove it and install through the App Store so the install script runs.',
    };
    mockBuildCatalog.mockResolvedValue(catalogResult([warning]));

    const { result } = renderCommand();
    expect(result.current.warnings).toEqual([]);

    await act(async () => {
        await result.current.run(INSTALL);
    });
    await settle();

    expect(mockBuildCatalog).toHaveBeenCalledTimes(1);
    expect(result.current.warnings).toEqual([warning]);
});

// The clearing direction matters just as much: an uninstall that removes the
// hand-extracted directory has to take its accusation off the screen with it.
test('a rebuild that finds nothing wrong clears previously shown findings', async () => {
    mockBuildCatalog.mockResolvedValueOnce(catalogResult([{ archive: 'stage', error: 'looks manually extracted' }]));
    const { result } = renderCommand();

    await act(async () => {
        await result.current.run(INSTALL);
    });
    await settle();
    expect(result.current.warnings).toHaveLength(1);

    mockInstalled = { 'neo-pkg-foo': '1.0.0' };
    mockBuildCatalog.mockResolvedValueOnce(catalogResult([]));
    await act(async () => {
        await result.current.run(UNINSTALL);
    });
    await settle();
    expect(result.current.warnings).toEqual([]);
});

test('translates package failure and preserves app name, reason and result', async () => {
    const { result } = renderCommand();
    mockBuildCatalog.mockResolvedValue(catalogResult([]));
    let finish!: () => void;
    let began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    jest.mocked(runInstall).mockImplementationOnce(() => new Promise(resolve => {
        began();
        finish = () => resolve({ ok: false, log: '', reason: 'SERVER SQL ERROR' });
    }));
    try {
        let response: unknown;
        await act(async () => {
            const pending = result.current.run(INSTALL);
            await started;
            await i18n.changeLanguage('ko');
            finish();
            response = await pending;
        });
        expect(Toast.error).toHaveBeenCalledWith('neo-pkg-foo 설치 실패: SERVER SQL ERROR', expect.objectContaining({ content: expect.anything() }));
        expect(response).toMatchObject({ ok: false, failed: { reason: 'SERVER SQL ERROR' } });
        await settle();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('translates the running-service warning and does not uninstall', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(checkPkgHealth).mockResolvedValueOnce({ reachable: true, running: true, serviceSummary: { scope: 'replication', total: 2, running: 2, errors: [] } } as never);
        const { result } = renderCommand();
        await act(async () => { await result.current.run(UNINSTALL); });
        expect(Toast.warning).toHaveBeenCalledWith('neo-pkg-foo의 서비스 2개가 실행 중입니다. 먼저 중지한 뒤 다시 시도하세요.', expect.objectContaining({ content: expect.anything() }));
        expect(mockBuildCatalog).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('shows a single running service when the controller omits the summary', async () => {
    jest.mocked(checkPkgHealth).mockResolvedValueOnce({ reachable: true, running: true });
    const { result } = renderCommand();
    await act(async () => { await result.current.run(UNINSTALL); });
    expect(Toast.warning).toHaveBeenCalledWith('1 service(s) of neo-pkg-foo are still running. Stop them first and try again.', expect.objectContaining({ content: expect.anything() }));
    expect(mockBuildCatalog).not.toHaveBeenCalled();
});

test('late catalog data after an account switch cannot change the new list or refresh its tabs', async () => {
    mockBuildCatalog.mockImplementationOnce(async () => {
        invalidateRequestSession();
        return catalogResult([{ archive: 'private', error: 'from old account' }]);
    });
    const { result } = renderCommand();
    await act(async () => { await result.current.run(INSTALL); });
    expect(result.current.warnings).toEqual([]);
    expect(getFiles).not.toHaveBeenCalled();
});
