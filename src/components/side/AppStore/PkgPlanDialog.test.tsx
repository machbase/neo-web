// issue #1587 — the plan window: the rows it lists, a refusal, an uninstall others
// depend on, and the run (progress, done, failure and Retry). The runner is stubbed;
// the plan itself is the real `planPackageChange` over a catalog in recoil.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { PkgPlanDialog } from './PkgPlanDialog';
import type { PlanRequest } from './pkgPlan';
import type { StepProgress } from './pkgLifecycle/runProgress';

const mockRun = jest.fn();
jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgPlanRunner: () => mockRun }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));

const hub = (version: string, extra: object = {}) => ({ version, minServer: '', source: 'hub', ...extra });
const CATALOG: any[] = [
    {
        name: 'neo-pkg-media',
        github: { description: '' },
        versions: [hub('3.4.1'), hub('3.3.2'), hub('3.2.0')],
        installed_frontend: true,
        installed_version: '3.2.0',
    },
    {
        name: 'neo-pkg-player',
        github: { description: '' },
        versions: [hub('2.1.0')],
        installed_frontend: true,
        installed_version: '2.1.0',
        installed_neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.4.0' },
    },
    { name: 'neo-pkg-dashboard-video', github: { description: '' }, versions: [hub('1.2.0', { neoDependencies: { 'neo-pkg-media': '^3.3.0' } })] },
];

const renderDialog = (request: PlanRequest, props: Partial<React.ComponentProps<typeof PkgPlanDialog>> = {}) => {
    const onClose = jest.fn();
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, CATALOG);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgPlanDialog request={request} onClose={onClose} {...props} />
        </RecoilRoot>
    );
    return { onClose };
};

const rowTexts = () => [...document.querySelectorAll('.pkg-plan-row')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));

beforeEach(() => mockRun.mockReset());

test('lists every package the request changes, dependencies first, with the reason', () => {
    renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    expect(screen.getByText('Install neo-pkg-dashboard-video v1.2.0')).toBeInTheDocument();
    expect(screen.getByText('1 other package also changes. Dependencies are installed first.')).toBeInTheDocument();
    expect(rowTexts()).toEqual([
        ['Update', 'neo-pkg-media', 'v3.2.0', 'v3.3.2', 'Will be updated — dashboard-video needs ^3.3.0, player needs >=3.2.0 <3.4.0'],
        ['Install', 'neo-pkg-dashboard-video', '—', 'v1.2.0', 'Will be installed'],
        ['Uses it', 'neo-pkg-player', 'v2.1.0', 'v2.1.0', 'Keeps working (needs media >=3.2.0 <3.4.0)'],
    ]);
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
});

test('a refused request says why and how out, and cannot be run', () => {
    renderDialog({ kind: 'update', name: 'neo-pkg-media', version: '3.4.1' });
    expect(screen.getByRole('alert').textContent).toBe('v3.4.1 would break neo-pkg-player v2.1.0 (needs >=3.2.0 <3.4.0).Update neo-pkg-player first, or pick v3.3.2.');
    expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();
});

test('an uninstall others depend on warns, lists them, and can still be done', async () => {
    mockRun.mockResolvedValue({ ok: true, completed: 1, log: '' });
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-media' });
    expect(screen.getByText("1 installed package needs it. It stays installed but won't run without it.")).toBeInTheDocument();
    expect(rowTexts()).toEqual([
        ['Remove', 'neo-pkg-media', 'v3.2.0', '—', 'Will be removed'],
        ['Stops working', 'neo-pkg-player', 'v2.1.0', 'v2.1.0', "Won't run without media (needs >=3.2.0 <3.4.0)"],
    ]);
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall anyway' }));
    });
    expect(mockRun).toHaveBeenCalledTimes(1);
});

test('the same window shows the run, then Done', async () => {
    let report: (s: StepProgress[]) => void = () => undefined;
    let finish: (v: unknown) => void = () => undefined;
    mockRun.mockImplementation((_plan, onProgress) => {
        report = onProgress;
        return new Promise((resolve) => (finish = resolve));
    });
    const { onClose } = renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    });
    act(() =>
        report([
            { name: 'neo-pkg-media', kind: 'update', state: 'done', phase: 3 },
            { name: 'neo-pkg-dashboard-video', kind: 'install', state: 'running', phase: 1 },
        ])
    );
    expect(screen.getByTestId('pkg-plan-progress').textContent).toContain('Installing neo-pkg-dashboard-video — Verify');
    expect(screen.getByTestId('pkg-plan-progress').textContent).toContain('2 of 2 · 63%');
    // under the bar, the package each run of segments belongs to
    expect([...document.querySelectorAll('.pkg-plan-bar-names span')].map((e) => e.textContent)).toEqual(['neo-pkg-media', 'neo-pkg-dashboard-video']);
    expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled();
    // the backdrop does not close a window that is running
    fireEvent.mouseDown(screen.getByTestId('modal-overlay'));
    fireEvent.click(screen.getByTestId('modal-overlay'));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish({ ok: true, completed: 2, log: '' }));
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
});

