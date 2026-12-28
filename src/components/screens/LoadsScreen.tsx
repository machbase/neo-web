import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { LuCloudUpload, LuListChecks, LuRefreshCw, LuSearch } from 'react-icons/lu';
import { useRecoilState, useSetRecoilState } from 'recoil';
import { Button, Dropdown, Input, Modal, Screen, Toast } from '@/design-system/components';
import { SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { gCatalogTarget } from '@/recoil/catalog';
import { gLoadsTarget } from '@/recoil/stages';
import { isCurUserEqualAdmin } from '@/utils';
import catalog from './catalog/Catalog.module.scss';
import { importAgain, stopLoad } from './import/importStore';
import { count } from './import/text';
import { LoadsTable } from './loads/LoadsTable';
import { sourceText } from './loads/loadLook';
import { COMPUTER, NO_FILTER, countGroups, inPlaces, matchLoads, tableKey, tableOf, tableOptions, type LoadFilter, type ShownLoad, type StatusFilter } from './loads/loadsModel';
import { useLoads } from './loads/useLoads';
import dialog from './shared/Dialog.module.scss';
import styles from './loads/Loads.module.scss';

// Load history (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages2.js M.loads): the files this account loaded in the
// last 14 days, a row a load, which opens where it stands. The page that loads writes `_NEO_IMPORT_JOB`
// (api/repository/importJobs.ts); it is SYS's table, so for now only SYS has a history.
// Register: features/tabs/core/screens.ts (kind 'loads'), components/screens/index.ts (renderer).

const PAGE_SIZE = 100;

export const LoadsScreen = () => {
    const { t } = useTranslation();
    const { open } = useManagementTabs();
    const { loads, error, loading, reload } = useLoads();
    const [sTarget, setTarget] = useRecoilState(gLoadsTarget);
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const [sFilter, setFilter] = useState<LoadFilter>(NO_FILTER);
    const [sOpenId, setOpenId] = useState<string | null>(null);
    const [sAimId, setAimId] = useState<string | null>(null);
    const [sShown, setShown] = useState(PAGE_SIZE);
    const [sStopping, setStopping] = useState<ShownLoad | null>(null);

    const showFromTop = () => {
        setShown(PAGE_SIZE);
        setAimId(null);
        document.querySelector('[data-testid="loads-list"]')?.scrollTo?.(0, 0);
    };
    const filter = (aChange: Partial<LoadFilter>) => {
        setFilter((aFilter) => ({ ...aFilter, ...aChange }));
        showFromTop();
    };
    const sHasLoads = !!loads?.length;
    useEffect(() => {
        if (error && sHasLoads) showTranslatedToast(Toast.error, (aT) => aT('workspace.loads.refresh.error', { reason: error }), { id: 'loads-read' });
    }, [error, sHasLoads]);

    const sInPlaces = useMemo(() => inPlaces(loads ?? [], sFilter), [loads, sFilter]);
    const sFound = useMemo(() => matchLoads(sInPlaces, sFilter), [sInPlaces, sFilter]);
    const sCounts = useMemo(() => countGroups(sInPlaces), [sInPlaces]);
    // what another screen asked for: a table is all that is picked, and a load is not left hidden by the filters
    useEffect(() => {
        if (!sTarget) return;
        setTarget(null);
        if (!('job' in sTarget)) {
            setOpenId(null);
            setFilter({ ...NO_FILTER, table: tableKey(sTarget) });
            showFromTop();
            return;
        }
        setOpenId(sTarget.job);
        if (!sFound.some(({ id }) => id === sTarget.job)) setFilter(NO_FILTER);
        setAimId(sTarget.job);
    }, [sTarget, setTarget, sFound]);
    // it may end while it is being asked, and may go on again later: then it is not asked any more
    const sAsked = sStopping && loads?.find(({ id }) => id === sStopping.id)?.canStop ? sStopping : null;
    useEffect(() => {
        if (!sAsked) setStopping(null);
    }, [sAsked]);

    const show = (aScreen: ScreenKind) => open(aScreen, { name: SCREEN_TITLES[aScreen], code: undefined, savedCode: false });
    const openTable = ({ database, user, table }: ShownLoad) => {
        setCatalogTarget({ database, user, table });
        show('catalog');
    };
    const again = (aLoad: ShownLoad) => {
        if (importAgain(aLoad)) show('import');
        else showTranslatedToast(Toast.error, (aT) => aT('workspace.loads.busy.error'), { id: 'loads-again' });
    };

    const sTitle = localizeScreenTitle('loads', t);
    const importButton = (
        <Button
            variant="primary"
            size="sm"
            className={`${catalog.button} ${catalog.filled}`}
            icon={<LuCloudUpload size={15} />}
            onClick={() => show('import')}
            data-testid="loads-import"
        >
            {t('workspace.home.import.label')}
        </Button>
    );

    if (!isCurUserEqualAdmin())
        return (
            <Screen.Root className={catalog.screen} data-testid="screen-loads">
                <Screen.Header title={sTitle} />
                <Screen.State variant="denied" title={t('workspace.loads.denied.title')}>
                    {t('workspace.loads.denied.body')}
                </Screen.State>
            </Screen.Root>
        );

    if (loads ? !loads.length && !sFilter.table : !loading)
        return (
            <Screen.Root className={catalog.screen} data-testid="screen-loads">
                <Screen.Header title={sTitle} />
                {loads ? (
                    <Screen.State variant="empty" icon={<LuListChecks size={22} />} title={t('workspace.loads.empty.title')} actions={importButton}>
                        {t('workspace.loads.empty.body', { days: 14 })}
                    </Screen.State>
                ) : (
                    <Screen.State
                        variant="error"
                        title={t('workspace.loads.load.error')}
                        actions={
                            <Button variant="primary" size="sm" className={`${catalog.button} ${catalog.filled}`} icon={<LuRefreshCw size={15} />} onClick={reload} data-testid="loads-retry">
                                {t('error-card.retry.label')}
                            </Button>
                        }
                    >
                        {error}
                    </Screen.State>
                )}
            </Screen.Root>
        );

    const picks: { name: 'table' | 'source'; label: string; options: { value: string; label: string }[] }[] = [
        {
            name: 'table',
            label: t('workspace.loads.table.label'),
            options: [
                { value: '', label: t('workspace.loads.all-tables.label') },
                // the table asked for may have no load here
                ...tableOptions([...(loads ?? []), ...(sFilter.table ? [tableOf(sFilter.table)] : [])]),
            ],
        },
        {
            name: 'source',
            label: t('workspace.loads.source.label'),
            options: [
                { value: '', label: t('workspace.loads.all-sources.label') },
                ...[...new Set(loads?.map(({ stage }) => stage ?? COMPUTER))]
                    .map((value) => ({ value, label: sourceText(value === COMPUTER ? undefined : value, t) }))
                    .sort((a, b) => a.label.localeCompare(b.label)),
            ],
        },
    ];
    const statuses: { value: StatusFilter; label: string }[] = [
        { value: 'all', label: t('workspace.history.all.label') },
        { value: 'going', label: t('workspace.stages.last-load.running.label') },
        { value: 'check', label: t('workspace.loads.to-check.label') },
        { value: 'completed', label: t('workspace.stages.last-load.completed.label') },
        { value: 'cancelled', label: t('workspace.stages.last-load.cancelled.label') },
    ];
    const sCount = Math.max(sShown, sFound.findIndex(({ id }) => id === sOpenId) + 1);
    const sLeft = sFound.length - sCount;

    return (
        <Screen.Root className={catalog.screen} data-testid="screen-loads">
            <Screen.Header title={sTitle} meta={t('workspace.loads.meta.label', { days: 14 })} actions={importButton} />
            <div className={`${catalog.bar} ${styles.bar}`}>
                {picks.map(({ name, label, options }) => (
                    <Dropdown.Root key={name} className={styles.pick} options={options} value={sFilter[name]} onChange={(aValue) => filter({ [name]: aValue })}>
                        <Dropdown.Trigger aria-label={label} title={sFilter[name] ? options.find(({ value }) => value === sFilter[name])?.label : undefined} data-testid={`loads-${name}`} />
                        <Dropdown.Menu className={styles.pickMenu}>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                ))}
                <div className={`${catalog.segments} ${styles.segments}`} role="group" aria-label={t('workspace.loads.status.label')}>
                    {statuses.map(({ value, label }) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={sFilter.status === value}
                            onClick={() => filter({ status: value })}
                            data-testid={`loads-status-${value}`}
                        >
                            {label}
                            {loads ? <small>{count(sCounts[value])}</small> : null}
                        </button>
                    ))}
                </div>
                <div className={`${catalog.search} ${styles.search}`}>
                    <Input
                        fullWidth
                        type="search"
                        leftIcon={<LuSearch size={15} />}
                        aria-label={t('workspace.loads.search.placeholder')}
                        placeholder={t('workspace.loads.search.placeholder')}
                        value={sFilter.search}
                        onChange={(aEvent) => filter({ search: aEvent.target.value })}
                        data-testid="loads-search"
                    />
                </div>
            </div>
            {!loads ? (
                <div className={`${styles.list} ${styles.waiting}`} role="status" aria-label={t('workspace.loads.loading.message')} data-testid="loads-waiting">
                    {[38, 62, 30, 54, 46, 26].map((aWidth) => (
                        <i key={aWidth} style={{ width: `${aWidth}%` }} />
                    ))}
                </div>
            ) : sFound.length ? (
                <LoadsTable
                    loads={sFound.slice(0, sCount)}
                    openId={sOpenId}
                    aimId={sAimId}
                    onAimed={() => setAimId(null)}
                    onToggle={(aId) => {
                        setAimId(null);
                        // one opened from further down keeps the rows down to it
                        setShown(sCount);
                        setOpenId((aOpen) => (aOpen === aId ? null : aId));
                    }}
                    onStop={setStopping}
                    onOpenTable={openTable}
                    onAgain={again}
                    more={
                        sLeft > 0 ? (
                            <button type="button" className={styles.more} onClick={() => setShown(sCount + PAGE_SIZE)} data-testid="loads-more">
                                {t('workspace.history.more.label', { left: count(sLeft), next: count(Math.min(sLeft, PAGE_SIZE)) })}
                            </button>
                        ) : null
                    }
                />
            ) : (
                <div className={styles.list}>
                    <Screen.State
                        variant="empty"
                        icon={<LuSearch size={22} />}
                        title={t('workspace.loads.no-match.title')}
                        actions={
                            <Button variant="secondary" size="sm" className={catalog.button} onClick={() => filter(NO_FILTER)} data-testid="loads-clear-filters">
                                {t('workspace.history.reset.label')}
                            </Button>
                        }
                    >
                        {t('workspace.loads.no-match.body')}
                    </Screen.State>
                </div>
            )}
            {sAsked ? (
                <Modal.Root isOpen onClose={() => setStopping(null)} className={`${dialog.ground} ${styles.asking}`} data-testid="loads-stop-dialog">
                    <Modal.Header>
                        <Modal.Title>{t('workspace.import.stop.title')}</Modal.Title>
                        <Modal.Close />
                    </Modal.Header>
                    <Modal.Body>
                        <div>{t('workspace.import.stop.body', { table: sAsked.table })}</div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Modal.Cancel className={dialog.plain} autoFocus>
                            {t('workspace.import.stop.keep.label')}
                        </Modal.Cancel>
                        <Button
                            variant="danger"
                            onClick={() => {
                                setStopping(null);
                                stopLoad();
                            }}
                            data-testid="loads-stop-confirm"
                        >
                            {t('workspace.import.stop.label')}
                        </Button>
                    </Modal.Footer>
                </Modal.Root>
            ) : null}
        </Screen.Root>
    );
};
