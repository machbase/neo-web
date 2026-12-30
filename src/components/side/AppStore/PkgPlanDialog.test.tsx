import { invalidateRequestSession } from '@/api/core/requestSession';
// issue #1587 — the plan window: the rows it lists, a refusal, an uninstall others
// depend on, and the run (progress, done, failure and Retry). The runner is stubbed;
// the plan itself is the real `planPackageChange` over a catalog in recoil.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot, useSetRecoilState, type MutableSnapshot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gPkgBusy, gServerVersion } from '@/recoil/appStore';
import i18n from '@/i18n';
import { PkgPlanDialog } from './PkgPlanDialog';
import type { PlanRequest } from './pkgPlan';
import type { StepProgress } from './pkgLifecycle/runProgress';

const mockRun = jest.fn();
jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgPlanRunner: () => mockRun }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));

const hub = (version: string, extra: object = {}) => ({ version, minServer: '', origin: { from: 'hub', ref: version }, ...extra });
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

const renderDialog = (request: PlanRequest, props: Partial<React.ComponentProps<typeof PkgPlanDialog>> = {}, catalog = CATALOG) => {
    const onClose = jest.fn();
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, catalog);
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

test('an empty download is explained in both the failed row and the alert as the language changes', async () => {
    const name = 'neo-pkg-media';
    const source = 'github.com/machbase/neo-pkg-media@3.3.2';
    const path = '/public/neo-pkg-media';
    const reason = `pkg copy could not download ${source} — ${path} has no files`;
    const failure = { name, reason, issue: { kind: 'empty-copy', source, path } };
    mockRun.mockImplementation(async (_plan, report) => {
        report([{ ...failure, kind: 'update', phase: 1, state: 'failed' }]);
        return { ok: false, failed: failure, completed: 0, log: '' };
    });
    renderDialog({ kind: 'update', name, version: '3.3.2' });
    try {
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update' })); });
        expect(rowTexts()[0][4]).toContain(reason);
        await act(async () => { await i18n.changeLanguage('ko'); });
        for (const message of [rowTexts()[0][4], screen.getByRole('alert').textContent]) {
            expect(message).toContain(source);
            expect(message).toContain(path);
            expect(message).toContain('파일이 없습니다');
            expect(message).not.toContain('could not download');
        }
        expect(mockRun).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('changing language during a run keeps the plan, progress and server error intact', async () => {
    const name = 'neo-pkg-media';
    const reason = 'E_COPY: /public/Media.bin — {{name}} $t(common.close.label)';
    let report: (s: StepProgress[]) => void = () => undefined;
    let finish: (result: unknown) => void = () => undefined;
    mockRun.mockImplementation((_plan, onProgress) => {
        report = onProgress;
        return new Promise((resolve) => (finish = resolve));
    });
    renderDialog({ kind: 'update', name, version: '3.3.2' });
    try {
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update' })); });
        act(() => report([{ name, kind: 'update', phase: 1, state: 'running' }]));
        const plan = JSON.stringify(mockRun.mock.calls[0][0]);
        expect(screen.getByTestId('pkg-plan-progress')).toHaveTextContent('Updating neo-pkg-media — Verify');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('pkg-plan-progress')).toHaveTextContent('neo-pkg-media 업데이트 중 — 검증');
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
        await act(async () => {
            report([{ name, kind: 'update', phase: 1, state: 'failed', reason }]);
            finish({ ok: false, completed: 0, failed: { name, reason }, log: '' });
        });
        expect(rowTexts()[0][4]).toBe('실패 — ' + reason);
        await act(async () => { await i18n.changeLanguage('ja'); });
        expect(screen.getByRole('alert').textContent).toContain(name + ': ' + reason);
        expect(rowTexts()[0][4]).toBe('失敗 — ' + reason);
        expect(mockRun).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(mockRun.mock.calls[0][0])).toBe(plan);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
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
        set(gCatalogAll, [{ name: 'neo-pkg-mailer', github: { description: '' }, versions: [{ version: '1.1.0', minServer: '', origin: { from: 'local', ref: '1.1.0' } }] }] as any);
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
    mockRun.mockResolvedValue({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'services_running', issue: { kind: 'services-running' } }, log: '' });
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

test.each([
    ['ko', 'auth-core 3.0.0 설치', '설치되지 않음', '설치 예정', '다시 작동'],
    ['ja', 'auth-core 3.0.0 をインストール', '未インストール', 'インストール予定', '再び動作します'],
    ['zh', '安装 auth-core 3.0.0', '未安装', '将安装', '恢复运行'],
])('the open repair dialog translates the action and status in %s without running it', async (language, action, missing, pending, repaired) => {
    renderRepair([
        { name: 'neo-pkg-auth-core', github: { description: '' }, versions: [hub('3.0.0')] },
        {
            name: 'neo-pkg-dash', github: { description: '' }, versions: [hub('1.0.0')],
            installed_frontend: true, installed_version: '1.0.0', installed_neoDependencies: { 'neo-pkg-auth-core': '^3.0.0' },
        },
    ]);
    try {
        expect(screen.getByRole('button', { name: 'Install auth-core 3.0.0' })).toBeEnabled();
        await act(async () => { await i18n.changeLanguage(language); });
        expect(screen.getByRole('button', { name: action })).toBeEnabled();
        expect(rowTexts()).toEqual([
            ['neo-pkg-dash', 'v1.0.0', 'v1.0.0', repaired],
            ['neo-pkg-auth-core', missing, 'v3.0.0', pending],
        ]);
        expect(mockRun).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    ['ko', '작동 중단', 'media 없이는 실행할 수 없습니다 (필요한 버전: >=3.2.0 <3.4.0)'],
    ['ja', '動作停止', 'media がないと実行できません (必要なバージョン: >=3.2.0 <3.4.0)'],
    ['zh', '停止运行', '没有 media 将无法运行（需要 >=3.2.0 <3.4.0）'],
])('the uninstall warning in %s preserves the package and version range', async (language, status, why) => {
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-media' });
    try {
        await act(async () => { await i18n.changeLanguage(language); });
        expect(rowTexts()[1]).toEqual([status, 'neo-pkg-player', 'v2.1.0', 'v2.1.0', why]);
        expect(mockRun).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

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

// The run rebuilds the catalog under the window. Until the button is pressed the rows
// follow it; from then on they are what was confirmed.
test('the rows are what holds now until it runs, and what was confirmed from then on', async () => {
    let setCatalog!: (cards: any[]) => void;
    const Catalog = () => {
        setCatalog = useSetRecoilState(gCatalogAll);
        return null;
    };
    let finish!: (outcome: object) => void;
    mockRun.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(
        <RecoilRoot
            initializeState={({ set }) => {
                set(gCatalogAll, CATALOG);
                set(gServerVersion, '8.7.3');
                set(gCatalogStatus, { mode: 'online' });
            }}
        >
            <Catalog />
            <PkgPlanDialog request={{ kind: 'uninstall', name: 'neo-pkg-media' }} onClose={jest.fn()} />
        </RecoilRoot>
    );
    const names = () => rowTexts().map((r) => r[1]);
    expect(names()).toEqual(['neo-pkg-media', 'neo-pkg-player']);

    act(() => setCatalog(CATALOG.filter((c) => c.name !== 'neo-pkg-player')));
    expect(names()).toEqual(['neo-pkg-media']);
    act(() => setCatalog(CATALOG));

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Uninstall anyway' })));
    act(() => setCatalog([]));
    expect(names()).toEqual(['neo-pkg-media', 'neo-pkg-player']);
    await act(async () => finish({ ok: true, completed: 1, log: '' }));
    expect(names()).toEqual(['neo-pkg-media', 'neo-pkg-player']);
});

test('a Retry that cannot start (another command holds the package) leaves the failed run as it was', async () => {
    mockRun.mockResolvedValueOnce({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'services_running', issue: { kind: 'services-running' } }, log: '' }).mockResolvedValueOnce(null);
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-media' });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Uninstall anyway' })));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
    expect(screen.getByRole('alert')).toHaveTextContent('neo-pkg-media still has services running');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
});

// issue #1587 — the server is not what the window said when the button was pressed.
test('the server changed in between: nothing ran, the window says so and asks again', async () => {
    mockRun.mockResolvedValueOnce({ ok: false, completed: 0, outdated: true, log: '' });
    const onFinished = jest.fn();
    renderDialog({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' }, { onFinished });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Update' })));
    expect(screen.getByTestId('pkg-plan-dialog')).toHaveTextContent(/changed/i);
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(onFinished).not.toHaveBeenCalled();
});