test('a failed run keeps what finished and offers Retry, which plans again', async () => {
    mockRun.mockImplementation(async (_plan, onProgress) => {
        onProgress([
            { name: 'neo-pkg-media', kind: 'update', state: 'done', phase: 3 },
            { name: 'neo-pkg-dashboard-video', kind: 'install', state: 'failed', phase: 0, reason: 'pkg copy failed' },
        ]);
        return { ok: false, completed: 1, failed: { name: 'neo-pkg-dashboard-video', reason: 'pkg copy failed' }, log: '' };
    });
    renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    });
    expect(screen.getByRole('alert').textContent).toContain('neo-pkg-dashboard-video: pkg copy failed');
    expect(screen.getByRole('alert').textContent).toContain('Packages that finished before it stay installed.');

    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(mockRun).toHaveBeenCalledTimes(2);
});

test('a request that changes nothing else still asks first', () => {
    renderDialog({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    expect(screen.getByText('Only this package changes.')).toBeInTheDocument();
    expect(mockRun).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
});

test('a click on the backdrop closes the window before it runs, like any dialog', () => {
    const { onClose } = renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    fireEvent.mouseDown(screen.getByTestId('modal-overlay'));
    fireEvent.click(screen.getByTestId('modal-overlay'));
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('a version taken from a server archive is unpacked, not downloaded', async () => {
    let report: (s: StepProgress[]) => void = () => undefined;
    mockRun.mockImplementation((_plan, onProgress) => {
        report = onProgress;
        return new Promise(() => undefined);
    });
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [{ name: 'neo-pkg-mailer', github: { description: '' }, versions: [{ version: '1.1.0', minServer: '', source: 'local' }] }] as any);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgPlanDialog request={{ kind: 'install', name: 'neo-pkg-mailer' }} onClose={jest.fn()} />
        </RecoilRoot>
    );
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    });
    act(() => report([{ name: 'neo-pkg-mailer', kind: 'install', state: 'running', phase: 0 }]));
    expect(screen.getByTestId('pkg-plan-progress').textContent).toContain('Installing neo-pkg-mailer — Unpack');
    // the running row's status names the phase too
    expect(rowTexts()[0][4]).toBe('Unpack');
});

test('a repair is about the package being repaired: it on top, what it needs under it, and the run', async () => {
    let report: (s: StepProgress[]) => void = () => undefined;
    let finish: (v: unknown) => void = () => undefined;
    mockRun.mockImplementation((_plan, onProgress) => {
        report = onProgress;
        return new Promise((resolve) => (finish = resolve));
    });
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [
            { name: 'neo-pkg-auth-core', github: { description: '' }, versions: [hub('3.0.0'), hub('2.0.0')] },
            {
                name: 'neo-pkg-portal',
                github: { description: '' },
                versions: [hub('1.1.0')],
                installed_frontend: true,
                installed_version: '1.1.0',
                installed_neoDependencies: { 'neo-pkg-auth-core': '^3.0.0' },
            },
        ] as any);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    const onClose = jest.fn();
    render(
        <RecoilRoot initializeState={init}>
            <PkgPlanDialog request={{ kind: 'repair', name: 'neo-pkg-portal' }} onClose={onClose} />
        </RecoilRoot>
    );
    expect(screen.getByText('Repair neo-pkg-portal')).toBeInTheDocument();
    expect(document.querySelector('.pkg-plan-lead')?.textContent).toBe('neo-pkg-portal needs neo-pkg-auth-core ^3.0.0, which is not installed. Installing it makes neo-pkg-portal work again.');
    expect([...document.querySelectorAll('.pkg-plan-lead b')].map((b) => b.textContent)).toEqual(['neo-pkg-portal', 'neo-pkg-auth-core ^3.0.0']);
    expect(rowTexts()).toEqual([
        ['neo-pkg-portal', 'v1.1.0', 'v1.1.0', 'Works again'],
        ['neo-pkg-auth-core', 'Not installed', 'v3.0.0', 'Will be installed'],
    ]);
    expect(document.querySelector('.pkg-plan-name--indent')?.textContent).toBe('neo-pkg-auth-core');

    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install auth-core 3.0.0' }));
    });
    act(() => report([{ name: 'neo-pkg-auth-core', kind: 'install', state: 'running', phase: 1 }]));
    // running: what changes first, then the repaired package — flat, no dots
    expect(screen.getByTestId('pkg-plan-progress').textContent).toContain('Installing neo-pkg-auth-core — Verify1 of 1');
    expect(rowTexts()).toEqual([
        ['neo-pkg-auth-core', 'Not installed', 'v3.0.0', 'Verify'],
        ['neo-pkg-portal', 'v1.1.0', 'v1.1.0', 'Waits for auth-core'],
    ]);
    expect(document.querySelector('.pkg-plan-dot')).toBeNull();
    await act(async () => {
        report([{ name: 'neo-pkg-auth-core', kind: 'install', state: 'done', phase: 3 }]);
        finish({ ok: true, completed: 1, log: '' });
    });
    expect(rowTexts()).toEqual([
        ['neo-pkg-auth-core', 'Not installed', 'v3.0.0', 'Installed'],
        ['neo-pkg-portal', 'v1.1.0', 'v1.1.0', 'Works again'],
    ]);
});

