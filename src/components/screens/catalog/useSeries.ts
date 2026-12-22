import { useState } from 'react';
import {
    readBins,
    readPoints,
    readRollupBins,
    readRollups,
    type CatalogRange,
    type CatalogSchema,
    type CatalogTable,
    type SeriesQuery,
} from '@/api/repository/catalog';
import { autoStep, binSeries, estimateRows, isIntervalUsable, pointSeries, READ_FREELY, type ChartSettings } from './catalogModel';
import type { TableData } from './useTableData';
import { TAG_COLORS, type ChartSeries } from './seriesOption';
import { useRead } from './useRead';

/** This few values are drawn as they are. */
export const RAW_POINTS = 1000;

export const seriesQuery = (aTable: CatalogTable, aSchema: CatalogSchema, tag: string, value: string, range: CatalogRange): SeriesQuery => ({
    table: aTable,
    schema: aSchema as SeriesQuery['schema'],
    tag,
    value,
    range,
});

/** The rows a read of the picked tags goes through, and whether it may start by itself. */
export const useCost = ({ extent, picked, tags }: Pick<TableData, 'extent' | 'picked' | 'tags'>, aRange: CatalogRange | undefined, aKey: string) => {
    const [sAllowed, setAllowed] = useState('');
    const rows = aRange && extent ? tags.reduce((aSum, _, i) => aSum + estimateRows(aRange, picked[i], extent), 0) : 0;
    return { rows, free: rows <= READ_FREELY || sAllowed === aKey, allow: () => setAllowed(aKey) };
};

export interface SeriesAnswer {
    series: ChartSeries[];
    /** The interval's size; 0 when these are the values themselves. */
    step: number;
    fromRollup: boolean;
    range: CatalogRange;
}

/** The picked tags' values over the range, in intervals or as they are. */
export const useSeries = (aData: TableData, aRange: CatalogRange | undefined, aSettings: ChartSettings, aIsShown: boolean) => {
    const { table, schema, tags, version } = aData;
    const { value, aggregate, interval, compare } = aSettings;
    const sKey = JSON.stringify([tags, aRange, aSettings, version]);
    const cost = useCost(aData, aRange, sKey);

    const read = useRead<SeriesAnswer>(aIsShown && aRange && schema?.axis && value && tags.length ? `${sKey}${cost.free}` : null, async () => {
        const sAxis = schema!.axis!.kind;
        const sRange = aRange!;
        const step = interval && isIntervalUsable(interval, sRange) ? interval : autoStep(sAxis, sRange);
        // too many rows to read through by itself: only from a rollup that has these intervals
        const fromRollup =
            cost.rows > READ_FREELY &&
            sAxis === 'time' &&
            step % 1000 === 0 &&
            (await readRollups(table)).some((aRollup) => aRollup.enabled && aRollup.column === value && step % aRollup.interval === 0);
        if (!cost.free && !fromRollup) return { series: [], step: -1, fromRollup, range: sRange };
        const isPlain = !interval && aggregate === 'band';
        const one = async (aTag: string, aShift: number) => {
            const sQuery = seriesQuery(table, schema!, aTag, value, [sRange[0] - aShift, sRange[1] - aShift]);
            const sBins = await (fromRollup ? readRollupBins : readBins)(sQuery, step);
            const sCount = sBins.reduce((aSum, { count }) => aSum + count, 0);
            const isRaw = isPlain && sCount <= RAW_POINTS;
            const sPoints = isRaw
                ? pointSeries((await readPoints(sQuery, RAW_POINTS)).filter(([, aValue]) => aValue !== null))
                : binSeries(sBins, step, aggregate, sQuery.range[0]);
            return { isRaw, points: aShift ? sPoints.map((aPoint) => ({ ...aPoint, at: aPoint.at + aShift })) : sPoints };
        };
        const sNow = await Promise.all(tags.map((aTag) => one(aTag, 0)));
        const sBefore = compare && sAxis === 'time' ? await Promise.all(tags.map((aTag) => one(aTag, compare))) : [];
        const series = [sNow, sBefore].flatMap((aList, j) =>
            aList.map(
                ({ points }, i): ChartSeries => ({
                    name: tags[i],
                    color: TAG_COLORS[i],
                    points: j ? points.map(({ at, value }) => ({ at, value })) : points,
                    dashed: j === 1,
                }),
            ),
        );
        return { series, step: sNow.every(({ isRaw }) => isRaw) ? 0 : step, fromRollup, range: sRange };
    });
    return { ...read, cost };
};
