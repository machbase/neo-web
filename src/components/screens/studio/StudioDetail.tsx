import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCodeXml, LuX } from 'react-icons/lu';
import {
    DRILL_LIMIT,
    readBucketRows,
    sourceKey,
    type AlignedRow,
    type BucketRowsResult,
    type SourceSql,
    type StudioSource,
} from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { Button, IconButton } from '@/design-system/components';
import { formatCount, formatDateTime, formatValue, localZone } from '../catalog/catalogModel';
import { formatTime } from '../import/importTime';
import { formatDecimalText } from './decimal';
import { sourceErrorText } from './sourceErrorText';
import { cleanDecimalText, differenceTextAt, formatExactValue, sharedDiffUnit, SOURCE_COLORS, sourceLabel } from './studioModel';
import type { StudioView } from './useStudioData';
import catalog from '../catalog/Catalog.module.scss';
import styles from './Studio.module.scss';

export interface StudioDetailProps {
    row: AlignedRow;
    view: StudioView;
    allSources: readonly StudioSource[];
    onClose: () => void;
    onOpenSql?: (aSql: string) => void;
}

/** Keep exact digits for small floats, 7-digit decimals and big ints, while smoothing 15-digit AVG binary noise. */
const readingText = (aRaw: string | undefined, aValue: number) =>
    formatExactValue(aRaw, aValue, aRaw === undefined ? formatValue : () => formatDecimalText(cleanDecimalText(aRaw, aValue)));

type DrillProps = Pick<StudioDetailProps, 'onOpenSql'> & { sql: SourceSql; from: number; to: number };

