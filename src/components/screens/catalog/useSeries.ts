import { useState } from 'react';
import {
    readBins,
    readLastValue,
    readLatestValue,
    readPoints,
    readRollupBins,
    readRollups,
    type CatalogRange,
    type CatalogSchema,
    type CatalogTable,
    type SeriesQuery,
} from '@/api/repository/catalog';
import { autoStep, binSeries, estimateRows, pointSeries, READ_FREELY, type ChartSettings } from './catalogModel';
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

/** The picked tags' values over the range, in intervals or as they are. `aIsPart`: the range was picked, and need not go up to the newest value. */
export const useSeries = (aData: TableData, aRange: CatalogRange | undefined, aSettings: ChartSettings, aIsShown: boolean, aIsPart: boolean) => {
    const { table, schema, tags, version } = aData;
    const { value, aggregate, interval, compare } = aSettings;
    const sKey = JSON.stringify([tags, aRange, aSettings, version]);
    const cost = useCost(aData, aRange, sKey);

    const read = useRead<SeriesAnswer>(aIsShown && aRange && schema?.axis && value && tags.length ? `${sKey}${cost.free}${aIsPart}` : null, async () => {
        const sAxis = schema!.axis!.kind;
        const sRange = aRange!;
        const step = interval || autoStep(sAxis, sRange);
        // too many rows to read through by itself: only from a rollup that has these intervals
        const fromRollup =
            cost.rows > READ_FREELY &&
            sAxis === 'time' &&
            step % 1000 === 0 &&
            (await readRollups(table)).some((aRollup) => aRollup.enabled && aRollup.column === value && step % aRollup.interval === 0);
        if (!cost.free && !fromRollup) return { series: [], step: -1, fromRollup, range: sRange };
        const sLines = await Promise.all(
            (compare && sAxis === 'time' ? [0, compare] : [0]).flatMap((aShift) =>
                tags.map(async (aTag, i) => {
                    const sQuery = seriesQuery(table, schema!, aTag, value, [sRange[0] - aShift, sRange[1] - aShift]);
                    return { i, aShift, sQuery, sBins: await (fromRollup ? readRollupBins : readBins)(sQuery, step) };
                }),
            ),
        );
        // one way for every line: values beside averages would not compare
        const isRaw = !interval && aggregate === 'band' && sLines.every(({ sBins }) => sBins.reduce((aSum, { count }) => aSum + count, 0) <= RAW_POINTS);
        const series = await Promise.all(
            sLines.map(async ({ i, aShift, sQuery, sBins }): Promise<ChartSeries> => {
                const sPoints = isRaw
                    ? pointSeries((await readPoints(sQuery, RAW_POINTS)).filter(([, aValue]) => aValue !== null))
                    : binSeries(sBins, step, aggregate, sQuery.range[0]);
                const lastOf = () => {
                    if (isRaw) return sPoints.at(-1)?.value;
                    return readLastValue({ ...sQuery, range: [Math.max(sBins.at(-1)!.at, sQuery.range[0]), sQuery.range[1]] });
                };
                // a tag with nothing in the last hour has a newest value all the same
                const last = aShift ? undefined : sBins.length ? await lastOf() : aIsPart ? undefined : await readLatestValue(table, schema!, tags[i], value);
                return {
                    name: tags[i],
                    last,
                    color: TAG_COLORS[i],
                    points: aShift ? sPoints.map(({ at, value }) => ({ at: at + aShift, value })) : sPoints,
                    dashed: aShift > 0,
                };
            }),
        );
        return { series, step: isRaw ? 0 : step, fromRollup, range: sRange };
    });
    return { ...read, cost };
};
