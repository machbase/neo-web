import { readBins, readHistogram, readLatestRows, readPoints, readStats, type CatalogRange, type CatalogStats } from '@/api/repository/catalog';
import { autoStep, spacingOfBins, spacingOfPlaces, type PeriodEnds, type Spacing } from './catalogModel';
import { seriesQuery, useCost } from './useSeries';
import type { TableData } from './useTableData';
import { useRead } from './useRead';

/** This few rows are received one by one, and every time between two of them is known. */
const EACH_ROW = 20_000;
const MOST_BINS = 2000;
/** Tags are not all written at once: a table's newest rows are this far from complete. */
const LATE = 60_000;
export const BARS = 24;

export interface TagSummary {
    tag: string;
    stats: CatalogStats;
    spacing: Spacing;
    /** How many values are in each of BARS equal parts, from the smallest to the largest; none when all values are the same. */
    bars: number[];
}

/** Which ends of the period this tag goes on past: one that began in it was not missing before that. */
const readEnds = async ({ table, schema, extent }: TableData, aTag: string, [aFrom, aTo]: CatalogRange): Promise<PeriodEnds> => {
    const { column, kind } = schema!.axis!;
    const [sOldest, sNewest] = extent?.range ?? [aFrom, aTo];
    const to = Math.min(aTo, sNewest);
    const hasRows = async (aRange: CatalogRange) =>
        aRange[0] < aRange[1] && (await readLatestRows({ table, schema: schema!, columns: [column], tags: [aTag], range: aRange }, 1)).rows.length > 0;
    // time passes for every tag, a distance only for the one that covers it
    const [isBefore, isAfter] = await Promise.all([hasRows([sOldest, aFrom]), kind === 'time' || hasRows([to, sNewest])]);
    return { from: isBefore ? aFrom : undefined, to: isAfter ? to : undefined, late: kind === 'time' && to > Date.now() - LATE ? LATE : 0 };
};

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
                // with less than two values there is no usual interval to tell a gap by
                const sEnds = count > 1 ? await readEnds(aData, tag, aRange!) : {};
                const [spacing, bars] = await Promise.all([
                    count <= EACH_ROW
                        ? readPoints(sQuery, EACH_ROW * 2).then((aPoints) =>
                              spacingOfPlaces(
                                  aPoints.filter(([, aCell]) => aCell !== null).map(([aAt]) => aAt),
                                  sEnds,
                              ),
                          )
                        : readBins(sQuery, sStep).then((aBins) => spacingOfBins(aBins, sStep, sEnds)),
                    min !== undefined && max !== undefined && max > min ? readHistogram(sQuery, min, max, BARS) : [],
                ]);
                return { tag, stats, spacing, bars };
            }),
        ),
    );
    return { ...read, cost };
};
