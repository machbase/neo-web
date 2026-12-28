import { useTranslation } from 'react-i18next';
import './PkgVersionMenu.scss';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LuArrowUp, LuCheck, LuMinus, LuPlus, LuX } from 'react-icons/lu';
import { VscEdit, VscDebugDisconnect } from 'react-icons/vsc';
import { Button, ContextMenu, Input } from '@/design-system/components';
import { useExperiment } from '@/hooks/useExperiment';
import type { APP_INFO } from '@/api/repository/appStore';
import { stripVPrefix, type PkgVersionRow } from '@/utils/version/utils';
import { defaultTarget, isRefused, planPackageChange, type Plan, type PlanRequest } from './pkgPlan';
import { installedChecks, planChecks, planHint, serverName, ver, type CheckLine } from './pkgPlanText';
import { usePlanState } from './usePlanState';

type Props = {
    isOpen: boolean;
    position: { x: number; y: number };
    mode: 'install' | 'update';
    serverVersion: string;
    /**
     * `false` once the hub is known to be unreachable (issue #1452). The rows arrive already masked, but
     * `selectable: false` alone cannot say WHY — this separates "requires a newer
     * server" from "the download source is unreachable". Defaults to `true` so
     * callers that never go offline keep the original rendering.
     */
    online?: boolean;
    /** The card the menu belongs to: its plan is what the right pane checks (issue #1587). */
    card: APP_INFO;
    rows: PkgVersionRow[];
    /** The bottom buttons: a listed version, a typed tag, or the package's removal. */
    onPick: (request: PlanRequest) => void;
    /** The package is installed and the user may remove it: Uninstall, at the left of the last row (#1610). */
    canUninstall?: boolean;
    /** A command works on the package: it cannot be removed meanwhile. */
    isBusy?: boolean;
    onClose: () => void;
};

/** The dot beside a version: fits (green), server range or source (amber), dependencies (red), not known yet (grey). */
type Fit = 'ok' | 'warn' | 'bad' | 'waiting';
const fitOfPlan = (plan: Plan): Fit => {
    const code = plan.blocked?.code;
    if (!code) return 'ok';
    if (code === 'waiting') return 'waiting';
    return code === 'conflict' || code === 'breaks' || code === 'unknown' ? 'bad' : 'warn';
};

const MARK = { ok: LuCheck, bad: LuX, add: LuPlus, up: LuArrowUp, off: LuMinus } as const;

const Checks = ({ lines }: { lines: CheckLine[] }) => (
    <div className="pkg-version-menu-checks">
        {lines.map((c, i) => {
            const Mark = MARK[c.mark];
            return (
                <div key={i} className={`pkg-version-menu-check pkg-version-menu-check--${c.mark}`}>
                    <Mark size={14} className="pkg-version-menu-check-mark" aria-hidden />
                    <span>{c.text}</span>
                </div>
            );
        })}
    </div>
);

/** `picked` for the "Other version…" row. */
const OTHER = '__other__';

/**
 * Version selection for AppStore install/update (issue #1369), in two panes
 * (issue #1587): the versions on the left, each with a dot for whether it can go on
 * this server as things stand; the picked version's checks on the right — its server
 * range, the packages it needs and the installed packages that use it — with the
 * button that does it. A version whose plan changes no other package runs at once;
 * one that does opens the window that lists them.
 *
 * The button sits in the menu's last row, at the right, what it will do is said under the checks; Uninstall
 * is at the left of it, whatever versions there are — also when there is none (#1610).
 *
 * In experiment mode the list ends with "Other version…": picking it turns the right
 * pane into a field for an arbitrary tag (e.g. a `-dev` build) that isn't in the
 * catalog, and the same bottom button acts on it. Such a tag always asks first.
 */
