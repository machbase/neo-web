import { JobRecovery } from './JobRecovery';
import { useTranslation } from 'react-i18next';
import { useTabSelector, useTabRuntimeCommands } from '@/features/tabs/runtime';
import './item.scss';
import { APP_INFO, PKG_STATUS } from '@/api/repository/appStore';
import { useMemo, useState } from 'react';
import { MdVerified } from 'react-icons/md';
import { VscArchive, VscChevronDown, VscWarning } from 'react-icons/vsc';
import { useRecoilValue } from 'recoil';
import { isCurUserEqualAdmin } from '@/utils';
import { gActivePkgView, gCatalogStatus, gOpenPkgViews, gPkgBusy, gPkgHealth, gServerVersion } from '@/recoil/appStore';
import { Loader } from '@/components/loader';
import { Side } from '@/design-system/components';
import { applyOfflineEligibility, computeEligibility, resolveActionSource, stripVPrefix } from '@/utils/version/utils';
import { useExperiment } from '@/hooks/useExperiment';
import { usePkgCommand } from './pkgLifecycle/usePkgCommand';
import { showPkgPlanNotice, showStrayRemoveNotice } from './pkgPlanNotice';
import { useStrayRemove } from './pkgLifecycle/useStrayRemove';
import { strayDisplayPath } from './pkgLifecycle/strayRemove';
import { ConfirmCommandModal, type ConfirmableCommand } from './ConfirmCommandModal';
import { PkgVersionMenu } from './PkgVersionMenu';
import { sameRelease, obtainable, defaultTarget, packageStatus, statusRequest, unreadManifest, type PkgStatus, type PlanRequest } from './pkgPlan';
import { statusText } from './pkgPlanText';
import { usePlanState } from './usePlanState';
import { ServiceSummaryChip } from './ServiceSummaryChip';
import { PkgIcon } from './PkgIcon';
import { APP_STORE_TAB_TYPE, APP_VIEW_TAB_TYPE, useAppStoreTabs } from './appTabs';
import { probePkgHtml } from './pkgHtml';
import { useOpenPkgView } from './pkgViews';

type RunSwitchProps = {
    on: boolean;
    onClick: (e: React.MouseEvent) => void;
    loading?: boolean;
    disabled?: boolean;
};

const RunSwitch = ({ on, onClick, loading, disabled }: RunSwitchProps) => {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            title={t(on ? 'app-card.stop.label' : 'app-card.start.label')}
            className={`app-store-item-switch${on ? ' app-store-item-switch--on' : ''}${loading ? ' app-store-item-switch--loading' : ''}`}
            onClick={onClick}
            disabled={disabled || loading}
            aria-pressed={on}
        >
            <span className="app-store-item-switch-thumb">{loading ? <Loader width="6px" height="6px" /> : null}</span>
        </button>
    );
};

type TextActionProps = {
    label: string;
    onClick: (e: React.MouseEvent) => void;
    loading?: boolean;
    disabled?: boolean;
    variant?: 'default' | 'primary' | 'danger';
};

const TextAction = ({ label, onClick, loading, disabled, variant = 'default' }: TextActionProps) => (
    <button
        type="button"
        className={`app-store-item-text-action app-store-item-text-action--${variant}`}
        onClick={onClick}
        disabled={disabled || loading}
    >
        {loading ? <Loader width="12px" height="12px" /> : label}
    </button>
);

type SplitActionProps = {
    label: string;
    onPrimary: (e: React.MouseEvent) => void;
    onToggle: (e: React.MouseEvent) => void;
    loading?: boolean;
    disabled?: boolean;
    // Disables the primary action while leaving the caret usable — for the case
    // where the catalog offers no default target but the menu still has something
    // to offer (the experiment-mode custom-version input).
    primaryDisabled?: boolean;
    variant?: 'primary' | 'update';
    /** Tooltip on the primary button. */
    title?: string;
};

