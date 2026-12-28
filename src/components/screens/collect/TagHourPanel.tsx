import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuDatabase, LuMicroscope } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { HOUR_MS, HOUR_STEP_SECONDS, readTagHour, type TagTable } from '@/api/repository/collectHealth';
import { Button } from '@/design-system/components';
import { gCatalogTarget } from '@/recoil/catalog';
import { gStudioSources } from '@/recoil/stages';
import { useHomeOpen } from '../home/useHomeOpen';
import { LINE_COLORS } from '../monitor/chartOption';
import { MonitorChart } from '../monitor/MonitorChart';
import { RetryButton } from '../monitor/MetricsPage';
import { clock, compact, dayClock, reasonText, span, whole } from '../monitor/monitorFormat';
import { usePolled } from '../monitor/usePolled';
import { hourIntervals, hourPoints, type TagHealth } from './tagHealth';
import styles from '../monitor/Monitor.module.scss';

export interface TagHourPanelProps {
    table: TagTable;
    tag: TagHealth;
    /** The server's clock now. */
    now: number;
    /** Another number reads the hour again. */
    revision: number;
}

/** What a tag did in its last hour: read when its row is opened, since it takes the server a second for a million rows. */
export const TagHourPanel = ({ table, tag, now, revision }: TagHourPanelProps) => {
    const { t } = useTranslation();
    const sNow = useRef(now);
    sNow.current = now;
    const open = useHomeOpen();
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const setStudioSources = useSetRecoilState(gStudioSources);
    const read = useCallback(() => readTagHour(table, tag.tag, sNow.current), [table, tag.tag, revision]);
    const { data, reason, refresh } = usePolled(read, { active: true, every: null, subject: `${table.id}/${tag.tag}` });

    const sSeries = useMemo(() => (data ? [{ name: t('workspace.monitor.average.label'), color: LINE_COLORS.first, points: hourPoints(data) }] : []), [data, t]);
    const sIsStopped = tag.state === 'stopped' && !!data && tag.last >= data.from && tag.last <= data.to;
    const sMarks = useMemo(() => (sIsStopped ? [{ at: tag.last, label: t('workspace.collect.stopped-at.label', { time: clock(tag.last) }) }] : undefined), [sIsStopped, tag.last, t]);

    const explore = () => {
        // a tag that stopped earlier is shown where it still had data
        const { from, to } = data?.buckets.length ? data : { from: tag.last - HOUR_MS, to: tag.last };
        setCatalogTarget({ database: table.database, user: table.user, table: table.table, tags: [tag.tag], from, to });
        open.screen('catalog');
    };
    const addToStudio = () => {
        setStudioSources([{ database: table.database, user: table.user, table: table.table, tag: tag.tag }]);
        open.screen('studio');
    };

    if (!data)
        return reason === undefined ? (
            <p className={styles.hourNote} role="status">
                {t('workspace.collect.hour-loading.message')}
            </p>
        ) : (
            <div className={styles.hourNote}>
                <p className={styles.errorText}>{t('workspace.collect.hour-load.error', { reason: reasonText(reason) })}</p>
                <RetryButton screen="collect" onRetry={refresh} />
            </div>
        );

    const sRows = data.buckets.reduce((aSum, { rows }) => aSum + rows, 0);
    // the last value itself, in the big number and under the chart: the line ends in the average of its last seconds
    const sLatest = typeof data.latest === 'number' ? { name: t('workspace.collect.latest.label'), color: LINE_COLORS.first, text: compact(data.latest) } : undefined;
    const sIntervals = hourIntervals(data, tag.first);
    const sFacts: { label: string; value: string }[] = [
        { label: t('workspace.collect.hour-rows.label'), value: whole(sRows) },
        ...(sLatest ? [{ label: sLatest.name, value: sLatest.text }] : []),
        ...(sIntervals
            ? [
                  { label: t('workspace.collect.usual.label'), value: span(sIntervals.usual) },
                  { label: t('workspace.collect.longest.label'), value: span(sIntervals.longest) },
                  { label: t('workspace.collect.gaps.label'), value: whole(sIntervals.gaps) },
              ]
            : []),
        ...(tag.written !== tag.newest ? [{ label: t('workspace.collect.written.label'), value: dayClock(tag.written, now) }] : []),
    ];
    const sActions = (
        <div className={styles.hourActions}>
            <Button
                variant="secondary"
                size="sm"
                className={`${styles.button} ${styles.buttonQuiet}`}
                icon={<LuDatabase size={15} />}
                onClick={explore}
                data-testid="collect-tag-explore"
            >
                {t('workspace.collect.explore.label')}
            </Button>
            <Button
                variant="secondary"
                size="sm"
                className={`${styles.button} ${styles.buttonQuiet}`}
                icon={<LuMicroscope size={15} />}
                onClick={addToStudio}
                data-testid="collect-tag-studio"
            >
                {t('workspace.stages.add-studio.label')}
            </Button>
        </div>
    );
    return (
        <div className={styles.hour} data-testid="collect-tag-hour">
            {sRows && data.column ? (
                <MonitorChart
                    title={t('workspace.monitor.last-hour.label')}
                    unit={t('workspace.collect.hour-chart.label', { column: data.column, seconds: HOUR_STEP_SECONDS })}
                    series={sSeries}
                    values={sLatest && [sLatest]}
                    from={data.from}
                    to={data.to}
                    format={compact}
                    height={136}
                    fit
                    seconds
                    marks={sMarks}
                    action={sActions}
                />
            ) : (
                <div className={styles.hourHead}>
                    <p className={styles.hourNote}>{t(sRows ? 'workspace.collect.no-numbers.message' : 'workspace.collect.hour-empty.message')}</p>
                    {sActions}
                </div>
            )}
            <dl className={styles.facts}>
                {sFacts.map(({ label, value }) => (
                    <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
};
