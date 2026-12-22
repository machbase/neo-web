import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuMicroscope, LuPlus } from 'react-icons/lu';
import type { CatalogRange } from '@/api/repository/catalog';
import { columnNames } from '@/api/repository/studio';
import { CodeView } from '@/components/monaco/CodeView';
import { Button, Dropdown, Screen } from '@/design-system/components';
import { DataGrid } from '../catalog/DataGrid';
import { formatClock, formatCount, formatDate, formatDateTime, formatDuration, formatRange, type Period } from '../catalog/catalogModel';
import { PeriodBar } from '../catalog/PeriodBar';
import { ReadFirst } from '../catalog/ReadFirst';
import { StudioCharts } from './StudioCharts';
import { differenceAt, digitsFor, MAX_SOURCES, sourceName, stepChoices, stepName, stepWords, type Missing, type StudioSetup } from './studioModel';
import type { StudioData, StudioView } from './useStudioData';
import catalog from '../catalog/Catalog.module.scss';
import styles from './Studio.module.scss';

const LISTED = 1000;
const MINUTE = 60_000;
const MISSING: readonly { value: Missing; label: string }[] = [
    { value: 'drop', label: 'workspace.studio.missing-drop.label' },
    { value: 'keep', label: 'workspace.studio.missing-keep.label' },
];

const Charts = memo(StudioCharts);

/** The intervals as rows, the newest first. */
const Rows = memo(({ view }: { view: StudioView }) => {
    const { t } = useTranslation();
    const { sources, rows, difference, ms, step } = view;
    const { columns, types, cells } = useMemo(() => {
        const sNames = columnNames(sources.map(({ source }) => sourceName(source)));
        const sShown = rows.slice(-LISTED).reverse();
        const column = (aValues: (number | undefined)[]) => {
            const sDigits = digitsFor(aValues);
            return aValues.map((aValue) => aValue?.toFixed(sDigits) ?? null);
        };
        const sColumns = sources.map((_, i) => column(sShown.map(({ values }) => values[i]?.average)));
        if (difference) sColumns.push(column(sShown.map(differenceAt)));
        return {
            columns: ['TIME', ...sNames, ...(difference ? ['DIFFERENCE'] : [])],
            types: ['datetime', ...sNames.map(() => 'double'), ...(difference ? ['double'] : [])],
            cells: sShown.map(({ at }, i) => [
                formatDateTime(at) + (step % 1000 ? `.${String(Math.floor(at) % 1000).padStart(3, '0')}` : ''),
                ...sColumns.map((aCells) => aCells[i]),
            ]),
        };
    }, [sources, rows, difference, step]);
    return (
        <div className={`${catalog.gridCard} ${styles.rows}`} data-testid="studio-rows">
            <DataGrid columns={columns} types={types} rows={cells} schema={columns.map((name, i) => ({ name, type: types[i].toUpperCase() }))} />
            <footer className={catalog.foot}>
                <span>
                    {rows.length > LISTED
                        ? t('workspace.studio.latest-rows.label', { shown: formatCount(LISTED), all: formatCount(rows.length) })
                        : t('workspace.controls.table-rows.label', { count: rows.length, countText: formatCount(rows.length) })}
                </span>
                <span>{stepWords(step)}</span>
                <span className={catalog.space} />
                <span>{formatDuration(ms)}</span>
            </footer>
        </div>
    );
});
Rows.displayName = 'Rows';

export interface StudioResultProps {
    setup: StudioSetup;
    zoom?: CatalogRange;
    data: StudioData;
    tab: 'chart' | 'table' | 'sql';
    tabs: ReactNode;
    onChange: (aPart: Partial<StudioSetup>) => void;
    onZoom: (aZoom?: CatalogRange) => void;
    onAdd: () => void;
}