// Install/Update split button (issue #1369): primary applies the default target,
// the caret opens the version-selection menu.
const SplitAction = ({ label, onPrimary, onToggle, loading, disabled, primaryDisabled, variant = 'primary', title }: SplitActionProps) => {
    const { t } = useTranslation();
    return (
        <div className={`app-store-item-split app-store-item-split--${variant}`}>
            <button type="button" className="app-store-item-split-main" onClick={onPrimary} disabled={disabled || loading || primaryDisabled} title={title}>
                {loading ? <Loader width="12px" height="12px" /> : label}
            </button>
            <button type="button" className="app-store-item-split-caret" onClick={onToggle} disabled={disabled || loading} aria-label={t('app-card.select-version.label')}>
                <VscChevronDown size={12} />
            </button>
        </div>
    );
};

export const AppItem = ({ pItem, refresh, onPlan }: { refresh?: (removed?: string) => void; pItem: APP_INFO; onPlan: (request: PlanRequest) => void }) => {
    const { t } = useTranslation();
    const isInstalled = !!pItem?.installed_frontend;
    const sServerVersion = useRecoilValue(gServerVersion);

    const sCatalogStatus = useRecoilValue(gCatalogStatus);
    // issue #1452 — the version gating asks one binary question: is a hub download
    // ruled out?
    const isHubUsable = sCatalogStatus.mode !== 'offline';
    const installedVersion = isInstalled ? pItem?.installed_version : undefined;

    // issue #1369: classify the hub `versions[]` against the current server version
    // and the installed version → eligible set, default install/update targets,
    // and server-downgrade incompatibility. Replaces the old single-`latest_version`
    // SemVer compare; minServer-aware throughout.
    //
    // issue #1452: then drop the rows that cannot be fetched right now. With the
    // hub unreachable only locally archived versions are installable, and the
    // default install/update targets are RECOMPUTED over what survives — without
    // that the card would keep advertising `Update ↑v<hub version>` and the click
    // would fail on a GitHub request that cannot leave the network.
    const eligibility = useMemo(
        () =>
            applyOfflineEligibility(computeEligibility(pItem?.versions ?? [], sServerVersion, installedVersion), isHubUsable, installedVersion),
        [pItem?.versions, sServerVersion, installedVersion, isHubUsable]
    );

    const canRetry = installedVersion && pItem.installed_unpublished &&
        pItem.versions?.some(v => sameRelease(v.version, installedVersion) && obtainable(v, sCatalogStatus.mode));
    const hasUpdate = isInstalled && !unreadManifest(pItem.installed_invalid) && !!eligibility.defaultUpdate;
    const canInstall = !!eligibility.defaultInstall; // false when every version is ineligible

    // In experiment mode the version menu carries a free-form "Other version…"
    // row, so it is worth opening even when the catalog offers no installable
    // target. That happens whenever versions[] is empty — most commonly because
    // the package's only GitHub release is a pre-release, which `releases/latest`
    // skips, so the hub publishes no version at all. Without this the caret never
    // renders and the row is unreachable, leaving the package impossible to
    // install from the UI.
    //
    // Besides this, experiment mode only picks which hub file the catalog reads
    // (issue #1584, `fetchPkgHubList`).
    const { getExperiment } = useExperiment();
    const canPickCustomVersion = getExperiment();

    // issue #1587 — the same rules as the install plan, asked about what is installed
    // NOW: a package it needs is missing or out of range, the installed version is
    // outside this server's range, or (not installed) what the install would bring
    // along. Shown in place of the description, with a dot on the icon for the
    // serious ones and, when there is a fix, a button that runs it. Replaces the
    // `incompatible` chip, which said only the server half of this.
    const planState = usePlanState(pItem);
    const status: PkgStatus = useMemo(() => (pItem?.stray || !pItem?.name ? { level: 'ok' } : packageStatus(planState, pItem.name)), [planState, pItem]);
    const statusWords = statusText(status, sServerVersion, t);
    // The version the card's button goes to — the one its window opens with, and not just
    // the newest this server could run. The card names no other (issue #1587).
    const target = useMemo(() => (pItem?.name ? defaultTarget(planState, isInstalled ? 'update' : 'install', pItem.name) : undefined), [planState, isInstalled, pItem?.name]);
    const shownVersion = target ?? (isInstalled ? eligibility.defaultUpdate : pItem?.latest_version);
    const statusFix = status.level === 'err' ? status.fix : undefined;

    // issue #1452: say on the card itself — before the user opens the version
    // menu — that the version the default button targets comes from the server's
    // local archive rather than GitHub. Derived from the current scan only; no
    // install provenance is stored anywhere.
    const isLocalSource = (target ? pItem?.versions?.find((v) => v.version === target)?.origin.from : resolveActionSource(eligibility, installedVersion)) === 'local';
    const sIsAdmin = isCurUserEqualAdmin();

    const sBusy = useRecoilValue(gPkgBusy);
    const sHealth = useRecoilValue(gPkgHealth);
    const runCommand = usePkgCommand(showPkgPlanNotice);
    // issue #1452 — the stray path. Both hooks are called unconditionally (the
    // stray branch returns further down, after every hook has run) because a card
    // can flip between stray and installed across a rebuild.
    const removeStrayDir = useStrayRemove(showStrayRemoveNotice);
    const [sRemoving, setRemoving] = useState<boolean>(false);

    const busyCmd = Object.prototype.hasOwnProperty.call(sBusy, pItem.name) ? sBusy[pItem.name]?.command ?? null : null;
    const isBusy = busyCmd !== null || !!pItem.pendingJob;
    const health = Object.prototype.hasOwnProperty.call(sHealth, pItem.name) ? sHealth[pItem.name] : undefined;
    const isReachable = !!health?.reachable;
    const isRunning = !!health?.running;

    // Slot policy: only `packageService.managed === false` (explicit opt-out
    // in package.json) hides the RunSwitch and shows ServiceSummaryChip
    // instead. Every other case — managed=true, missing key, unreachable
    // health controller — keeps the RunSwitch visible; cgi-bin/health
    // failures just disable the toggle so the user gets a clear "BE not
    // responding" affordance rather than an empty slot.
    const isUnmanaged = pItem?.installed_packageService?.managed === false;
    // A theme package has no service to start or stop: chosen per browser in Settings → Theme.
    const isTheme = !!pItem?.installed_theme;
    const canChange = sIsAdmin && !pItem.pendingJob;
    const showRunSwitch = canChange && isInstalled && !isUnmanaged && !isTheme;
    const showInstall = canChange && !isInstalled;
    const showUpdate = canChange && hasUpdate;
    const showUninstall = canChange && isInstalled;

    // issue #1587 — install/update/uninstall go through the plan window, which lists
    // every package the request changes and always asks before it runs — whether or
    // not anything besides this package changes, so every path reads the same. The window
    // is the list's (`onPlan`), not this card's: the card can leave the list under it.
    // The stray card's `Remove directory` keeps its own prompt — it is not a package command.
    const [pending, setPending] = useState<{ cmd: ConfirmableCommand; version?: string } | null>(null);
    const [menu, setMenu] = useState<{ mode: 'install' | 'update'; pos: { x: number; y: number } } | null>(null);

    // start/stop run immediately (no confirmation).
    const handleRunSwitch = (cmd: 'start' | 'stop') => (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isBusy) return;
        runCommand(pItem, cmd);
    };

    // install/update primary button → the window for the default target. Which version
    // that is, the plan says (`defaultTarget`) for as long as the window is open: the
    // answer changes when the hub turns out to be unreachable (issue #1587).
    const handlePrimary = (cmd: 'install' | 'update') => (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isBusy) return;
        onPlan({ kind: cmd, name: pItem.name });
    };

    // caret toggles the version-selection menu anchored under it.
    const handleToggleMenu = (mode: 'install' | 'update') => (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isBusy) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setMenu((prev) => (prev?.mode === mode ? null : { mode, pos: { x: rect.left, y: rect.bottom + 4 } }));
    };

    // the version menu's button → the window for that version (it asks, like every path)
    const handleSelectVersion = (request: PlanRequest) => {
        setMenu(null);
        if (isBusy) return;
        onPlan(request);
    };

    const handleUninstall = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isBusy) return;
        onPlan({ kind: 'uninstall', name: pItem.name });
    };

    // the reason itself → the window it is about, where the whole why is (issue #1587):
    // an installed card opens the app when clicked, so this is the way to it
    const reasonRequest = canChange && !pItem?.stray && pItem?.name ? statusRequest(status, pItem.name) : undefined;
    const handleReason = (e: React.MouseEvent | React.KeyboardEvent) => {
        e.stopPropagation();
        if (isBusy || !reasonRequest) return;
        onPlan(reasonRequest);
    };

    // the card's fix (a missing or out-of-range package this one needs) → the window
    // for repairing THIS package: it on top, the packages it needs under it
    const handleFix = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isBusy || !statusFix) return;
        onPlan(statusFix);
    };

    // confirmed → the stray card's only action (issue #1452). It shares NOTHING with
    // the lifecycle commands: the plan window and `runCommand` are never reached with it.
    // (Where a picked version is fetched from — hub or the server's archive — now
    // travels on the plan step: `planPackageChange` reads it off the same row.)
    const confirmPending = () => {
        if (!pending) return;
        const { cmd } = pending;
        setPending(null);
        if (cmd === 'removeDirectory') {
            const dir = pItem?.stray?.dir;
            if (!dir) return;
            setRemoving(true);
            void removeStrayDir(dir).finally(() => setRemoving(false));
        }
    };

    // ---------------------------------------------------------------------------
    // THE STRAY CARD (issue #1452) — a package that is PRESENT but not installed
    // ---------------------------------------------------------------------------
    // `/public/{dir}/` holds an identifiable package that never went through the
    // App Store: an archive unpacked by hand, or a developer's clone. It is not a
    // leftover — `/public/` is statically served, so that tree's cgi-bin answers
    // requests right now — but nothing registered it, so it has no services.
    //
    // NO Install / Update / Uninstall / RunSwitch, and this is not a style choice.
    // Every one of them acts on `/public/{package name}`, which for this card is a
    // DIFFERENT directory (possibly a real install of the same package). Rendering
    // them would offer to start services that do not exist and to uninstall a
    // directory the user is not looking at.
    const stray = pItem?.stray;
    if (stray) {
        // ---------------------------------------------------------------------
        // ONE LINE ON THE CARD, THE REST IN THE TOOLTIP (issue #1452)
        // ---------------------------------------------------------------------
        // This note used to spell out the whole mechanism inline ("Its install
        // script never ran, so nothing is registered — but /public/<dir>/ is still
        // served, so this unmanaged copy can answer requests."). In a side panel
        // that is three wrapped lines PER CARD, and a server with several strays
        // turned the list into an essay with the actions buried in it.
        //
        // The card now says the one thing a reader must take away — it is not an
        // install — and the path is NOT repeated here because it is already on the
        // card, in monospace, right above. Everything else is a `title`: available
        // to whoever wants it, costing no vertical space to whoever does not.
        //
        // The qualifiers stay CLAUSES, not sentences. Stacking "A separate,
        // properly installed copy also exists." onto "It looks like a git working
        // copy, so it is left alone…" is how the original grew.
        const strayNote =
            [
                t('app-card.stray-note.label'),
                stray.duplicate ? t('app-card.duplicate-note.label') : '',
                stray.removable ? '' : t('app-card.git-note.label'),
            ]
                .filter(Boolean)
                .join('; ') + '.';

        const strayNoteDetail = [
            t('app-card.stray-detail.label', { path: strayDisplayPath(stray.dir) }),
            stray.duplicate ? t('app-card.duplicate-detail.label', { name: pItem?.name ?? t('app-card.this-package.label') }) : '',
            stray.removable ? '' : t('app-card.git-detail.label'),
        ]
            .filter(Boolean)
            .join(' ');

        return (
            <div className="app-store-item app-store-item--stray">
                <div className="app-store-item-head">
                    <PkgIcon
                        className="app-store-item-thumb"
                        pName={stray.dir}
                        pIcon={pItem?.icon}
                        // The DIRECTORY exists and may well ship an icon, so the
                        // local candidate is real — it just hangs off `stray.dir`
                        // rather than off the package name.
                        pInstalled={true}
                        pInstalledIcon={pItem?.installed_icon}
                    />
                    <div className="app-store-item-head-contents">
                        <div className="app-store-item-head-top">
                            <div className="app-store-item-head-title">
                                <span>{pItem?.name ?? ''}</span>
                            </div>
                            <div className="app-store-item-version">
                                {pItem?.latest_version ? <span>v{stripVPrefix(pItem.latest_version)}</span> : null}
                                <span
                                    className="stray"
                                    title={t('app-card.stray.title')}
                                >
                                    <VscWarning size={11} /> {t('app-card.not-installed.label')}
                                </span>
                            </div>
                        </div>
                        <div className="app-store-item-head-publisher">
                            <div className="app-store-item-stray-dir" title={strayDisplayPath(stray.dir)}>
                                {strayDisplayPath(stray.dir)}
                            </div>
                        </div>
                    </div>
                </div>
                <div className="app-store-item-foot">
                    <div className="app-store-item-stray-note" title={strayNoteDetail}>
                        {strayNote}
                    </div>
                    <div className="app-store-item-actions" onClick={(e) => e.stopPropagation()}>
                        {sIsAdmin && stray.removable && (
                            <TextAction
                                label={t('app-card.remove-directory.label')}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (sRemoving) return;
                                    setPending({ cmd: 'removeDirectory' });
                                }}
                                loading={sRemoving}
                                disabled={sRemoving}
                                variant="danger"
                            />
                        )}
                    </div>
                </div>
                <ConfirmCommandModal
                    pendingCmd={pending?.cmd ?? null}
                    pkgName={pItem?.name ?? ''}
                    path={strayDisplayPath(stray.dir)}
                    onConfirm={confirmPending}
                    onCancel={() => setPending(null)}
                />
            </div>
        );
    }

    return (
        <div className="app-store-item">
            <div className="app-store-item-head">
                {/* issue #1452 — in local-only mode the remote icon candidate is not
                    passed at all, so no request is even attempted (PkgIcon falls
                    straight through to the glyph). The mode is read here, at the
                    call site, rather than inside the leaf component. */}
                <span className="app-store-item-thumb-wrap">
                    <PkgIcon
                        className="app-store-item-thumb"
                        pName={pItem?.name}
                        pIcon={pItem?.icon}
                        pInstalled={!!pItem?.installed_frontend}
                        pInstalledIcon={pItem?.installed_icon}
                        pInstalledVersion={pItem?.installed_version}
                    />
                    {/* issue #1587 — the dot of the version menu, on the card: amber for the
                        server range, red for a package it needs. */}
                    {(status.level === 'warn' || status.level === 'err') && (
                        <span className={`app-store-item-status-dot app-store-item-status-dot--${status.level}`} data-testid="package-status-dot" />
                    )}
                </span>
                <div className="app-store-item-head-contents">
                    <div className="app-store-item-head-top">
                        <div className="app-store-item-head-title">
                            <span title={pItem?.name}>{pItem?.name ?? ''}</span>
                        </div>
                        <div className="app-store-item-version">
                            {isInstalled ? (
                                <span className="install">{pItem?.installed_version ? `v${stripVPrefix(pItem.installed_version)}` : t('pkg-version.unknown-version.label')}</span>
                            ) : (
                                <span>{shownVersion ? `v${stripVPrefix(shownVersion)}` : t('common.unavailable.label')}</span>
                            )}
                            {hasUpdate && shownVersion && <span className="update">↑v{stripVPrefix(shownVersion)}</span>}
                            {isLocalSource && (
                                <span className="local" title={t('app-card.local.title')}>
                                    <VscArchive size={11} /> {t('app-card.local.label')}
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="app-store-item-head-publisher">
                        <div className="app-store-item-head-publisher-name">
                            {pItem?.github?.organization === 'machbase' && (
                                <MdVerified size={12} className="app-store-item-verified" title={t('app-card.verified.label')} />
                            )}
                            <span>{pItem?.github?.organization ?? ''}</span>
                        </div>
                        <div className="app-store-item-head-status" onClick={(e) => e.stopPropagation()}>
                            {showRunSwitch && (
                                <RunSwitch
                                    on={isRunning}
                                    onClick={handleRunSwitch(isRunning ? 'stop' : 'start')}
                                    loading={busyCmd === 'start' || busyCmd === 'stop'}
                                    disabled={isBusy || !isReachable}
                                />
                            )}
                            {isInstalled && isUnmanaged && (
                                <ServiceSummaryChip summary={health?.serviceSummary} pkgName={pItem?.name ?? ''} />
                            )}
                        </div>
                    </div>
                </div>
            </div>
            {sIsAdmin && pItem.pendingJob && <JobRecovery key={'corrupt' in pItem.pendingJob ? pItem.pendingJob.fingerprint : pItem.pendingJob.owner} job={pItem.pendingJob} refresh={refresh} />}
            <div className={`app-store-item-foot${status.level === 'ok' ? '' : ' app-store-item-foot--status'}`}>
                {/* issue #1587 — the status takes the description's place: on a card with
                    something wrong, why matters more than what the package is. "Also
                    installs X" is not something wrong: the description stays, and that
                    line is the Install button's tooltip (the menu and the window list it too). */}
                {status.level === 'ok' || status.level === 'info' ? (
                    <div className="app-store-item-desc">
                        <span>{pItem?.github.description ?? ''}</span>
                    </div>
                ) : (
                    <div
                        className={`app-store-item-desc app-store-item-status app-store-item-status--${status.level}${reasonRequest ? ' app-store-item-status--open' : ''}`}
                        title={statusWords.title}
                        data-testid="package-status"
                        {...(reasonRequest
                            ? {
                                  role: 'button',
                                  tabIndex: 0,
                                  onClick: handleReason,
                                  onKeyDown: (e: React.KeyboardEvent) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          handleReason(e);
                                      }
                                  },
                              }
                            : {})}
                    >
                        <span>{statusWords.text}</span>
                    </div>
                )}
                {/* THE CARD IS THE OPEN BUTTON NOW (spec §2), so every control on it
                    has to say so explicitly: without this, Install / Update /
                    Uninstall would each ALSO open the package view behind their own
                    confirmation modal. The run switch and the version caret already
                    stop propagation individually; this covers the group. */}
                <div className="app-store-item-actions" onClick={(e) => e.stopPropagation()}>
                    {canChange && canRetry && (
                        <TextAction
                            label={t('extension-ui.retry.label') + ' v' + stripVPrefix(installedVersion)}
                            onClick={() => onPlan({ kind: 'update', name: pItem.name, version: installedVersion, retryPublication: true })}
                            disabled={isBusy}
                            variant="primary"
                        />
                    )}
                    {showInstall && canInstall && (
                        <SplitAction
                            label={t('app-card.install.label')}
                            onPrimary={handlePrimary('install')}
                            onToggle={handleToggleMenu('install')}
                            loading={busyCmd === 'install'}
                            disabled={isBusy}
                            variant="primary"
                            title={status.level === 'info' ? statusWords.title : undefined}
                        />
                    )}
                    {showInstall && !canInstall && canPickCustomVersion && (
                        <SplitAction
                            label={t('app-card.install.label')}
                            onPrimary={(e) => e.stopPropagation()}
                            onToggle={handleToggleMenu('install')}
                            primaryDisabled
                            loading={busyCmd === 'install'}
                            disabled={isBusy}
                            variant="primary"
                        />
                    )}
                    {showInstall && !canInstall && !canPickCustomVersion && (
                        <TextAction
                            label={t('app-card.install.label')}
                            onClick={(e) => e.stopPropagation()}
                            disabled
                            variant="primary"
                        />
                    )}
                    {canChange && statusFix && statusWords.fix && (
                        <TextAction label={statusWords.fix} onClick={handleFix} disabled={isBusy} variant="primary" />
                    )}
                    {/* an update that can only be refused (it would break a package that uses
                        this one) is not offered — the status line says why (issue #1587) */}
                    {showUpdate && !statusFix && !(status.level === 'mute' && status.code === 'updateBlocked') && (
                        <SplitAction
                            label={t('app-card.update.label')}
                            onPrimary={handlePrimary('update')}
                            onToggle={handleToggleMenu('update')}
                            loading={busyCmd === 'update'}
                            disabled={isBusy}
                            variant="update"
                        />
                    )}
                    {showUninstall && (
                        <TextAction
                            label={t('app-card.uninstall.label')}
                            onClick={handleUninstall}
                            loading={busyCmd === 'uninstall'}
                            disabled={isBusy}
                            variant="default"
                        />
                    )}
                </div>
            </div>
            {canChange && menu && (
                <PkgVersionMenu
                    isOpen={true}
                    position={menu.pos}
                    mode={menu.mode}
                    serverVersion={sServerVersion}
                    online={isHubUsable}
                    card={pItem}
                    rows={eligibility.rows}
                    onPick={handleSelectVersion}
                    onClose={() => setMenu(null)}
                />
            )}
        </div>
    );
};