test('a package that was missing what the plan installs "also gets" it — it did not "keep" working', () => {
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [
            { name: 'neo-pkg-mailer', github: { description: '' }, versions: [hub('1.1.0')] },
            {
                name: 'neo-pkg-report',
                github: { description: '' },
                versions: [hub('1.0.0')],
                installed_frontend: true,
                installed_version: '1.0.0',
                installed_neoDependencies: { 'neo-pkg-mailer': '^1.0.0' },
            },
        ] as any);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgPlanDialog request={{ kind: 'install', name: 'neo-pkg-mailer' }} onClose={jest.fn()} />
        </RecoilRoot>
    );
    expect(rowTexts()).toEqual([
        ['Install', 'neo-pkg-mailer', '—', 'v1.1.0', 'Will be installed'],
        ['Uses it', 'neo-pkg-report', 'v1.0.0', 'v1.0.0', 'Also gets mailer (needs ^1.0.0)'],
    ]);
});

test('Retry runs the confirmed steps from the one that failed — not a fresh plan that would skip it', async () => {
    mockRun
        .mockImplementationOnce(async (_plan, onProgress) => {
            onProgress([
                { name: 'neo-pkg-media', kind: 'update', state: 'done', phase: 3 },
                { name: 'neo-pkg-dashboard-video', kind: 'install', state: 'failed', phase: 3, reason: 'install script failed' },
            ]);
            return { ok: false, completed: 1, failed: { name: 'neo-pkg-dashboard-video', reason: 'install script failed' }, log: '' };
        })
        .mockResolvedValueOnce({ ok: true, completed: 1, log: '' });
    renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    const retried = mockRun.mock.calls[1][0];
    expect(retried.steps.map((s: any) => [s.name, s.kind])).toEqual([['neo-pkg-dashboard-video', 'install']]);
});

test('a run refused before its first step still says why in the window', async () => {
    mockRun.mockResolvedValue({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'services_running' }, log: '' });
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-media' });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall anyway' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('neo-pkg-media still has services running. Stop them first, then try again.');
});

// The lead names what is wrong the way the card does: the missing ones together, then
// each one out of range; a blocked repair says which dependency is the one it can't get.
const renderRepair = (catalog: any[]) => {
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, catalog);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgPlanDialog request={{ kind: 'repair', name: 'neo-pkg-dash' }} onClose={jest.fn()} />
        </RecoilRoot>
    );
};

test('a repair of several dependencies: the missing ones in one clause, the one out of range after', () => {
    renderRepair([
        { name: 'neo-pkg-geo', github: { description: '' }, versions: [hub('2.0.0')] },
        { name: 'neo-pkg-mailer', github: { description: '' }, versions: [hub('1.0.0')] },
        { name: 'neo-pkg-media', github: { description: '' }, versions: [hub('3.3.0'), hub('3.2.0')], installed_frontend: true, installed_version: '3.2.0' },
        {
            name: 'neo-pkg-dash',
            github: { description: '' },
            versions: [hub('1.0.0')],
            installed_frontend: true,
            installed_version: '1.0.0',
            installed_neoDependencies: { 'neo-pkg-geo': '^2.0.0', 'neo-pkg-media': '^3.3.0', 'neo-pkg-mailer': '^1.0.0' },
        },
    ]);
    expect(document.querySelector('.pkg-plan-lead')?.textContent).toBe(
        'neo-pkg-dash needs neo-pkg-geo ^2.0.0 and neo-pkg-mailer ^1.0.0, which are not installed, and neo-pkg-media ^3.3.0 — v3.2.0 is installed. Getting them makes neo-pkg-dash work again.'
    );
});

test('a repair that is blocked marks the dependency it cannot get, not "No change"', () => {
    renderRepair([
        {
            name: 'neo-pkg-dash',
            github: { description: '' },
            versions: [hub('1.0.0')],
            installed_frontend: true,
            installed_version: '1.0.0',
            installed_neoDependencies: { 'neo-pkg-geo': '^2.0.0' },
        },
    ]);
    expect(document.querySelector('.pkg-plan-lead')?.textContent).toBe("This can't be done right now.");
    expect(rowTexts()).toEqual([
        ['neo-pkg-dash', 'v1.0.0', 'v1.0.0', 'Still needs geo'],
        ['neo-pkg-geo', 'Not installed', 'Not installed', "Can't be installed"],
    ]);
});
