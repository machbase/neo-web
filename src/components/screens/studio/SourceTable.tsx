import { Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuPlus, LuX } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { baseSourceKey, isFileSource, isTableSource, isTagSource, sourceKey, type StudioSource } from '@/api/repository/studio';
import { Button, Dropdown, IconButton, Menu } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import { gCatalogTarget } from '@/recoil/catalog';
import { gStageTarget } from '@/recoil/stages';
import { formatRange } from '../catalog/catalogModel';
import { exactText, formatToldValue, MAX_SOURCES, placeWords, SOURCE_COLORS, sourceLabel, type Missing } from './studioModel';
import type { StudioData } from './useStudioData';
import { unusedValues } from './useTableRows';
import styles from './Studio.module.scss';

export interface SourceTableProps {
    sources: readonly StudioSource[];
    data: StudioData;
    /** The places of those whose stage is gone. */
    gone?: ReadonlySet<number>;
    missing?: Missing;
    onColumn: (aSource: StudioSource, aPart: { value?: string; time?: string }) => void;
    onRemove: (aSource: StudioSource) => void;
    onColumnAt?: (aIndex: number, aPart: { value?: string; time?: string }) => void;
    onRemoveAt?: (aIndex: number) => void;
    onAddColumn?: (aSource: StudioSource, aNextValue: string) => void;
    onAdd: () => void;
}

const ColumnPick = ({
    label,
    name,
    names,
    onPick,
    testId,
}: {
    label: string;
    name?: string;
    names: readonly string[];
    onPick: (aName: string) => void;
    testId: string;
}) => (
    <span className={styles.column} data-choices={names.length > 1 || undefined}>
        <small>{label}</small>
        {names.length > 1 ? (
            <Dropdown.Root options={names.map((aName) => ({ value: aName, label: aName }))} value={name} onChange={onPick}>
                <Dropdown.Trigger className={styles.columnButton} data-testid={testId} />
                <Dropdown.Menu className={styles.columnMenu}>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
        ) : (
            <code title={name}>{name}</code>
        )}
    </span>
);