/** What the sources hold at the same times (#1610), as charts, rows and the statement behind them. */
export const StudioResult = ({ setup, zoom, data, tab, tabs, onChange, onZoom, onAdd }: StudioResultProps) => {
    const { t } = useTranslation();
    const { shared, view, filled, isReading, cost } = data;
    const sView = view.data;

    if (!filled.length && !isReading)
        return (
            <Screen.State
                variant="empty"
                title={t('workspace.studio.nothing.title')}
                actions={
                    <Button onClick={() => data.refresh()} data-testid="studio-refresh">
                        {t('new-board.try-again.label')}
                    </Button>
                }
            >
                {data.described.some(({ error }) => error !== undefined)
                    ? t('workspace.studio.nothing-read.body')
                    : t('workspace.studio.nothing-in.body')}
            </Screen.State>
        );
    if (!isReading && !shared.whole)
        return (
            <Screen.State
                variant="empty"
                icon={<LuMicroscope size={22} />}
                title={t('workspace.studio.apart.title')}
                actions={
                    setup.sources.length < MAX_SOURCES ? (
                        <Button icon={<LuPlus size={16} />} onClick={onAdd}>
                            {t('workspace.studio.add-source.label')}
                        </Button>
                    ) : undefined
                }
            >
                {t(setup.sources.length < MAX_SOURCES ? 'workspace.studio.apart-change.body' : 'workspace.studio.apart-remove.body')}
            </Screen.State>
        );
    if (!isReading && !shared.range)
        return (
            <Screen.State
                variant="empty"
                icon={<LuMicroscope size={22} />}
                title={t(setup.missing === 'keep' ? 'workspace.studio.no-values-period.title' : 'workspace.studio.apart-period.title')}
                actions={
                    <Button
                        onClick={() => {
                            onZoom(undefined);
                            if (Array.isArray(setup.period)) onChange({ period: '1h' });
                        }}
                        data-testid="studio-show-common"
                    >
                        {t('workspace.studio.show-common.label')}
                    </Button>
                }
            >
                {t(setup.missing === 'keep' || filled.length === 1 ? 'workspace.studio.values-from.body' : 'workspace.studio.all-values-from.body', {
                    name: sourceName(filled[0].source),
                    from: formatDateTime(shared.whole![0]),
                    to: formatDateTime(shared.whole![1]),
                })}
            </Screen.State>
        );

    const { range } = shared;
    const sPart = zoom ?? (Array.isArray(setup.period) ? setup.period : undefined);
    const sLast = filled[shared.endsBy];
    const sEnd = range?.[1] ?? 0;
    const sEndText = `${new Date(sEnd).toDateString() === new Date().toDateString() ? '' : `${formatDate(sEnd)} `}${formatClock(sEnd, true).replace(/:00$/, '')}`;
    const sNote =
        !range || sPart || isReading
            ? ''
            : shared.isCut
              ? filled.length > 1
                  ? t('workspace.studio.cut-common.hint', { duration: formatDuration(range[1] - range[0]) })
                  : t('workspace.studio.cut-all.hint', { duration: formatDuration(range[1] - range[0]) })
              : sEnd < Date.now() - MINUTE
                ? t('workspace.studio.ends-by.hint', { time: sEndText, name: sourceName(sLast.source) })
                : '';
    const sChoices = range ? stepChoices(range) : [];
    const sIntervals = [
        { value: '0', label: sView ? t('workspace.studio.interval-auto.label', { average: stepWords(sView.auto) }) : t('tag-range.auto.label') },
        ...sChoices.map((aStep) => ({ value: String(aStep), label: stepWords(aStep) })),
    ];
    const sInterval = sChoices.includes(setup.interval) ? String(setup.interval) : '0';

    const body = () => {
        if (cost !== undefined && !isReading) return <ReadFirst rows={cost} label={t('workspace.studio.read-compare.label')} isMiddle onRead={data.allow} />;
        if (view.error && !view.loading && !isReading)
            return (
                <Screen.State variant="error" title={t('workspace.studio.compare.error')} actions={<Button onClick={() => data.refresh()}>{t('new-board.try-again.label')}</Button>}>
                    {view.error}
                </Screen.State>
            );
        if (!sView)
            return (
                <p className={catalog.none} role="status">
                    {t('workspace.studio.reading-sources.message')}
                </p>
            );
        const sIsStale = isReading || view.loading;
        if (tab === 'sql')
            return (
                <div className={`${styles.sql} ${sIsStale ? catalog.stale : ''}`} data-testid="studio-sql">
                    <CodeView language="sql" text={sView.sql} />
                    {sView.fineSql ? (
                        <>
                            <h3>{t('workspace.studio.fine-sql.title', { average: stepWords(sView.difference!.step) })}</h3>
                            <CodeView language="sql" text={sView.fineSql} />
                        </>
                    ) : null}
                </div>
            );
        if (!sView.rows.length)
            return (
                <Screen.State
                    variant="empty"
                    title={t('workspace.studio.no-shared.title')}
                    actions={setup.interval ? <Button onClick={() => onChange({ interval: 0 })}>{t('workspace.studio.auto-interval.label')}</Button> : undefined}
                >
                    {t('workspace.studio.no-shared.body', { interval: stepName(sView.step).replace(/^1 /, '') })}
                </Screen.State>
            );
        return (
            <div className={`${styles.result} ${sIsStale ? catalog.stale : ''}`} aria-busy={sIsStale}>
                {tab === 'chart' ? <Charts view={sView} isAlone={setup.sources.length === 1} onPick={onZoom} /> : <Rows view={sView} />}
            </div>
        );
    };

    return (
        <>
            {tabs}
            {tab === 'sql' ? null : (
                <div className={catalog.bar}>
                    <PeriodBar
                        axis="time"
                        period={setup.period}
                        range={range}
                        zoom={zoom}
                        setPeriod={(aPeriod: Period) => {
                            onChange({ period: aPeriod === 'all' ? '1h' : aPeriod });
                            // a tag may have come further since
                            if (!Array.isArray(aPeriod)) data.refresh(true);
                        }}
                        setZoom={(aZoom) => typeof aZoom !== 'function' && onZoom(aZoom)}
                    />
                    {sNote ? (
                        <span className={styles.note} title={range && formatRange('time', range)} data-testid="studio-period-note">
                            {sNote}
                        </span>
                    ) : null}
                    <span className={catalog.space} />
                    <div className={catalog.pickColumn}>
                        <span>{t('analysis-modal.interval.label')}</span>
                        <Dropdown.Root options={sIntervals} value={sInterval} onChange={(aValue) => onChange({ interval: Number(aValue) })}>
                            <Dropdown.Trigger data-testid="studio-interval" />
                            <Dropdown.Menu>
                                <Dropdown.List />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                    </div>
                    {setup.sources.length > 1 ? (
                        <div className={catalog.pickColumn}>
                            <span>{t('workspace.library.part.missing.label')}</span>
                            <Dropdown.Root options={MISSING.map(({ value, label }) => ({ value, label: t(label) }))} value={setup.missing} onChange={(aValue) => onChange({ missing: aValue as Missing })}>
                                <Dropdown.Trigger data-testid="studio-missing" />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </div>
                    ) : null}
                </div>
            )}
            {body()}
        </>
    );
};
