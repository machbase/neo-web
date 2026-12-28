import { useRecoveredUninstall } from './pkgLifecycle/usePkgCommand';
import { useTranslation } from 'react-i18next';
import './index.scss';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRecoilCallback, useRecoilValue, useRecoilState } from 'recoil';
import { resetPkgHubBackoff } from '@/api/repository/appStore';
import { invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { gCatalogAll, gPossiblePkgs, gSearchPkgName, gPkgHealth, gCatalogStatus, gCatalogScanWarnings, gActivePkgView } from '@/recoil/appStore';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { useTabTransaction } from '@/features/tabs/runtime';
import type { APP_INFO } from '@/api/repository/appStore';
import { AppList } from './item';
import { PkgPlanDialog } from './PkgPlanDialog';
import type { PlanRequest } from './pkgPlan';
import { useListedCard } from './usePlanState';
import useDebounce from '@/hooks/useDebounce';
import { Side } from '@/design-system/components';
import { checkPkgHealth } from './pkgLifecycle';
import { rebuildCatalog } from './rebuildCatalog';
import { CatalogStatusIcon } from './CatalogStatusIcon';
import { ArchiveScanWarnings } from './ArchiveScanWarnings';
import { AppFrameStatus } from '@/components/appView/AppFrameStatus';
import { useAppFrameHealth } from '@/components/appView/useAppFrameHealth';
import { PkgPillBar } from './PkgPillBar';
import { CatalogSearchBand } from './CatalogSearchBand';
import { CatalogProgress } from './CatalogProgress';
import { useClosePkgSession, usePkgViews, useSelectPkgView } from './pkgViews';
import { pkgPageUrl } from './pkgHtml';
import { getInstalledVersion } from './pkgLifecycle/manifest';
import { PkgTypeFilter, PkgTypeFilterSummary } from './PkgTypeFilter';
import { matchesTypes, readTypeFilter, toggleType, typeOptions, writeTypeFilter, type PkgTypeKey } from './pkgTypes';

export const AppStoreSide = () => {
    const { t } = useTranslation();
    // RECOIL var
    const sPossiblePkgList = useRecoilValue(gPossiblePkgs);
    const sCatalogSize = useRecoilValue(gCatalogAll).length;
    const [sSearchName, setSearchPkgName] = useRecoilState(gSearchPkgName);
    const transact = useAtomTransaction();
    const runTabCommand = useTabTransaction();
    const [sPkgHealth, setPkgHealth] = useRecoilState(gPkgHealth);
    const sCatalogStatus = useRecoilValue(gCatalogStatus);
    // issue #1452 — per-archive scan findings, held apart from gCatalogStatus so
    // they render whatever the hub leg did. See the atom's header.
    const sCatalogScanWarnings = useRecoilValue(gCatalogScanWarnings);
    // SCOPED var
    const [sSearchTxt, setSearchTxt] = useState<string>('');
    // issue #1587 — the package-type filter: applied here, on the list the search built, so
    // the counts in its menu are "what checking it would show under this search"
    const [sTypeFilter, setTypeFilterState] = useState<PkgTypeKey[]>(() => readTypeFilter());
    const setTypeFilter = (next: PkgTypeKey[]) => {
        setTypeFilterState(next);
        writeTypeFilter(next);
    };
    const sTypeOptions = useMemo(() => typeOptions(sPossiblePkgList ?? [], sTypeFilter), [sPossiblePkgList, sTypeFilter]);
    const sShownPkgList = useMemo(() => (sPossiblePkgList ?? []).filter((p) => matchesTypes(p, sTypeFilter)), [sPossiblePkgList, sTypeFilter]);
    const [sEnter, setEnter] = useState<number>(0);
    // STARTS TRUE. `useDebounce` waits 500ms before the first build, and the panel
    // is empty for that whole window — showing the bar from mount is both honest
    // ("the catalog is on its way") and avoids it flashing in half a second later.
    const [sCatalogLoading, setCatalogLoading] = useState<boolean>(true);
    // Only the panel's LATEST build may switch the bar off: search and Refresh can
    // overlap. (What reaches the list is ordered in `rebuildCatalog`.)
    const buildTokenRef = useRef<number>(0);
    // issue #1587 — the plan window of any card. The panel's, not the list's: a card can
    // leave the list while its window is open (the hub goes out of reach, the package is
    // removed, a search hides it), and the list itself leaves the panel when a package's
    // own view opens. What was asked, and how the run ended, must stay on screen.
    const [planWindow, setPlanWindow] = useState<{ request: PlanRequest; card: APP_INFO; key: number } | null>(null);
    const sideIframeRef = useRef<HTMLIFrameElement>(null);

    // THE PILL SWITCHER, AND WHAT THE PANEL IS SHOWING BECAUSE OF IT.
    // `activeView === null` is the catalog; anything else is that package's own
    // `side.html`, filling the panel.
    const { openViews, activeView } = usePkgViews();
    // Pill → panel AND pill → main-area tab; see the hooks for the session rule
    // both directions share.
    const selectPkgView = useSelectPkgView();
    const closePkgSession = useClosePkgSession();

    // A PILL EXISTS ONLY FOR A PACKAGE THAT SHIPS `side.html` — every path that
    // opens one goes through `useRevealPkgView`, which checks first. So an active
    // pill IS a side frame; there is nothing to probe or choose between here.
    // Its address carries the installed version (pkgPageUrl), so the frame waits for that read.
    const sActiveVersion = useListedCard(activeView ?? undefined)?.installed_version;
    const [sSideVersion, setSideVersion] = useState<{ pkg: string; version: string } | null>(null);
    useEffect(() => {
        if (!activeView) return;
        let cancelled = false;
        void getInstalledVersion(activeView).then((version) => {
            // (one failed read of the open one is not another version)
            if (!cancelled) setSideVersion((prev) => ({ pkg: activeView, version: version || (prev?.pkg === activeView ? prev.version : '') }));
        });
        return () => {
            cancelled = true;
        };
        // (an update of it: the frame is the new version's)
    }, [activeView, sActiveVersion]);
    const sSideUrl = activeView && sSideVersion?.pkg === activeView ? pkgPageUrl(activeView, 'side.html', sSideVersion.version) : '';
    const sSideHealth = useAppFrameHealth(sideIframeRef, {
        enabled: !!sSideUrl,
        resetKey: activeView ?? '',
    });

    // Activate main.html tab when user interacts with side iframe
    useEffect(() => {
        if (!activeView) return;
        const activateMainTab = () => {
            if (transact(({ get }) => get(gActivePkgView)) !== activeView) return;
            runTabCommand(tx => {
                tx.updateTabs(boards => ({
                    selectedTabId: boards.find(board => board.type === 'appView' && board.code?.appName === activeView)?.id,
                }));
            });
        };
        const handleBlur = () => {
            // activeElement update happens asynchronously, wait one frame
            requestAnimationFrame(() => {
                if (document.activeElement === sideIframeRef.current) {
                    activateMainTab();
                }
            });
        };
        window.addEventListener('blur', handleBlur);
        return () => window.removeEventListener('blur', handleBlur);
    }, [activeView, runTabCommand, transact]);

    // pkgs search
    //
    // issue #1452: the whole hub ∪ local-archive ∪ installed merge lives in
    // buildCatalog, which never rejects and degrades per source: an unreachable hub
    // used to blank the panel, taking the start/stop/uninstall controls of every
    // installed package down with it.
    const rebuild = useRecoilCallback(
        ({ set }) =>
            () =>
                rebuildCatalog(set).done,
        []
    );
    const refreshRemoved = useRecoveredUninstall();
    const refreshJob = async (removed?: string) => {
        if (!removed) return pkgsSearch();
        // The uninstall rebuild publishes its own catalog. Retire both passes
        // of a search that may still hold the removed job in its local snapshot.
        const token = ++buildTokenRef.current;
        setCatalogLoading(true);
        try {
            await refreshRemoved(removed, () => buildTokenRef.current === token);
        } finally {
            if (buildTokenRef.current === token) setCatalogLoading(false);
        }
    };
    const pkgsSearch = async () => {
        setSearchPkgName(sSearchTxt.trim());
        const token = ++buildTokenRef.current;
        setCatalogLoading(true);
        await rebuild();
        if (buildTokenRef.current === token) setCatalogLoading(false);
    };

    useDebounce([sEnter, sSearchTxt], pkgsSearch, 500);

    // On mount: clear any stale health cache from a previous mount of this
    // panel. Recoil atoms persist across remounts within a session, so without
    // this, the "fill missing" effect below would treat already-cached entries
    // as fresh and skip the health probe — making the cgi-bin/health request
    // only fire on explicit refresh.
    //
    // The local-archive scan cache (module scope in onpremCatalog.ts) is dropped
    // for the same reason: it also outlives a remount, and a zip dropped into
    // the archive directory while the panel was closed must show up when it is
    // reopened. The debounced pkgsSearch below then pays for exactly ONE scan;
    // every later keystroke reuses it.
    useEffect(() => {
        setPkgHealth({});
        invalidateLocalArchiveCache();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Probe cgi-bin/health for any newly-installed package and drop entries
    // for packages that are no longer installed. The result drives start/stop
    // button visibility AND the running/stopped toggle in the catalog.
    useEffect(() => {
        const installed = sPossiblePkgList
            .filter((p: any) => p?.installed_frontend && !p.pendingJob)
            .map((p: any) => p.name as string);
        const installedSet = new Set(installed);

        // Drop stale entries (uninstalled since last sync).
        setPkgHealth((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const name of Object.keys(next)) {
                if (!installedSet.has(name)) {
                    delete next[name];
                    changed = true;
                }
            }
            return changed ? next : prev;
        });

        // Fill missing entries.
        const missing = installed.filter((n) => !Object.prototype.hasOwnProperty.call(sPkgHealth, n));
        if (missing.length === 0) return;
        let cancelled = false;
        (async () => {
            const pairs = await Promise.all(
                missing.map(async (n) => [n, await checkPkgHealth(n)] as const),
            );
            if (cancelled) return;
            setPkgHealth((prev) => {
                const next = { ...prev };
                for (const [name, status] of pairs) next[name] = status;
                return next;
            });
        })();
        return () => {
            cancelled = true;
        };
    }, [sPossiblePkgList, sPkgHealth, setPkgHealth]);

    // Refresh button: re-fetch hub list AND drop the health cache so every
    // installed package gets its cgi-bin/health re-probed. Search-input debounce
    // calls pkgsSearch directly (no cache wipe) since typing should not re-probe
    // filesystem state on every keystroke.
    // An explicit Refresh is also the one place allowed to retry the hub before
    // its failure backoff expires — the user pressing the button after plugging
    // the network back in is asking for exactly that (issue #1452).
    // The local archive directory is rescanned here too: Refresh is the user
    // saying "look again", and the scan is cached precisely so the search
    // debounce does NOT look again on its own.
    const handleRefresh = async () => {
        setPkgHealth({});
        resetPkgHubBackoff();
        invalidateLocalArchiveCache();
        await pkgsSearch();
    };

    return (
        <Side.Container
            data-testid="packages-side"
            style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', height: '100%' }}
        >
            {/* ONE CONTENT AREA, SWITCHED BY THE PILL BAR.
                A package's `side.html` used to be STACKED under the catalog as a
                second section with its own collapse header, so opening a package
                left the panel showing two things at once and the package's UI got
                whatever vertical space the catalog did not want. It is now what the
                content area SHOWS when its pill is active — the catalog is not
                below it, it is behind it. */}
            <div className="app-store-body" style={{ flex: '1 1 auto' }}>
                {/* ------------------------------------------------------------------
                    PINNED HEADER. Title, pill bar and — in the catalog — the scan
                    warnings and the search band.
                    THE SEARCH BAND MUST NOT SCROLL. It used to sit inside the same
                    overflow container as the cards, so filtering a long catalog
                    scrolled the field that was doing the filtering off the top of the
                    panel. Everything that describes or controls the list stays here;
                    only the list itself moves.
                   ------------------------------------------------------------------ */}
                <div className="app-store-header">
                    <Side.HeaderActions
                        lead={
                            // CATALOG SOURCE INDICATOR (offline / local-only / hub failure),
                            // issue #1452. LEADS the title, and is not beside the button: it is a
                            // statement about what this list contains, and beside Refresh it read as
                            // another control the user was meant to press. It used to be a full-width
                            // banner below the title, which cost three lines of a narrow panel and
                            // carried a Retry button that called the very same `handleRefresh` the
                            // Refresh button does. The explanation is in its tooltip. Renders null
                            // while the hub is answering.
                            <CatalogStatusIcon pStatus={sCatalogStatus} pEntryCount={sPossiblePkgList.length} />
                        }
                    >
                        <Side.Refresh pLoading={sCatalogLoading} onClick={handleRefresh} />
                    </Side.HeaderActions>

                    {/* with no package open there is nothing to switch between */}
                    {openViews.length > 0 && (
                        <PkgPillBar
                            pOpen={openViews}
                            pActive={activeView}
                            onSelect={(name) => void selectPkgView(name)}
                            onClose={closePkgSession}
                        />
                    )}

                    {/* THE CATALOG'S OWN PINNED CONTROLS, in a wrapper of their own so
                        the rule that closes them off from the card list belongs to
                        THEM and not to the header. In a package view these do not
                        render at all, and the pill bar's bottom border is already the
                        boundary there — a rule on the header would land on top of it
                        and draw the same line twice. */}
                    {activeView === null && (
                        <div className="app-store-catalog-controls">
                            {/* PER-ARCHIVE SCAN FINDINGS (issue #1452).
                                A SIBLING OF THE CATALOG INDICATOR, NOT A CHILD, and rendered
                                with no reference to sCatalogStatus: a manually extracted directory or
                                an unreadable zip is just as real on an `online` server, where
                                the header indicator renders null. Above the search box because it
                                describes packages that are MISSING from the list below — a
                                report placed under the cards would be read as being about
                                them. */}
                            <ArchiveScanWarnings pWarnings={sCatalogScanWarnings} />
                            {/* issue #1587 — the package-type filter sits inside the search band, at its
                                right end (option A, 12/7): searching and filtering read as one control. */}
                            <CatalogSearchBand
                                pValue={sSearchTxt}
                                onChange={setSearchTxt}
                                onEnter={() => setEnter(sEnter + 1)}
                                pCount={`${sShownPkgList.length}/${sCatalogSize}`}
                                pTrailing={
                                    <PkgTypeFilter
                                        pOptions={sTypeOptions}
                                        pSelected={sTypeFilter}
                                        onChange={setTypeFilter}
                                        onToggle={(type) => setTypeFilter(toggleType(sTypeFilter, type))}
                                    />
                                }
                            />
                            <PkgTypeFilterSummary
                                pSelected={sTypeFilter}
                                pShown={sShownPkgList.length}
                                pTotal={(sPossiblePkgList ?? []).length}
                                onClear={() => setTypeFilter([])}
                            />
                            {/* On the seam between these controls and the card list,
                                overlaying the rule rather than adding a row. */}
                            <CatalogProgress pLoading={sCatalogLoading} />
                        </div>
                    )}
                </div>

                {/* THE CONTENT AREA — the catalog, or the active package's own
                    UI. Only one of them is on screen at a time; that is the whole
                    point of the pill bar above. */}
                {activeView === null ? (
                    <div className="app-store-scroll">
                        {sCatalogStatus.serverError && (
                            <Side.LoadError
                                data-testid="packages-load-error"
                                pReason={t('pkg-plan.server-unread.error')}
                                pLastLoadedAt={(sPossiblePkgList ?? []).length > 0 ? sCatalogStatus.serverReadAt : undefined}
                                pRetrying={sCatalogLoading}
                                pOnRetry={handleRefresh}
                            />
                        )}
                        <AppList pList={sShownPkgList} pStatus="POSSIBLE" refresh={refreshJob} onPlan={(request, card) => setPlanWindow({ request, card, key: Date.now() })} />
                        {sCatalogSize === 0 && !sCatalogStatus.serverError && (
                            <Side.List>
                                <Side.State
                                    pLoading={sCatalogLoading}
                                    pLoadedAt={sCatalogStatus.serverReadAt}
                                    pIsEmpty
                                    pEmpty={sCatalogStatus.mode === 'offline' ? t('catalog-status.failed.message') : t('workspace.controls.no-packages.message')}
                                    pOnRetry={handleRefresh}
                                />
                            </Side.List>
                        )}
                        {/* the search matched nothing: an empty panel would read as an empty store */}
                        {sSearchName && sCatalogSize > 0 && (sPossiblePkgList ?? []).length === 0 && !sCatalogLoading && !sCatalogStatus.serverError && (
                            <div className="pkg-type-filter-empty" data-testid="packages-search-empty">
                                <span className="pkg-type-filter-empty-text">{t('pkg-version.no-results.message', { query: sSearchName })}</span>
                                <button type="button" className="pkg-type-menu-link" onClick={() => setSearchTxt('')}>
                                    {t('pkg-version.clear-search.label')}
                                </button>
                            </div>
                        )}
                        {/* the filter hid every package: say so where the list was, with the way back */}
                        {sTypeFilter.length > 0 && sShownPkgList.length === 0 && (sPossiblePkgList ?? []).length > 0 && (
                            <div className="pkg-type-filter-empty" data-testid="packages-type-empty">
                                <span className="pkg-type-filter-empty-text">{t('pkg-type.empty.message')}</span>
                                <button type="button" className="pkg-type-menu-link" onClick={() => setTypeFilter([])}>
                                    {t('pkg-type.clear-filter.label')}
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    // `.app-frame` (AppFrameStatus.scss) stretches to its flex host
                    // and hosts the status overlay. It is deliberately NOT inside
                    // `.app-store-scroll`: an iframe in a scroll container gets a
                    // second scrollbar wrapped around the one it already has.
                    <div className="app-frame">
                        {sSideUrl && <iframe ref={sideIframeRef} src={sSideUrl} title={t('app-frame.side.title', { name: activeView })} />}
                        <AppFrameStatus pAppName={activeView} pHealth={sSideHealth} pCompact />
                    </div>
                )}
            </div>
            {planWindow && <PkgPlanDialog key={planWindow.key} request={planWindow.request} card={planWindow.card} onClose={() => setPlanWindow(null)} />}
        </Side.Container>
    );
};
