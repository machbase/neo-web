import { useTranslation } from 'react-i18next';
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { EChart } from '@/components/chart/EChart';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { useThemeVersion } from '@/design-system/theme';
import { spokenRange } from './catalogModel';
import { GRID, seriesChartOption, seriesLabel, TAG_COLORS, type ChartSeries } from './seriesOption';
import styles from './Catalog.module.scss';

/** A shorter drag is a click that slipped. */
const LEAST_DRAG = 6;

export interface SeriesChartProps {
    series: readonly ChartSeries[];
    range: CatalogRange;
    axis: CatalogAxis['kind'];
    onPick: (aRange: CatalogRange) => void;
    onSelectAt?: (aAt: number) => void;
    /** Little room upward: three values on the axis at most. */
    isLow?: boolean;
    /** Has the last word on how it is drawn. */
    adjustOption?: (aOption: any, aIsLow: boolean) => any;
}

/** The picked tags over the range. Dragging across it picks a part. */
export const SeriesChart = ({ series, range, axis, onPick, onSelectAt, isLow = false, adjustOption }: SeriesChartProps) => {
    const { i18n } = useTranslation();
    const sTheme = useThemeVersion();
    const sOption = useMemo(
        () => {
            const sDrawn = seriesChartOption(series, range, axis, isLow);
            return adjustOption ? adjustOption(sDrawn, isLow) : sDrawn;
        },
        // the option holds the theme's colors and the axis's words as they are now
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [series, range, axis, isLow, adjustOption, sTheme, i18n.resolvedLanguage],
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
            <EChart option={sOption} notMerge className={styles.fill} />
            {sDrag ? (
                <span
                    className={styles.drag}
                    style={{
                        left: Math.min(sDrag.from, sDrag.to),
                        width: Math.abs(sDrag.to - sDrag.from),
                        top: GRID.top,
                        bottom: GRID.bottom,
                        background: `color-mix(in srgb, ${TAG_COLORS[0]} 14%, transparent)`,
                    }}
                />
            ) : null}
        </div>
    );
};
