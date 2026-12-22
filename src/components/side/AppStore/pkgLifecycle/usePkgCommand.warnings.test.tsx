// issue #1452 — THE REBUILD AFTER A COMMAND.
//
// Installing, updating or removing something is the ONE moment the archive directory
// and `/public/` can actually have changed, so what the scan found has to be put on
// screen again then, not only when the panel is opened or searched. This suite renders
// the real hook and asserts the atom is written.
//
// Everything below the hook is stubbed: the point is the wiring between
// buildCatalog's result and the recoil atom, not the lifecycle steps.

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
const renderCommand = () => renderHook(() => ({ run: usePkgPlanRunner(), warnings: useRecoilValue(gCatalogScanWarnings) }), { wrapper });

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
