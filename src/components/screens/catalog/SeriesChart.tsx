import { useTranslation } from 'react-i18next';
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { EChart } from '@/components/chart/EChart';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { useThemeVersion } from '@/design-system/theme';
import { getEcharts } from '@/plugin/echartsRuntime';
import { besidePointer } from '../monitor/chartOption';
import { spokenRange } from './catalogModel';
import { GRID, seriesChartOption, seriesLabel, TAG_COLORS, type ChartSeries } from './seriesOption';
import styles from './Catalog.module.scss';

/** A shorter drag is a click that slipped. */
const LEAST_DRAG = 6;
/** Room over a low chart's plot for what is told of a place in it. */
const LOW_TOP = 22;

export interface SeriesChartProps {
    series: readonly ChartSeries[];
    range: CatalogRange;
    axis: CatalogAxis['kind'];
    onPick: (aRange: CatalogRange) => void;
    onSelectAt?: (aAt: number) => void;
    /** Little room upward: three values on the axis at most. */
    isLow?: boolean;
    /** Charts of the same group show the same moment under the pointer. */
    group?: string;
    /** The times the charts of a group are drawn at, the same for them all. */
    moments?: readonly number[];
    /** Has the last word on how it is drawn. */
    adjustOption?: (aOption: any, aIsLow: boolean) => any;
}

/** The values at the pointer; in a chart that only moves with the pointed one, small and without the time. */
const followed = (aFormat: (aParams: any) => HTMLElement, isPointed: () => boolean) => (aParams: any) => {
    const sBox = aFormat(aParams);
    if (isPointed()) return sBox;
    sBox.firstChild?.remove();
    sBox.classList.add(styles.tipSmall);
    return sBox;
};

/**
 * A chart moves with the pointed one by its first series, which may have nothing at that time while another does: the
 * first of them is one that is not seen, with a value wherever any of the chart's has one.
 */
const guide = (aSeries: readonly ChartSeries[], aMoments: readonly number[]) => {
    const sValues = new Map<number, number>();
    for (const { points } of aSeries) for (const { at, value } of points) if (value !== null && !sValues.has(at)) sValues.set(at, value);
    return {
        name: 'guide',
        type: 'line',
        silent: true,
        symbol: 'none',
        lineStyle: { opacity: 0 },
        data: aMoments.map((aAt) => [aAt, sValues.get(aAt) ?? null]),
    };
};

/** The picked tags over the range. Dragging across it picks a part. */
export const SeriesChart = ({ series, range, axis, onPick, onSelectAt, isLow = false, group, moments, adjustOption }: SeriesChartProps) => {
    const { i18n } = useTranslation();
    const sTheme = useThemeVersion();
    const sIsPointed = useRef(false);
    const sGrid = isLow ? { ...GRID, top: LOW_TOP } : GRID;
    const sOption = useMemo(
        () => {
            const sOwn = seriesChartOption(series, range, axis, isLow);
            // beside the line the pointer brings up, which stands at the nearest time and not at the pointer; under the words of a low chart
            const position = (_point: number[], aParams: any, aDom: unknown, aRect: unknown, aSize: { contentSize: number[]; viewSize: number[] }) => {
                const sAt = Number((Array.isArray(aParams) ? aParams[0] : aParams)?.axisValue);
                const sLine = GRID.left + ((sAt - range[0]) / (range[1] - range[0] || 1)) * (aSize.viewSize[0] - GRID.left - GRID.right);
                const [sLeft, sTop] = besidePointer([sLine, 0], aParams, aDom, aRect, aSize);
                return [sLeft, isLow ? LOW_TOP + sTop : sTop];
            };
            const sDrawn = {
                ...sOwn,
                grid: { ...sOwn.grid, ...sGrid },
                ...(group
                    ? {
                          tooltip: { ...sOwn.tooltip, position, formatter: followed(sOwn.tooltip.formatter, () => sIsPointed.current) },
                          series: moments ? [guide(series, moments), ...sOwn.series] : sOwn.series,
                      }
                    : {}),
            };
            return adjustOption ? adjustOption(sDrawn, isLow) : sDrawn;
        },
        // the option holds the theme's colors and the axis's words as they are now
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [series, range, axis, isLow, group, moments, adjustOption, sTheme, i18n.resolvedLanguage],
    );
    const sBox = useRef<HTMLDivElement>(null);
    const [sDrag, setDrag] = useState<{ from: number; to: number } | null>(null);

    const place = (aEvent: PointerEvent) => {
        const { left, width } = sBox.current!.getBoundingClientRect();
        return Math.max(GRID.left, Math.min(width - GRID.right, aEvent.clientX - left));
    };
    const finish = () => {
        if (!sDrag) return;
        setDrag(null);
        const [sLeft, sRight] = [Math.min(sDrag.from, sDrag.to), Math.max(sDrag.from, sDrag.to)];
        const sWidth = sBox.current!.clientWidth - GRID.left - GRID.right;
        if (sWidth <= 0) return;
        const at = (aX: number) => range[0] + ((aX - GRID.left) / sWidth) * (range[1] - range[0]);
        // no finer than a pixel can tell: whole milliseconds, or a round part of a distance
        const sUnit = axis === 'time' ? 1 : 10 ** Math.floor(Math.log10((range[1] - range[0]) / sWidth));
        const sClick = sRight - sLeft < LEAST_DRAG;
        // Time axes keep exact integer milliseconds on both clicks and drags; distance axes keep 12-digit rounding.
        const round = (aAt: number) => (axis === 'time' ? Math.round(aAt) : Number((Math.round(aAt / sUnit) * sUnit).toPrecision(12)));
        if (sClick) {
            onSelectAt?.(round(at(sDrag.from)));
            return;
        }
        const sPicked: CatalogRange = [round(at(sLeft)), round(at(sRight))];
        if (sPicked[1] > sPicked[0]) onPick(sPicked);
    };
    return (
        <div
            ref={sBox}
            className={styles.plot}
            role="img"
            aria-label={`${series.map(seriesLabel).join(', ')}, ${spokenRange(axis, range)}`}
            onPointerEnter={() => {
                sIsPointed.current = true;
            }}
            onPointerLeave={() => {
                sIsPointed.current = false;
            }}
            onPointerDown={(aEvent) => {
                if (aEvent.button !== 0) return;
                aEvent.currentTarget.setPointerCapture(aEvent.pointerId);
                setDrag({ from: place(aEvent), to: place(aEvent) });
            }}
            onPointerMove={(aEvent) => sDrag && setDrag({ ...sDrag, to: place(aEvent) })}
            onPointerUp={finish}
            onPointerCancel={() => setDrag(null)}
            data-testid="catalog-chart"
        >
            <EChart
                option={sOption}
                notMerge
                className={styles.fill}
                onChartReady={(aChart) => {
                    if (!group) return;
                    aChart.group = group;
                    getEcharts()?.connect(group);
                }}
            />
            {sDrag ? (
                <span
                    className={styles.drag}
                    style={{
                        left: Math.min(sDrag.from, sDrag.to),
                        width: Math.abs(sDrag.to - sDrag.from),
                        top: sGrid.top,
                        bottom: GRID.bottom,
                        background: `color-mix(in srgb, ${TAG_COLORS[0]} 14%, transparent)`,
                    }}
                />
            ) : null}
        </div>
    );
};