test('what is installed could not be read: said in words, with a Retry', async () => {
    mockRun.mockResolvedValueOnce({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'server_unread', issue: { kind: 'server-unread' } }, log: '' });
    renderDialog({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Update' })));
    expect(screen.getByRole('alert')).toHaveTextContent('What is installed on this server could not be read, so nothing was changed. Try again.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
});

const renderLive = (request: PlanRequest) => {
    const live = {} as { catalog: (c: any[]) => void; busy: (b: any) => void };
    const Setters = () => {
        live.catalog = useSetRecoilState(gCatalogAll);
        live.busy = useSetRecoilState(gPkgBusy);
        return null;
    };
    render(
        <RecoilRoot
            initializeState={({ set }) => {
                set(gCatalogAll, CATALOG);
                set(gServerVersion, '8.7.3');
                set(gCatalogStatus, { mode: 'online' });
            }}
        >
            <Setters />
            <PkgPlanDialog request={request} onClose={jest.fn()} />
        </RecoilRoot>
    );
    return live;
};
const failUpdate = async () => {
    mockRun.mockImplementationOnce(async (_plan, onProgress) => {
        onProgress([{ name: 'neo-pkg-media', kind: 'update', state: 'failed', phase: 1, reason: 'no' }]);
        return { ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason: 'no' }, log: '' };
    });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Update' })));
};

// Whether it can still run is for the look right before it (`stillAsPlanned`): it is told which step failed.
test('Retry says which step failed, and what was installed before it', async () => {
    renderLive({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    await failUpdate();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
    expect(mockRun.mock.calls[1][2]).toMatchObject({ redo: { name: 'neo-pkg-media', before: { version: '3.2.0' } } });
});

// The files of the failed step are still there: forgotten, they would be taken for an install.
test('a Retry that is turned away before its first step does not forget which step failed', async () => {
    renderLive({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    await failUpdate();
    const press = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
    for (const reason of ['server_unread', 'hub_unreachable']) {
        mockRun.mockResolvedValueOnce({ ok: false, completed: 0, failed: { name: 'neo-pkg-media', reason }, log: '' });
        await press();
    }
    await press();
    for (const n of [1, 2, 3]) expect(mockRun.mock.calls[n][2]).toMatchObject({ redo: { name: 'neo-pkg-media', before: { version: '3.2.0' } } });
});

test('Retry waits until the list has been read again', async () => {
    const live = renderLive({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    await failUpdate();
    act(() => live.busy({ 'neo-pkg-media': 'update' }));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
    act(() => live.busy({ 'neo-pkg-media': null }));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
});

// The Enter that opened the window is still down: its repeats are not an answer. (A real
// browser presses the focused button on keydown unless that is prevented.)
test('an Enter held down does not press the button the window opens on', () => {
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-media' });
    const button = screen.getByRole('button', { name: 'Uninstall anyway' });
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
});

test('the second click of the double-click that opened it does not close it', () => {
    const { onClose } = renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    const overlay = screen.getByTestId('modal-overlay');
    fireEvent.mouseDown(overlay, { detail: 2 });
    fireEvent.click(overlay, { detail: 2 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(overlay, { detail: 1 });
    expect(onClose).toHaveBeenCalledTimes(1);
});

// issue #1587 — the button runs only what the window has shown and the user has seen.
describe('what the button would do changes while the window is open', () => {
    const withMedia = (versions: object[]) => CATALOG.map((c) => (c.name === 'neo-pkg-media' ? { ...c, versions } : c));

    test('a dependency moves to another version: noticed first, then installed', async () => {
        mockRun.mockResolvedValue({ ok: true, completed: 2, log: '' });
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.2.0' });
        act(() => live.catalog(withMedia([hub('3.3.5'), hub('3.3.2')])));
        expect(screen.getByRole('status')).toHaveTextContent('neo-pkg-media is now v3.3.5, not v3.3.2.');
        expect(screen.queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();

        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Accept change' }), { detail: 1 }));
        // the rest of a double-click lands on the button that took its place
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Install' }), { detail: 2 }));
        expect(mockRun).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Install' }), { detail: 1 }));
        expect(mockRun.mock.calls[0][0].steps[0]).toMatchObject({ name: 'neo-pkg-media', to: '3.3.5' });
    });

    test('changing language never counts as accepting a different version', async () => {
        mockRun.mockResolvedValue({ ok: true, completed: 2, log: '' });
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.2.0' });
        act(() => live.catalog(withMedia([hub('3.3.5'), hub('3.3.2')])));
        try {
            for (const [language, accept] of [['ko', '변경 수락'], ['ja', '変更を承認'], ['zh', '接受更改']]) {
                await act(async () => { await i18n.changeLanguage(language); });
                const status = screen.getByRole('status');
                expect(status).toHaveTextContent('neo-pkg-media');
                expect(status).toHaveTextContent('v3.3.2');
                expect(status).toHaveTextContent('v3.3.5');
                expect(status).not.toHaveTextContent('This changed while');
                expect(screen.getByRole('button', { name: accept })).toBeEnabled();
            }
            fireEvent.click(screen.getByRole('button', { name: '接受更改' }));
            expect(mockRun).not.toHaveBeenCalled();
            await act(async () => { await i18n.changeLanguage('ko'); });
            await act(async () => void fireEvent.click(screen.getByRole('button', { name: '설치' })));
            expect(mockRun).toHaveBeenCalledTimes(1);
            expect(mockRun.mock.calls[0][0].steps[0]).toMatchObject({ name: 'neo-pkg-media', to: '3.3.5', origin: { from: 'hub', ref: '3.3.5' } });
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('Accept change also takes away the notice of an earlier change', async () => {
        mockRun.mockResolvedValueOnce({ ok: false, completed: 0, outdated: true, log: '' });
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.2.0' });
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Install' })));
        expect(screen.getByRole('status')).toHaveTextContent('Something changed on this server');
        act(() => live.catalog(withMedia([hub('3.3.5'), hub('3.3.2')])));
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Accept change' })));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    test('changed and changed back: nothing to notice', () => {
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video' });
        act(() => live.catalog(withMedia([hub('3.3.5')])));
        act(() => live.catalog(CATALOG));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
    });

    test('something else in the catalog changes: nothing to notice', () => {
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video' });
        act(() => live.catalog([...CATALOG, { name: 'neo-pkg-other', github: { description: '' }, versions: [hub('9.0.0')] }]));
        expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
    });

    test('an uninstall turns out to break a package: it is named before it can go on', async () => {
        const live = renderLive({ kind: 'uninstall', name: 'neo-pkg-media' });
        act(() => live.catalog(CATALOG.filter((c) => c.name !== 'neo-pkg-player')));
        expect(screen.getByRole('button', { name: 'Uninstall' })).toBeEnabled(); // fewer warnings need no answer
    });

    test('…the other way round', async () => {
        const live = renderLive({ kind: 'uninstall', name: 'neo-pkg-player' });
        const user = { name: 'neo-pkg-wall', github: { description: '' }, versions: [], installed_frontend: true, installed_version: '1.0.0', installed_neoDependencies: { 'neo-pkg-player': '^2.0.0' } };
        act(() => live.catalog([...CATALOG, user]));
        expect(screen.getByRole('status')).toHaveTextContent('neo-pkg-wall needs player.');
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Accept change' })));
        expect(screen.getByRole('button', { name: 'Uninstall anyway' })).toBeEnabled();
        expect(mockRun).not.toHaveBeenCalled();
    });

    test('blocked for a moment, then as it was: no question; blocked, then another version: a question', () => {
        const live = renderLive({ kind: 'install', name: 'neo-pkg-dashboard-video' });
        const without = CATALOG.filter((c) => c.name !== 'neo-pkg-dashboard-video');
        act(() => live.catalog(without));
        expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled();
        act(() => live.catalog(CATALOG));
        expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
        act(() => live.catalog(without));
        act(() => live.catalog([...without, { name: 'neo-pkg-dashboard-video', github: { description: '' }, versions: [hub('1.3.0')] }]));
        expect(screen.getByRole('button', { name: 'Accept change' })).toBeEnabled();
    });
});

test('a window that had to wait for the hub takes the focus once it can be answered', () => {
    const live = renderLive({ kind: 'install', name: 'neo-pkg-late' });
    expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled();
    act(() => live.catalog([...CATALOG, { name: 'neo-pkg-late', github: { description: '' }, versions: [hub('1.0.0')] }]));
    expect(screen.getByRole('button', { name: 'Install' })).toHaveFocus();
});

test('another command holds the package: it cannot be pressed, and says why', () => {
    const live = renderLive({ kind: 'update', name: 'neo-pkg-media', version: '3.3.2' });
    act(() => live.busy({ 'neo-pkg-media': 'stop' }));
    expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Another command is still working on neo-pkg-media.');
    act(() => live.busy({ 'neo-pkg-media': null }));
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
});

test('removed, though its own script failed: nothing to try again', async () => {
    mockRun.mockImplementation(async (_plan, onProgress) => {
        onProgress([{ name: 'neo-pkg-player', kind: 'uninstall', state: 'failed', phase: 2, reason: 'boom' }]);
        return { ok: false, completed: 0, failed: { name: 'neo-pkg-player', reason: 'boom', gone: true }, log: '' };
    });
    renderDialog({ kind: 'uninstall', name: 'neo-pkg-player' });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Uninstall' })));
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing is left to try again.');
    expect(screen.getByTestId('pkg-plan-progress')).toHaveTextContent('neo-pkg-player was removed, but not cleanly');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});

test('an update says when a package that might not work with it cannot be read', () => {
    const lost = { name: 'neo-pkg-lost', github: { description: '' }, versions: [], installed_frontend: true, installed_version: '', installed_invalid: 'boom', installed_needsUnread: true };
    const live = renderLive({ kind: 'update', name: 'neo-pkg-media' });
    act(() => live.catalog([...CATALOG, lost]));
    expect(screen.getByText(/^The package\.json of neo-pkg-lost cannot be read, so whether it works with neo-pkg-media v[\d.]+ is not known\.$/)).toBeInTheDocument();
});

test('a repair of a package that is gone: refused, under its own name', () => {
    render(
        <RecoilRoot>
            <PkgPlanDialog request={{ kind: 'repair', name: 'neo-pkg-nowhere' }} onClose={jest.fn()} />
        </RecoilRoot>
    );
    expect(screen.getByRole('button', { name: 'Repair' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Uninstall' })).not.toBeInTheDocument();
});

test('a completed removal still shows the hook error but cannot uninstall a replacement', async () => {
    const name = 'neo-pkg-media';
    const reason = 'Uninstall hook exited with 1. Package files were removed.';
    mockRun.mockImplementationOnce(async (_plan, report) => {
        report([{ name, kind: 'uninstall', state: 'failed', phase: 2, reason }]);
        return { ok: false, completed: 0, failed: { name, reason, gone: true }, log: '' };
    });
    renderDialog({ kind: 'uninstall', name });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Uninstall anyway' })); });
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Re-check status/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
});

test('an unverified dependency requires manual recovery instead of offering to run it again', async () => {
    const name = 'neo-pkg-media';
    mockRun.mockImplementationOnce(async (_plan, report) => {
        report([{ name, kind: 'update', state: 'failed', phase: 3, reason: 'missing receipt' }]);
        return { ok: false, completed: 0, failed: { name, reason: 'missing receipt', needsRecovery: true }, log: '' };
    });
    renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install' })); });
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByText(/Re-check status/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
    expect(mockRun).toHaveBeenCalledTimes(1);
});

test('a confirmation opened by a previous login cannot start a plan', async () => {
    const { onClose } = renderDialog({ kind: 'install', name: 'neo-pkg-dashboard-video' });
    invalidateRequestSession();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install' })); });
    expect(mockRun).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('a failed same-build retry cannot replay the old permission after install succeeded', async () => {
    const name = 'neo-pkg-media';
    mockRun.mockImplementationOnce(async (_plan, report) => {
        report([{ name, kind: 'update', state: 'failed', phase: 4 }]);
        return { ok: false, completed: 0, failed: { name, reason: 'start exited with 1' }, log: '' };
    });
    renderDialog({ kind: 'update', name, version: '3.2.0', retryPublication: true }, {}, [{ ...CATALOG[0], installed_unpublished: true }]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('start exited with 1');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('alert')).not.toHaveTextContent('Retry picks up');
});