/** Each instance owns one source and interval. A change of either unmounts it and cancels its request. */
const Drill = ({ sql, from, to, onOpenSql }: DrillProps) => {
    const { t } = useTranslation();
    const [sResult, setResult] = useState<BucketRowsResult>();
    const [sError, setError] = useState<StatementError | string>();
    const [sLoading, setLoading] = useState(false);
    const sRequest = useRef<AbortController>();
    useEffect(() => () => sRequest.current?.abort(), []);

    const load = async () => {
        const sController = new AbortController();
        sRequest.current = sController;
        setLoading(true);
        setError(undefined);
        try {
            const sRows = await readBucketRows(sql, [from, to], DRILL_LIMIT, sController.signal);
            if (!sController.signal.aborted) setResult(sRows);
        } catch (aError) {
            if (!sController.signal.aborted) {
                setError(aError instanceof StatementError ? aError : aError instanceof Error ? aError.message : String(aError));
            }
        } finally {
            if (!sController.signal.aborted) {
                sRequest.current = undefined;
                setLoading(false);
            }
        }
    };
    if (sLoading)
        return (
            <div className={styles.drillActions} role="status">
                {t('workspace.studio.reading.label')}
                <Button
                    size="sm"
                    variant="secondary"
                    data-testid="studio-drill-cancel"
                    onClick={() => {
                        sRequest.current?.abort();
                        setLoading(false);
                    }}
                >
                    {t('common.cancel.label')}
                </Button>
            </div>
        );
    if (sError !== undefined)
        return (
            <div className={styles.drillActions}>
                <span role="alert" className={catalog.problem}>
                    {t('workspace.studio.values.error', { reason: sError instanceof StatementError ? sourceErrorText(sError, t) : sError })}
                </span>
                <Button size="sm" variant="secondary" onClick={load} data-testid="studio-drill-retry">
                    {t('new-board.try-again.label')}
                </Button>
            </div>
        );
    if (!sResult)
        return (
            <Button size="sm" variant="secondary" onClick={load} data-testid="studio-drill-load">
                {t('workspace.studio.drill-load.label')}
            </Button>
        );

    const sZone = localZone();
    return (
        <>
            <div className={styles.drillActions}>
                {sResult.truncated ? (
                    <span role="status" data-testid="studio-drill-truncated">
                        {t('workspace.studio.drill-truncated.message', { limit: DRILL_LIMIT })}
                    </span>
                ) : (
                    <span role="status">
                        {t('workspace.controls.table-rows.label', { count: sResult.rows.length, countText: formatCount(sResult.rows.length) })}
                    </span>
                )}
                {onOpenSql ? (
                    <Button size="sm" variant="secondary" icon={<LuCodeXml size={15} />} onClick={() => onOpenSql(sResult.sql)} data-testid="studio-drill-sql">
                        {t('workspace.studio.open-sql.label')}
                    </Button>
                ) : null}
            </div>
            {sResult.rows.length ? (
                <div className={styles.rawRows} data-testid="studio-drill-rows">
                    <table>
                        <thead>
                            <tr>
                                <th>{t('dashboard-chart-options.time.label')}</th>
                                <th>{t('workspace.catalog.value.label')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sResult.rows.map(({ timeNs, at, raw }, i) => (
                                <tr key={i}>
                                    <td>{/^-?\d+$/.test(timeNs) ? formatTime(timeNs, sZone) : formatDateTime(at)}</td>
                                    <td>{raw || '–'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </>
    );
};

export const StudioDetail = ({ row, view, allSources, onClose, onOpenSql }: StudioDetailProps) => {
    const { t } = useTranslation();
    const { sources, step, diff, range, queryRanges, runId = 0 } = view;
    const sBucketFrom = Math.max(row.at, range[0]);
    const sBucketTo = Math.min(row.at + step, range[1]);
    const sZone = localZone();
    const stamp = (aTime: number) => formatTime(String(BigInt(Math.trunc(aTime)) * 1000000n), sZone);
    const sNames = sources.map(({ source }) => sourceLabel(source, allSources));
    const sAvailable = sources.flatMap(({ source, info }, i) => (row.values[i] ? [{ key: sourceKey(source), sql: info.sql, index: i }] : []));
    const [sKey, setKey] = useState<string>();
    const sActive = sAvailable.find(({ key }) => key === sKey) ?? sAvailable[0];
    const sActiveBound = sActive ? (queryRanges?.[sActive.index] ?? range) : range;
    const sDrillFrom = Math.max(row.at, sActiveBound[0]);
    const sDrillTo = Math.min(row.at + step, sActiveBound[1]);
    const sActiveDiff = diff;
    const sMetric = t(sActiveDiff?.metric === 'max' ? 'workspace.catalog.maximum.label' : 'workspace.catalog.average.label');
    const sDiffLines = sActiveDiff
        ? sActiveDiff.targets.flatMap((left) => {
              const right = sActiveDiff.base;
              const sDelta = differenceTextAt(row, { left, right, metric: sActiveDiff.metric });
              if (sDelta === undefined) return [];
              const sUnit = sharedDiffUnit(sources[left].info.unit, sources[right].info.unit);
              return [
                  {
                      key: `${left}:${right}`,
                      color: SOURCE_COLORS[sources[left].at],
                      text: `${sNames[left]} (${sMetric}) − ${sNames[right]} (${sMetric}) = ${formatDecimalText(sDelta)}${sUnit ? ` ${sUnit}` : ''}`,
                  },
              ];
          })
        : [];

    return (
        <section className={styles.detail} aria-label={t('workspace.studio.detail.title')} data-testid="studio-detail">
            <header>
                <h3>{t('workspace.studio.detail.title')}</h3>
                <span>{`[${stamp(sBucketFrom)}, ${stamp(sBucketTo)})`}</span>
                <IconButton
                    variant="ghost"
                    size="icon"
                    className={styles.remove}
                    icon={<LuX size={16} />}
                    aria-label={t('workspace.controls.close-detail.label')}
                    onClick={onClose}
                    data-testid="studio-detail-close"
                />
            </header>
            <div className={styles.summaries}>
                {sources.map(({ info, at }, i) => {
                    const sValue = row.values[i];
                    return (
                        <div key={at}>
                            <div className={styles.name}>
                                <i className={styles.color} style={{ background: SOURCE_COLORS[at] }} />
                                <b title={sNames[i]}>{sNames[i]}</b>
                                {info.unit ? <small>{info.unit}</small> : null}
                            </div>
                            {sValue ? (
                                <dl>
                                    <dt>{t('workspace.catalog.average.label')}</dt>
                                    <dd>{readingText(sValue.rawAverage, sValue.average)}</dd>
                                    <dt>{t('workspace.catalog.minimum.label')}</dt>
                                    <dd>{readingText(sValue.rawMin, sValue.min)}</dd>
                                    <dt>{t('workspace.catalog.maximum.label')}</dt>
                                    <dd>{readingText(sValue.rawMax, sValue.max)}</dd>
                                    {sValue.count !== undefined ? (
                                        <>
                                            <dt>{t('workspace.catalog.samples.label')}</dt>
                                            <dd>{formatCount(sValue.count)}</dd>
                                        </>
                                    ) : null}
                                </dl>
                            ) : (
                                <span aria-label={t('workspace.studio.no-values.label')}>—</span>
                            )}
                        </div>
                    );
                })}
            </div>
            {sDiffLines.length ? (
                <ul className={styles.detailDiffs}>
                    {sDiffLines.map(({ key, color, text }) => (
                        <li key={key}>
                            <i className={styles.color} style={{ background: color }} />
                            <span>{text}</span>
                        </li>
                    ))}
                </ul>
            ) : null}
            {sActive ? (
                <div className={styles.drill}>
                    <div className={`${catalog.segments} ${styles.segments}`} role="group" aria-label={t('workspace.studio.sources.title')}>
                        {sAvailable.map(({ key, index }) => (
                            <button
                                type="button"
                                key={key}
                                aria-pressed={key === sActive.key}
                                onClick={() => setKey(key)}
                                data-testid={`studio-drill-source-${index}`}
                                title={sNames[index]}
                            >
                                {sNames[index]}
                            </button>
                        ))}
                    </div>
                    <Drill
                        key={JSON.stringify([runId, sDrillFrom, sDrillTo, sActive.key, sActive.sql])}
                        sql={sActive.sql}
                        from={sDrillFrom}
                        to={sDrillTo}
                        onOpenSql={onOpenSql}
                    />
                </div>
            ) : null}
        </section>
    );
};