export const PkgVersionMenu = ({ isOpen, position, mode, serverVersion, online = true, card, rows, onPick, canUninstall = false, isBusy = false, onClose }: Props) => {
    const { t } = useTranslation();
    const { getExperiment } = useExperiment();
    const state = usePlanState(card);
    const [custom, setCustom] = useState('');
    const plans = useMemo(() => {
        const out = new Map<string, Plan>();
        for (const row of rows) out.set(row.version, planPackageChange(state, { kind: mode, name: card.name, version: row.version }));
        return out;
    }, [rows, state, mode, card.name]);
    // "default" is the version the card's own button would take: the newest whose whole
    // plan goes through — not merely the newest the server range allows, which may be
    // one the plan refuses (it would break a package that uses this one, say).
    const planDefault = useMemo(() => {
        const v = defaultTarget(state, mode, card.name);
        const plan = v ? plans.get(v) : undefined;
        return plan && !isRefused(plan) ? v : undefined;
    }, [state, mode, card.name, plans]);
    const initial =
        rows.find((r) => r.version === planDefault) ??
        rows.find((r) => r.selectable && !plans.get(r.version)?.blocked) ??
        rows.find((r) => r.selectable) ??
        rows[0];
    // `OTHER` is the "Other version…" row (experiment mode): a typed tag instead of a listed version.
    const [picked, setPicked] = useState<string | undefined>(initial?.version ?? (rows.length === 0 ? OTHER : undefined));

    // KEYBOARD: the menu is drawn at the end of the page (a portal), far from the ▾ that
    // opened it in the Tab order, so without this a keyboard user could open it and never
    // reach it. Opening puts focus on the picked row; closing hands it back to the opener.
    const rootRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!isOpen) return;
        const opener = document.activeElement as HTMLElement | null;
        // (the Other version field may already have it — autoFocus when it opens picked)
        if (!rootRef.current?.contains(document.activeElement)) {
            const first =
                rootRef.current?.querySelector<HTMLElement>('.pkg-version-menu-row--selected') ??
                rootRef.current?.querySelector<HTMLElement>('.pkg-version-menu-row') ??
                rootRef.current?.querySelector<HTMLElement>('button:not(:disabled)');
            first?.focus();
        }
        return () => {
            const now = document.activeElement;
            if (opener && document.contains(opener) && (!now || now === document.body || rootRef.current?.contains(now))) opener.focus();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);
    if (!isOpen) return null;

    const experiment = getExperiment();
    const other = experiment && picked === OTHER;
    const typed = custom.trim();

    const row = other ? undefined : rows.find((r) => r.version === picked);
    const plan = row ? plans.get(row.version) : undefined;
    // a typed tag, judged by the same plan as the listed ones: one the catalog has is that version
    const typedPlan = other && typed ? planPackageChange(state, { kind: mode, name: card.name, tag: typed }) : undefined;
    const canRun = other ? !!typedPlan && !typedPlan.blocked : !!row && !!plan && row.selectable && !plan.blocked;
    const target = other ? typed : row ? stripVPrefix(row.version) : '';
    const label = row?.state === 'current' ? t('pkg-plan.completed-install.label') : target
        ? t(mode === 'install' ? 'pkg-version.target-install.label' : 'pkg-version.target-update.label', { version: target })
        : t(mode === 'install' ? 'app-card.install.label' : 'app-card.update.label');
    const hint = other
        ? typedPlan && !typedPlan.unlisted
            ? planHint(typedPlan, serverVersion, t)
            : t('pkg-version.confirm.hint')
        : !row || !plan
          ? ''
          : row.state === 'current'
            ? t('pkg-version.installed.hint')
            : row.state === 'belowCurrent'
              ? t('pkg-version.older.hint')
              : planHint(plan, serverVersion, t);
    const run = () => {
        if (!canRun) return;
        if (other) onPick({ kind: mode, name: card.name, tag: typed });
        else if (row) onPick({ kind: mode, name: card.name, version: row.version });
        onClose();
    };
    const uninstall = () => {
        if (isBusy) return;
        onPick({ kind: 'uninstall', name: card.name });
        onClose();
    };

    return (
        <ContextMenu isOpen={isOpen} position={position} onClose={onClose} data-testid="pkg-version-menu">
            <div className="pkg-version-menu" ref={rootRef}>
                <div className="pkg-version-menu-header">
                    <span>{card.name}</span>
                    <span>
                        {t('pkg-version.server.label')} <strong>{serverName(serverVersion, t)}</strong>
                    </span>
                </div>
                {!online && (
                    <div className="pkg-version-menu-offline">
                        <VscDebugDisconnect size={12} />
                        <span>{t('pkg-version.offline-help.label')}</span>
                    </div>
                )}
                <div className="pkg-version-menu-panes" onClick={(e) => e.stopPropagation()}>
                    <div className="pkg-version-menu-list">
                        {rows.length === 0 && (
                            <div className="pkg-version-menu-empty">
                                {t(experiment ? 'pkg-version.empty-experiment.label' : 'pkg-version.empty.label')}
                            </div>
                        )}
                        {/* `row.version` is a safe key: it is the version's id, and the catalog has
                            one row per id however the hub and an archive spell it (mergeVersions). */}
                        {rows.map((r) => {
                            const fit = fitOfPlan(plans.get(r.version) as Plan);
                            const dim = r.state === 'current' || r.state === 'belowCurrent' || fit !== 'ok';
                            return (
                                <button
                                    type="button"
                                    key={r.version}
                                    className={`pkg-version-menu-row${r.version === picked ? ' pkg-version-menu-row--selected' : ''}${dim ? ' pkg-version-menu-row--dim' : ''}`}
                                    onClick={() => setPicked(r.version)}
                                >
                                    <span className="pkg-version-menu-ver" title={stripVPrefix(r.version)}>{stripVPrefix(r.version)}</span>
                                    <span className="pkg-version-menu-tags">
                                        {r.version === planDefault && <span className="pkg-version-menu-badge pkg-version-menu-badge--default">{t('pkg-version.default.label')}</span>}
                                        {r.state === 'current' && <span className="pkg-version-menu-badge pkg-version-menu-badge--current">{t('pkg-version.current.label')}</span>}
                                        {/* Shown online too: with a local archive present the menu
                                            mixes "local 1.2.0" and "hub 1.3.0" in one list, and the
                                            user should see which one is on this machine. */}
                                        {r.origin.from === 'local' && <span className="pkg-version-menu-badge pkg-version-menu-badge--local">{t('pkg-version.local.label')}</span>}
                                    </span>
                                    {/* drawn before the version (its order), read after it */}
                                    <span
                                        className={`pkg-version-menu-dot pkg-version-menu-dot--${r.state === 'current' ? 'ok' : fit}`}
                                        role="img"
                                        aria-label={t(`pkg-version.fit.${fit}.aria-label`)}
                                    />
                                </button>
                            );
                        })}
                        {experiment && (
                            <button
                                type="button"
                                className={`pkg-version-menu-row pkg-version-menu-row--other${other ? ' pkg-version-menu-row--selected' : ''}`}
                                onClick={() => setPicked(OTHER)}
                            >
                                <VscEdit size={12} />
                                <span>{t('pkg-version.custom.label')}…</span>
                                <span className="pkg-version-menu-tags">
                                    <span className="pkg-version-menu-dev">{t('pkg-version.development.label')}</span>
                                </span>
                            </button>
                        )}
                    </div>
                    <div className="pkg-version-menu-side">
                        {other ? (
                            <>
                                <div className="pkg-version-menu-side-title">{t('pkg-version.custom.label')}</div>
                                <Input
                                    fullWidth
                                    size="sm"
                                    autoFocus
                                    placeholder={t('pkg-version.example.label')}
                                    aria-label={t(mode === 'install' ? 'pkg-version.custom-install.label' : 'pkg-version.custom-update.label')}
                                    value={custom}
                                    onChange={(e) => setCustom(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key !== 'Enter') return;
                                        // Without this the same Enter also presses the confirm button the
                                        // window focuses as it opens, and the run starts unasked.
                                        e.preventDefault();
                                        run();
                                    }}
                                />
                                <Checks
                                    lines={
                                        typedPlan && !typedPlan.unlisted && typedPlan.target
                                            ? planChecks(typedPlan, state, t)
                                            : [{ mark: 'off', text: t('pkg-version.unknown-checks.message'), group: 'server' }]
                                    }
                                />
                            </>
                        ) : row && plan ? (
                            <>
                                <div className="pkg-version-menu-side-sect">{t('pkg-version.checks.title')}</div>
                                <Checks lines={planChecks(plan, state, t)} />
                            </>
                        ) : rows.length === 0 && card.installed_frontend ? (
                            <>
                                <div className="pkg-version-menu-side-title">{card.installed_version ? `${ver(card.installed_version)} · ${t('pkg-version.installed.label')}` : `${t('pkg-plan.completed-install.label')}, ${t('pkg-version.unknown-version.label')}`}</div>
                                <div className="pkg-version-menu-side-sect">{t('pkg-version.checks.title')}</div>
                                <Checks lines={installedChecks(state, card.name, t)} />
                            </>
                        ) : (
                            <div className="pkg-version-menu-empty">{t('pkg-version.pick.hint')}</div>
                        )}
                        {hint && <div className="pkg-version-menu-hint">{hint}</div>}
                    </div>
                </div>
                {/* The last row: Uninstall at the left, the picked version's button at the right. */}
                {(row || other || canUninstall) && (
                    <div className="pkg-version-menu-foot" onClick={(e) => e.stopPropagation()}>
                        {canUninstall && (
                            <Button variant="secondary" size="sm" className="pkg-version-menu-uninstall" disabled={isBusy} onClick={uninstall}>
                                {t('app-card.uninstall.label')}
                            </Button>
                        )}
                        {(row || other) && (
                            <Button variant={row?.state === 'current' ? 'secondary' : 'primary'} size="sm" className="pkg-version-menu-run" disabled={!canRun} onClick={run}>
                                {label}
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </ContextMenu>
    );
};
