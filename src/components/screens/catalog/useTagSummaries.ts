import { readBins, readHistogram, readPoints, readStats, type CatalogRange, type CatalogStats } from '@/api/repository/catalog';
import { autoStep, spacingOfBins, spacingOfPlaces, type Spacing } from './catalogModel';
import { seriesQuery, useCost } from './useSeries';
import type { TableData } from './useTableData';
import { useRead } from './useRead';

/** This few rows are received one by one, and every time between two of them is known. */
const EACH_ROW = 20_000;
const MOST_BINS = 2000;
export const BARS = 24;

export interface TagSummary {
    tag: string;
    stats: CatalogStats;
    spacing: Spacing;
    /** How many values are in each of BARS equal parts, from the smallest to the largest; none when all values are the same. */
    bars: number[];
}

/** What the statistics tab shows of each picked tag over the period. */
export const useTagSummaries = (aData: TableData, aValue: string, aRange: CatalogRange | undefined) => {
    const { table, schema, tags, version } = aData;
    const sKey = JSON.stringify([tags, aValue, aRange, version]);
    const cost = useCost(aData, aRange, sKey);
    const read = useRead<TagSummary[]>(aRange && aValue && tags.length && cost.free ? sKey : null, () =>
        Promise.all(
            tags.map(async (tag): Promise<TagSummary> => {
                const sQuery = seriesQuery(table, schema!, tag, aValue, aRange!);
                const stats = await readStats(sQuery);
                const { count, min, max } = stats;
                const sStep = autoStep(schema!.axis!.kind, aRange!, MOST_BINS);
                const [spacing, bars] = await Promise.all([
                    count <= EACH_ROW
                        ? readPoints(sQuery, EACH_ROW * 2).then((aPoints) => spacingOfPlaces(aPoints.filter(([, aCell]) => aCell !== null).map(([aAt]) => aAt)))
                        : readBins(sQuery, sStep).then((aBins) => spacingOfBins(aBins, sStep)),
                    min !== undefined && max !== undefined && max > min ? readHistogram(sQuery, min, max, BARS) : [],
                ]);
                return { tag, stats, spacing, bars };
            }),
        ),
    );
    return { ...read, cost };
};
