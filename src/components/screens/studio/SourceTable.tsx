import { useTranslation } from 'react-i18next';
import { LuPlus, LuX } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { isFileSource, sourceKey, type StudioSource } from '@/api/repository/studio';
import { Button, Dropdown, IconButton } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import { gCatalogTarget } from '@/recoil/catalog';
import { gStageTarget } from '@/recoil/stages';
import { formatRange, formatValue } from '../catalog/catalogModel';
import { MAX_SOURCES, placeWords, SOURCE_COLORS, sourceName } from './studioModel';
import type { StudioData } from './useStudioData';
import styles from './Studio.module.scss';

export interface SourceTableProps {
    sources: readonly StudioSource[];
    data: StudioData;
    onColumn: (aSource: StudioSource, aPart: { value?: string; time?: string }) => void;
    onRemove: (aSource: StudioSource) => void;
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
export const SourceTable = ({ sources, data, onColumn, onRemove, onAdd }: SourceTableProps) => {
    const { t } = useTranslation();
    const { open } = useManagementTabs();
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const setStageTarget = useSetRecoilState(gStageTarget);
    const show = (aSource: StudioSource) => {
        const sIsFile = isFileSource(aSource);
        if (sIsFile) setStageTarget({ stage: aSource.stage, path: aSource.path });
        else setCatalogTarget({ database: aSource.database, user: aSource.user, table: aSource.table, tags: [aSource.tag] });
        const sKind = sIsFile ? 'stages' : 'catalog';
        open(sKind, { name: SCREEN_TITLES[sKind], code: undefined, savedCode: false });
    };
    const sUnzoned = data.described.flatMap(({ info }, i) => (info?.zone && sources[i] ? [{ name: sourceName(sources[i]), zone: info.zone }] : []));

    return (
        <section className={styles.sources} aria-label={t('workspace.studio.sources.title')} data-testid="studio-sources">
            <div className={styles.sourceHead} aria-hidden>
                <span />
                <span>{t('panel-editor-ui.source.label')}</span>
                <span />
                <span className={styles.wideOnly}>{t('dashboard-chart-options.value.label')}</span>
                <span className={styles.wideOnly}>{t('dashboard-chart-options.time.label')}</span>
                <span className={styles.period}>{t('workspace.studio.has-values.label')}</span>
                <span className={styles.number}>{t('tag-editor.average.label')}</span>
                <span className={styles.number}>{t('dashboard-chart-options.min.label')}</span>
                <span className={styles.number}>{t('dashboard-chart-options.max.label')}</span>
                <span />
            </div>
            <ul>
                {sources.map((aSource, i) => {
                    const { info, error, loading, stats } = data.described[i];
                    const sName = sourceName(aSource);
                    const sIsFile = isFileSource(aSource);
                    const sPeriod = !info ? '' : !info.range ? t('workspace.studio.no-values.label') : formatRange('time', info.range);
                    // nothing is worked out of it, now or later
                    const sIsNone = !data.isReading && !!info && (!info.range || !data.shared.range);
                    const number = (aPart: 'average' | 'min' | 'max') => (sIsNone ? '–' : stats ? formatValue(stats[aPart]) : '');
                    return (
                        <li key={sourceKey(aSource)} data-testid={`studio-source-${i}`}>
                            <i className={styles.color} style={{ background: SOURCE_COLORS[i] }} />
                            <span className={styles.name}>
                                <b title={sIsFile ? aSource.path : sName}>{sName}</b>
                                {sources.length > 1 && i === data.base ? <small>{t('workspace.studio.base.label')}</small> : null}
                            </span>
                            <button
                                type="button"
                                className={styles.place}
                                title={sIsFile ? t('workspace.studio.place-stage.tooltip', { name: aSource.path }) : t('workspace.studio.place-table.tooltip', { name: sName })}
                                onClick={() => show(aSource)}
                                data-testid={`studio-source-${i}-place`}
                            >
                                {placeWords(aSource)}
                            </button>
                            {error !== undefined ? (
                                <p className={styles.refused} role="alert">
                                    <span title={error}>{error}</span>
                                    <button type="button" className={styles.link} onClick={() => data.retry(aSource)}>
                                        {t('new-board.try-again.label')}
                                    </button>
                                </p>
                            ) : (
                                <>
                                    <span className={styles.columns}>
                                        <ColumnPick
                                            label={t('dashboard-chart-options.value.label')}
                                            name={info?.value}
                                            names={info?.values ?? []}
                                            onPick={(value) => onColumn(aSource, { value })}
                                            testId={`studio-source-${i}-value`}
                                        />
                                        <ColumnPick
                                            label={t('dashboard-chart-options.time.label')}
                                            name={info?.time}
                                            names={info?.times ?? []}
                                            onPick={(time) => onColumn(aSource, { time })}
                                            testId={`studio-source-${i}-time`}
                                        />
                                    </span>
                                    <span className={styles.period} title={info?.range ? formatRange('time', info.range) : undefined}>
                                        {loading && !info ? t('workspace.studio.reading.label') : sPeriod}
                                    </span>
                                    <span className={styles.number}>{number('average')}</span>
                                    <span className={styles.number}>{number('min')}</span>
                                    <span className={styles.number}>
                                        {number('max')}
                                        {info?.unit && !sIsNone ? <small title={info.unit}>{info.unit}</small> : null}
                                    </span>
                                </>
                            )}
                            <IconButton
                                variant="ghost"
                                size="icon"
                                className={styles.remove}
                                icon={<LuX size={15} />}
                                aria-label={t('workspace.studio.remove.label', { name: sName })}
                                title={t('workspace.studio.remove.label', { name: sName })}
                                onClick={() => onRemove(aSource)}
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
                <Button variant="ghost" size="sm" className={styles.add} icon={<LuPlus size={15} />} onClick={onAdd} data-testid="studio-add">
                    {t('workspace.studio.add-source.label')}
                </Button>
            ) : null}
        </section>
    );
};