export const AppList = ({ pList, pStatus, refresh, onPlan }: { refresh?: (removed?: string) => void; pList: APP_INFO[] | string[]; pStatus: PKG_STATUS; onPlan: (request: PlanRequest, card: APP_INFO) => void }) => {
    const sSelectedAppName = useTabSelector<string | undefined>(({ tabById, activeTabId }) => {
        const selected = tabById[activeTabId]?.payload;
        if (selected?.kind === APP_STORE_TAB_TYPE) return selected.page.app.name;
        if (selected?.kind === APP_VIEW_TAB_TYPE) return selected.page.appName;
    });
    const sOpenPkgViews = useRecoilValue(gOpenPkgViews);
    const sActivePkgView = useRecoilValue(gActivePkgView);
    const openPkgView = useOpenPkgView();
    const { openPkgDetailTab, openAppViewTab } = useAppStoreTabs();
    const { getLatestRequestController } = useTabRuntimeCommands();

    const handleSelectApp = async (app: APP_INFO) => {
        // issue #1452 — A STRAY CARD IS NOT SELECTABLE, and this guard is the
        // backstop for the one below in the row (a second call site is one edit
        // away). The detail tab is a view of an INSTALLED package: it is keyed by
        // `app.name`, and a stray shares that name with the real install. Opening it
        // from here would therefore show the installed package's tab — the wrong
        // tree — for a directory that has no services, no versions to install and
        // nothing to uninstall. `Remove directory` on the card is the whole
        // interaction.
        if (app?.stray) return;

        // NOT INSTALLED → THE DETAIL TAB, and only that. There is no app to open
        // and no `side.html` to show, so the tab's README and version list are the
        // entire answer to clicking this card.
        if (!app?.installed_frontend) {
            openPkgDetailTab(app, pStatus);
            return;
        }

        // INSTALLED → THE PACKAGE'S OWN SURFACES, AND NO DETAIL TAB.
        //
        // The detail tab used to open for every card. Once a package is installed
        // it has nothing left to say there: the README moved into the app view's
        // drawer (components/appView/AppReadmePanel.tsx), and Update / Uninstall /
        // the version menu are on the card itself. Opening it anyway spent a
        // main-area tab, every click, on a page the user did not ask for.
        const requests = getLatestRequestController();
        const appTicket = requests.issue(['appView', app.name]);
        const detail = requests.issue(['singletonTab', APP_STORE_TAB_TYPE]);
        const mainFocus = requests.issue(['focus', 'main']);
        const sideFocus = requests.issue(['focus', 'sidePanel']);
        try {
            const { main, side } = await probePkgHtml(app.name);
            if (!requests.isCurrent(appTicket)) return;
            // Activating a side-backed app tab would also reveal its sidebar over a newer catalog selection.
            if (main) openAppViewTab(app.name, requests.isCurrent(mainFocus) && (!side || requests.isCurrent(sideFocus)));
            if (side && requests.isCurrent(sideFocus)) openPkgView(app.name);
            if (!main && !side && requests.isCurrent(detail)) openPkgDetailTab(app, pStatus, requests.isCurrent(mainFocus));
        } finally {
            requests.release(appTicket);
            requests.release(detail);
            requests.release(mainFocus);
            requests.release(sideFocus);
        }
    };
    // THE "CATALOG" / "SEARCH RESULTS" COLLAPSE ROW IS GONE.
    //
    // It was a section header from when the panel could show several lists at
    // once (installed / exact / possible). The panel now shows exactly one list,
    // under a pill bar that already says which view this is and a search band
    // that already says whether the list is filtered — so the row restated a
    // heading nobody needed and offered to collapse the only content on screen,
    // leaving a panel with nothing in it and no clue why.
    if (!pList?.length) return null;
    return (
        <Side.List>
            {pList.map((aItem: any) => {
                // issue #1452 — THE SELECTED ROW IS IDENTIFIED BY NAME, AND A STRAY
                // SHARES ITS PACKAGE'S NAME. `neo-pkg-opcua-client` (installed) and
                // `neo-pkg-opcua-client-main/` (unpacked by hand) both answer to
                // `aItem.name`, so the name comparison below matched BOTH and
                // highlighted two rows for one open tab. Observed on a real server.
                //
                // The fix is the stray flag, not a composite key. A synthetic identity
                // (`name + stray.dir`) would have to be minted here AND written into
                // the tab's `code.app` for the two to ever compare equal — and it would
                // be inventing an identity for a row that must never be selected in the
                // first place. The real invariant is simpler and is asserted in the
                // tests: a stray is not selectable, therefore it is never the
                // selection, therefore it never highlights.
                const isStray = !!aItem?.stray;
                // OPEN vs SELECTED are two different facts and get two different marks.
                // A package can be open in the pill bar while the panel is showing the
                // catalog — the accent border says "there is a pill for this"; the
                // filled background is reserved for the one the panel is actually on.
                const isOpen = !isStray && sOpenPkgViews.includes(aItem?.name);
                // "Selected" stays what it has always been — the package the user is
                // currently looking at — now with the panel's own package view as a
                // third way to be looking at one.
                const isSelected =
                    !isStray && (sActivePkgView === aItem?.name || sSelectedAppName === aItem?.name);
                return (
                    <div
                        data-testid={`package-item-${encodeURIComponent(aItem.name)}`}
                        // By identity, not position (issue #1587): an install moves its card up
                        // into the installed block, and an index key would hand this row's state
                        // — the open plan window included — to whichever card lands here.
                        key={isStray ? `stray-${aItem.stray.dir}` : `pkg-${aItem.name}`}
                        // No handler at all rather than a no-op one: it is also what
                        // `.app-store-row--static` keys off to drop the pointer cursor
                        // and the hover tint, so the row cannot look clickable while
                        // being inert.
                        onClick={
                            isStray
                                ? undefined
                                : (e) => {
                                      // ONLY A CLICK THAT LANDS ON THE CARD OPENS IT. The version menu
                                      // and the confirm prompt are portals: they render outside this row
                                      // in the DOM, but React still bubbles their clicks here along the
                                      // component tree — so picking "v1.0.11 update →" also opened the
                                      // package behind the prompt. Checked against the DOM rather than by
                                      // stopping propagation in each popup, so a future portal inside the
                                      // card is covered too.
                                      if (!e.currentTarget.contains(e.target as Node)) return;
                                      handleSelectApp(aItem);
                                  }
                        }
                        className={
                            isStray
                                ? 'app-store-row--static'
                                : `${isOpen ? 'app-store-row--open' : ''}${isSelected ? ' app-store-row--selected' : ''}`.trim() || undefined
                        }
                    >
                        <AppItem pItem={aItem} refresh={refresh} onPlan={(request) => onPlan(request, aItem)} />
                    </div>
                );
            })}
        </Side.List>
    );
};
