import './PkgDetailChecks.scss';
import { useMemo, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { Button, Dropdown } from '@/design-system/components';
import type { APP_INFO } from '@/api/repository/appStore';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { isCurUserEqualAdmin } from '@/utils';
import { applyOfflineEligibility, comparePkgVersions, computeEligibility } from '@/utils/version/utils';
import { defaultTarget, packageStatus, planPackageChange, type PlanRequest } from './pkgPlan';
import { dependentWhy, installedChecks, planChecks, planHint, serverName, statusText, ver, type CheckLine } from './pkgPlanText';
import { usePlanState } from './usePlanState';
import { PkgPlanDialog } from './PkgPlanDialog';
import type { PlanRunOutcome } from './pkgLifecycle/usePkgCommand';

// issue #1587 — the package detail, in the shape of the final design (2m): the version
// picker and the action at the right of the header, and under the header one box with
// the checks for the version in the picker — the server range and the packages it
// needs on the left, the packages that use it on the right, and the fix when an
// installed package is missing something.
//
// The picker's value lives in the page (info.tsx) because two parts read it: the header
// actions and the box. Both derive everything else from it through `usePkgDetail`.

const MARK = { ok: '✓', bad: '✕', add: '+', up: '↑', off: '·' } as const;

const sameVersion = (a?: string, b?: string) => !!a && !!b && (a === b || comparePkgVersions(a, b) === 0);

/** What the detail page shows for `app` with `picked` in the version picker. */
function usePkgDetail(app: APP_INFO, picked: string | undefined) {
    const serverVersion = useRecoilValue(gServerVersion);
    const online = useRecoilValue(gCatalogStatus).mode === 'online';
    const state = usePlanState(app);
    const installed = !!app.installed_frontend;
    const installedVersion = installed ? app.installed_version : undefined;
    const mode: 'install' | 'update' = installed ? 'update' : 'install';
    const status = useMemo(() => packageStatus(state, app.name), [state, app.name]);
    // The tab keeps the card it was opened with. A package no catalog lists — one put in
    // by hand, say — has a card only while it is installed; once it is removed, that
    // card's versions describe nothing anyone can fetch, so nothing is offered.
    const all = useRecoilValue(gCatalogAll);
    const gone = !installed && all.length > 0 && !all.some((c) => c.name === app.name && !c.stray);

    // The rows the card's version menu shows, minus the installed and older ones; for an
    // installed package the installed version heads the list, so the picker can say
    // "this is what you have" (and the action is Uninstall).
    const choices = useMemo(
        () =>
            gone
                ? []
                : applyOfflineEligibility(computeEligibility(app.versions ?? [], serverVersion, installedVersion), online, installedVersion).rows.filter(
                      (r) => r.state !== 'current' && r.state !== 'belowCurrent'
                  ),
        [gone, app.versions, serverVersion, installedVersion, online]
    );
    const options = useMemo(
        () => [
            ...(installedVersion ? [{ label: `${ver(installedVersion)} · installed`, value: installedVersion }] : []),
            ...choices.map((r) => ({ label: `${ver(r.version)}${r.source === 'local' ? ' · local' : ''}`, value: r.version })),
        ],
        [installedVersion, choices]
    );
    // Not installed: the version the Install button would take. Installed: what is there —
    // unless it no longer runs on this server and a version that does exists (the picker
    // then already holds the way out).
    const fallback = useMemo(() => {
        if (!installed) return gone ? undefined : (defaultTarget(state, 'install', app.name) ?? choices[0]?.version);
        if (status.level === 'warn' && status.code === 'serverRange' && status.fix && 'version' in status.fix && status.fix.version) return status.fix.version;
        return installedVersion;
    }, [installed, gone, state, app.name, choices, status, installedVersion]);
    const version = picked && options.some((o) => o.value === picked) ? picked : fallback;
    const isCurrent = installed && sameVersion(version, installedVersion);
    const plan = useMemo(
        () => (version && !isCurrent ? planPackageChange(state, { kind: mode, name: app.name, version }) : undefined),
        [state, mode, app.name, version, isCurrent]
    );
    return { serverVersion, state, installed, installedVersion, mode, status, options, version, isCurrent, plan };
}

/** The header's right end: the version picker and the one action for it. */
export const PkgDetailActions = ({
    app,
    picked,
    onPick,
    onFinished,
}: {
    app: APP_INFO;
    picked?: string;
    onPick: (version: string) => void;
    onFinished?: (outcome: PlanRunOutcome) => void;
}) => {
    const isAdmin = isCurUserEqualAdmin();
    const { mode, options, version, isCurrent, plan, installed } = usePkgDetail(app, picked);
    const [dialog, setDialog] = useState<{ request: PlanRequest; key: number } | null>(null);
    const open = (request: PlanRequest) => setDialog({ request, key: Date.now() });

    return (
        <div className="pkg-detail-actions" data-testid="package-actions" onClick={(e) => e.stopPropagation()}>
            {options.length > 0 && (
                <Dropdown.Root options={options} value={version} onChange={onPick} className="pkg-detail-actions-picker">
                    <Dropdown.Trigger className="pkg-detail-actions-trigger" data-testid="package-version-picker" />
                    <Dropdown.Menu>
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
            )}
            {isAdmin &&
                (isCurrent ? (
                    <Button variant="secondary" size="sm" onClick={() => open({ kind: 'uninstall', name: app.name })}>
                        Uninstall
                    </Button>
                ) : (
                    version && (
                        <Button variant="primary" size="sm" disabled={!plan || !!plan.blocked} onClick={() => open({ kind: mode, name: app.name, version })}>
                            {installed ? 'Update' : 'Install'}
                        </Button>
                    )
                ))}
            {dialog && <PkgPlanDialog key={dialog.key} request={dialog.request} card={app} onClose={() => setDialog(null)} onFinished={onFinished} />}
        </div>
    );
};

const Lines = ({ lines }: { lines: CheckLine[] }) => (
    <>
        {lines.map((c, i) => (
            <div key={i} className={`pkg-detail-checks-line pkg-detail-checks-line--${c.mark}`}>
                <span className="pkg-detail-checks-mark">{MARK[c.mark]}</span>
                <span>{c.text}</span>
            </div>
        ))}
    </>
);

/** The box under the header: the checks for the version in the picker, and the fix. */
export const PkgDetailChecks = ({ app, picked, onFinished }: { app: APP_INFO; picked?: string; onFinished?: (outcome: PlanRunOutcome) => void }) => {
    const isAdmin = isCurUserEqualAdmin();
    const { serverVersion, state, installed, installedVersion, status, version, isCurrent, plan } = usePkgDetail(app, picked);
    // The box's only action is the fix, which repairs THIS package (the window is about it).
    const [dialog, setDialog] = useState<{ request: PlanRequest; key: number } | null>(null);
    const open = (request: PlanRequest) => setDialog({ request, key: Date.now() });

    const now = installed ? installedChecks(state, app.name) : [];
    const picks = plan ? planChecks(plan, state) : [];
    const hint = plan ? planHint(plan, serverVersion) : undefined;
    const server = serverName(serverVersion);

    let left: CheckLine[];
    let right: React.ReactNode;
    if (installed) {
        // What is installed, on the left; on the right who uses it — or, when the picker
        // holds another version, that version's checks (its own "Used by" lines included).
        left = now.filter((c) => c.group !== 'users');
        right = isCurrent ? (
            <>
                <div className="pkg-detail-checks-sect">Used by</div>
                <Lines lines={now.filter((c) => c.group === 'users')} />
            </>
        ) : (
            <>
                <div className="pkg-detail-checks-note">{`Selected version: ${ver(version)}`}</div>
                <Lines lines={picks} />
                {hint && <Lines lines={[{ mark: 'off', text: hint }]} />}
            </>
        );
    } else {
        left = picks.filter((c) => c.group !== 'users');
        if (plan && !left.some((c) => c.group === 'deps')) left = [...left, { mark: 'ok', text: 'No dependencies', group: 'deps' }];
        // as the window's rows: one that was missing the package gets it, it does not "keep" working
        const affected: CheckLine[] = (plan?.dependents ?? []).map((d) => ({ mark: d.ok ? 'ok' : 'bad', text: `${d.name} ${ver(d.version)}: ${dependentWhy(d, state)}` }));
        right = (
            <>
                <Lines lines={[...picks.filter((c) => c.group === 'users'), ...affected]} />
                {hint && <Lines lines={[{ mark: 'off', text: hint }]} />}
            </>
        );
    }

    // An installed package that is missing something: the sentence, and the fix.
    const words = statusText(status, serverVersion);
    const fix = status.level === 'err' ? status.fix : undefined;
    // "Repair", as on the card: it opens the window that repairs this package and lists what that takes.
    const fixLabel = fix ? 'Repair' : undefined;
    const showStatus = installed && (status.level === 'err' || (status.level === 'warn' && status.code === 'invalid'));

    return (
        <div className="pkg-detail-checks" data-testid="package-checks" onClick={(e) => e.stopPropagation()}>
            <div className="pkg-detail-checks-title">
                {/* installed: the checks are about what is installed; the picker's version gets its own column */}
                {installed ? `Checks for ${ver(installedVersion)}` : version ? `Checks for ${ver(version)}` : 'Checks'}
                <span>{installed ? `installed · server ${server}` : `on this server · ${server}`}</span>
            </div>
            {version ? (
                <div className="pkg-detail-checks-cols">
                    <div className="pkg-detail-checks-col">
                        <Lines lines={left} />
                    </div>
                    <div className="pkg-detail-checks-col">{right}</div>
                </div>
            ) : (
                <div className="pkg-detail-checks-note">No version in the catalog can be installed here.</div>
            )}
            {showStatus && (
                <div className={`pkg-detail-checks-status pkg-detail-checks-status--${status.level}`} data-testid="package-checks-status">
                    <span>{words.title}</span>
                    {isAdmin && fix && fixLabel && (
                        <Button variant="primary" size="sm" onClick={() => open(fix)}>
                            {fixLabel}
                        </Button>
                    )}
                </div>
            )}
            {dialog && <PkgPlanDialog key={dialog.key} request={dialog.request} card={app} onClose={() => setDialog(null)} onFinished={onFinished} />}
        </div>
    );
};
