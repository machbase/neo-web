import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { sourceKey, type StudioSource } from '@/api/repository/studio';
import { formatRange } from '../catalog/catalogModel';
import { ReadFirst } from '../catalog/ReadFirst';
import { StudioCharts } from './StudioCharts';
import { placeWords, sourceName, stepWords, type StudioSetup } from './studioModel';
import { useStudioData, type StudioView } from './useStudioData';
import catalog from '../catalog/Catalog.module.scss';
import styles from './Studio.module.scss';

const Charts = memo(StudioCharts);

/** One source of what was read together: over the period it shares with the others. */
const onlyOf = (aView: StudioView, aSource: StudioSource): StudioView | undefined => {
    const sAt = aView.sources.findIndex(({ source }) => sourceKey(source) === sourceKey(aSource));
    return sAt < 0
        ? undefined
        : { ...aView, sources: [aView.sources[sAt]], rows: aView.rows.map(({ at, values }) => ({ at, values: [values[sAt]] })), difference: undefined };
};

/** A saved analysis in My workspace (#1610): its charts, worked out now from the sources as they are. */
export const StudioPreview = ({ setup, only }: { setup: StudioSetup; only?: StudioSource }) => {
    const { t } = useTranslation();
    const { described, shared, view, isReading, cost, allow, refresh } = useStudioData(setup);
    const sFailed = described
        .flatMap(({ error }, i): { source: StudioSource; error: string }[] => (error === undefined ? [] : [{ source: setup.sources[i], error }]))
        .filter(({ source }) => !only || sourceKey(source) === sourceKey(only));
    const sView = useMemo(() => (view.data && only ? onlyOf(view.data, only) : view.data), [view.data, only]);
    const sUnit = sView?.sources[0].info.unit;
    const sTitle = useMemo(
        () =>
            only && sView
                ? {
                      name: sourceName(only),
                      words: [placeWords(only), sUnit, stepWords(sView.step), formatRange('time', sView.range)]
                          .filter(Boolean)
                          .join(', '),
                  }
                : undefined,
        // the words are in the language of `t`
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [only, sView, sUnit, t],
    );
    const again = (
        <button type="button" className={styles.link} onClick={() => refresh()}>
            {t('new-board.try-again.label')}
        </button>
    );
    return (
        <div className={only ? styles.previewOne : styles.preview} data-testid="studio-preview">
            {sFailed.map(({ source, error }) => (
                <p key={JSON.stringify(source)} className={catalog.problem} role="alert">
                    {`${sourceName(source)}: ${error} `}
                    {again}
                </p>
            ))}
            {cost !== undefined ? (
                <ReadFirst rows={cost} label={t('workspace.studio.draw.label')} isMiddle onRead={allow} />
            ) : view.error && !view.loading ? (
                <p className={catalog.problem} role="alert">
                    {t('workspace.studio.values.error', { reason: view.error })} {again}
                </p>
            ) : !isReading && !shared.range ? (
                sFailed.length < (only ? 1 : setup.sources.length) ? (
                    <p className={catalog.none}>
                        {shared.whole ? t('workspace.studio.apart-period.message') : t('workspace.studio.apart.message')}
                    </p>
                ) : null
            ) : sView ? (
                <>
                    {only ? null : <p className={styles.previewPeriod}>{formatRange('time', sView.range)}</p>}
                    <Charts view={sView} title={sTitle} />
                </>
            ) : sFailed.length && !view.loading ? null : (
                <p className={catalog.none} role="status">
                    {t('workspace.studio.reading-sources.message')}
                </p>
            )}
        </div>
    );
};