/** What is compared (#1610): where each source is, which of its columns, and the numbers of the period on screen. */
export const SourceTable = ({ sources, data, gone, missing = 'all', onColumn, onRemove, onColumnAt, onRemoveAt, onAddColumn, onAdd }: SourceTableProps) => {
    const { t } = useTranslation();
    const { open } = useManagementTabs();
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const setStageTarget = useSetRecoilState(gStageTarget);
    const show = (aSource: StudioSource) => {
        const sIsFile = isFileSource(aSource);
        if (sIsFile) setStageTarget({ stage: aSource.stage, path: aSource.path });
        else
            setCatalogTarget({
                database: aSource.database,
                user: aSource.user,
                table: aSource.table,
                ...(isTagSource(aSource) ? { tags: [aSource.tag] } : {}),
            });
        const sKind = sIsFile ? 'stages' : 'catalog';
        open(sKind, { name: SCREEN_TITLES[sKind], code: undefined, savedCode: false });
    };
    const sResolved = useMemo(
        () => sources.map((aSource, i) => ({ ...aSource, value: aSource.value ?? data.described[i]?.info?.value })),
        [sources, data.described],
    );
    // the longest one told after a number: the head stands over the numbers, not over it
    const sUnit = data.described.reduce((aLong, { info }) => ((info?.unit?.length ?? 0) > aLong.length ? info!.unit! : aLong), '');
    const unitOf = (aUnit?: string) =>
        sUnit ? (
            <small title={aUnit} data-longest={sUnit}>
                {aUnit ? <span>{aUnit}</span> : null}
            </small>
        ) : null;
    const sUnzoned = data.described.flatMap(({ info }, i) => (info?.zone && sResolved[i] ? [{ name: sourceLabel(sResolved[i], sources), zone: info.zone }] : []));
    const sExtraGroups = useMemo(() => {
        if (!onAddColumn || sources.length >= MAX_SOURCES) return [];
        const sSeen = new Set<string>();
        const sGroups = sources.flatMap((aSource, i) => {
            const sKey = baseSourceKey(aSource);
            if (sSeen.has(sKey)) return [];
            const { info } = data.described[i];
            if (!info || info.values.length <= 1) return [];
            sSeen.add(sKey);
            const sRemaining = unusedValues(aSource, info.values, sResolved);
            if (!sRemaining.length) return [];
            return [{ key: sKey, source: aSource, columns: sRemaining }];
        });
        const sBaseSources = sGroups.map(({ source }) => ({ ...source, value: undefined }));
        return sGroups.map((aGroup, aIndex) => ({
            ...aGroup,
            label: sourceLabel(sBaseSources[aIndex], sBaseSources),
        }));
    }, [onAddColumn, sources, data.described, sResolved]);

    return (
        <section className={styles.sources} aria-label={t('workspace.studio.sources.title')} data-testid="studio-sources">
            <div className={styles.sourceHead} aria-hidden>
                <span />
                <span>{t('workspace.studio.source.label')}</span>
                <span />
                <span className={styles.wideOnly}>{t('dashboard-chart-options.value.label')}</span>
                <span className={styles.wideOnly}>{t('sql-chart.kind-time.label')}</span>
                <span className={styles.period}>{t('workspace.studio.has-values.label')}</span>
                <span className={styles.number}>{t('tag-editor.average.label')}</span>
                <span className={styles.number}>{t('workspace.studio.minimum.label')}</span>
                <span className={styles.number}>
                    {t('workspace.studio.maximum.label')}
                    {unitOf()}
                </span>
                <span />
            </div>
            <ul>
                {sources.map((aSource, i) => {
                    const { info, loading, stats, reason, ...sRead } = data.described[i];
                    const sIsGone = !!gone?.has(i);
                    // the screen says it under the sources, for them all
                    const error = sIsGone ? undefined : sRead.error;
                    const sName = sourceLabel(sResolved[i], sources);
                    const sIsFile = isFileSource(aSource);
                    const sValues = unusedValues(aSource, info?.values ?? [], sResolved.filter((_, j) => i !== j));
                    const change = (aPart: { value?: string; time?: string }) => (onColumnAt ? onColumnAt(i, aPart) : onColumn(aSource, aPart));
                    const sPeriod = sIsGone ? '–' : !info ? '' : !info.range ? t('workspace.studio.no-values.label') : formatRange('time', info.range);
                    // nothing is worked out of it, now or later
                    const sIsNone = sIsGone || (!data.isReading && !!info && (!info.range || !data.shared.range));
                    const number = (aRaw?: string, aValue?: number) => {
                        if (sIsNone) return '–';
                        if (!stats) return '';
                        return <span title={aValue === undefined ? undefined : exactText(aRaw, aValue)}>{formatToldValue(aRaw, aValue)}</span>;
                    };
                    return (
                        <li key={sourceKey(aSource)} data-testid={`studio-source-${i}`}>
                            <i className={styles.color} style={{ background: SOURCE_COLORS[i] }} />
                            <span className={styles.name}>
                                <b title={sIsFile ? aSource.path : sName}>{sName}</b>
                                {missing === 'keep' && sources.length > 1 && i === data.base ? <small>{t('workspace.studio.base.label')}</small> : null}
                            </span>
                            <button
                                type="button"
                                className={styles.place}
                                title={sIsFile ? t('workspace.studio.place-stage.tooltip', { name: aSource.path }) : t('workspace.studio.place-table.tooltip', { name: sName })}
                                onClick={() => show(aSource)}
                                data-testid={`studio-source-${i}-place`}
                            >
                                {isTableSource(aSource) && info?.tableKind ? `${info.tableKind} · ${aSource.database}.${aSource.user}` : placeWords(aSource)}
                            </button>
                            {error !== undefined ? (
                                <p className={styles.refused} role="alert">
                                    <span title={[error, reason].filter(Boolean).join('\n')}>{error}</span>
                                    <button type="button" className={styles.link} onClick={() => data.retry(aSource)}>
                                        {t('new-board.try-again.label')}
                                    </button>
                                </p>
                            ) : (
                                <>
                                    <span className={styles.columns}>
                                        <ColumnPick
                                            label={t('dashboard-chart-options.value.label')}
                                            name={sIsGone ? aSource.value : info?.value}
                                            names={sValues}
                                            onPick={(value) => change({ value })}
                                            testId={`studio-source-${i}-value`}
                                        />
                                        <ColumnPick
                                            label={t('sql-chart.kind-time.label')}
                                            name={sIsGone && sIsFile ? aSource.time : info?.time}
                                            names={info?.times ?? []}
                                            onPick={(time) => change({ time })}
                                            testId={`studio-source-${i}-time`}
                                        />
                                    </span>
                                    <span className={styles.period} title={info?.range ? formatRange('time', info.range) : undefined}>
                                        {loading && !info ? t('workspace.studio.reading.label') : sPeriod}
                                    </span>
                                    <span className={styles.number}>{number(stats?.rawAverage, stats?.average)}</span>
                                    <span className={styles.number}>{number(stats?.rawMin, stats?.min)}</span>
                                    <span className={styles.number}>
                                        {number(stats?.rawMax, stats?.max)}
                                        {unitOf(sIsNone ? undefined : info?.unit)}
                                    </span>
                                </>
                            )}
                            <IconButton
                                variant="ghost"
                                size="icon"
                                className={styles.remove}
                                icon={<LuX size={16} />}
                                aria-label={t('workspace.studio.remove.label', { name: sName })}
                                title={t('workspace.studio.remove.label', { name: sName })}
                                onClick={() => (onRemoveAt ? onRemoveAt(i) : onRemove(aSource))}
                                data-testid={`studio-source-${i}-remove`}
                            />
                        </li>
                    );
                })}
            </ul>
            {sUnzoned.length ? (
                <p className={styles.zone} data-testid="studio-zone">
                    {t('workspace.studio.no-zone.message', {
                        count: sUnzoned.length,
                        names: sUnzoned.map(({ name }) => name).join(', '),
                        zone: sUnzoned[0].zone,
                    })}
                </p>
            ) : null}
            {sources.length < MAX_SOURCES ? (
                <div className={styles.sourceActions}>
                    <Button variant="ghost" size="sm" className={styles.add} icon={<LuPlus size={15} />} onClick={onAdd} data-testid="studio-add">
                        {t('workspace.studio.add-source.label')}
                    </Button>
                    {sExtraGroups.length && onAddColumn ? (
                        <Menu.Root>
                            <Menu.Trigger>
                                {(aIsOpen) => (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className={styles.add}
                                        icon={<LuPlus size={15} />}
                                        aria-haspopup="menu"
                                        aria-expanded={aIsOpen}
                                        data-testid="studio-add-column"
                                    >
                                        {t('workspace.studio.add-column.label')}
                                        <LuChevronDown size={14} aria-hidden />
                                    </Button>
                                )}
                            </Menu.Trigger>
                            <Menu.Content align="left" keyboard className={styles.columnAddMenu} data-testid="studio-add-column-menu">
                                {sExtraGroups.map(({ key, source, label, columns }, aGroupIndex) => (
                                    <Fragment key={key}>
                                        {aGroupIndex > 0 ? <Menu.Divider /> : null}
                                        <div className={styles.columnMenuGroup}>{label}</div>
                                        {columns.map((aColumn) => (
                                            <Menu.Item
                                                key={`${key}:${aColumn}`}
                                                aria-label={`${label} · ${aColumn}`}
                                                restoreTriggerFocusOnKeyboardSelect
                                                onClick={() => onAddColumn(source, aColumn)}
                                                data-testid={`studio-add-column-${aGroupIndex}-${aColumn}`}
                                            >
                                                <code>{aColumn}</code>
                                            </Menu.Item>
                                        ))}
                                    </Fragment>
                                ))}
                            </Menu.Content>
                        </Menu.Root>
                    ) : null}
                </div>
            ) : null}
        </section>
    );
};
