import { useState } from 'react';
import {
    countTags,
    listTags,
    readExtent,
    readSchema,
    TAG_LIST_LIMIT,
    valueColumns,
    type CatalogExtent,
    type CatalogRange,
    type CatalogSchema,
    type CatalogTable,
    type CatalogTag,
} from '@/api/repository/catalog';
import type { CatalogTarget } from '@/recoil/catalog';
import { isIntervalUsable, joinRanges, MAX_TAGS, periodRange, type ChartSettings, type Period } from './catalogModel';
import { useRead } from './useRead';

/** Tags shown before any is picked. */
const FIRST_TAGS = 3;

export interface TableData {
    table: CatalogTable;
    schema?: CatalogSchema;
    extent?: CatalogExtent;
    /** Up to TAG_LIST_LIMIT of the table's tags, in name order. */
    allTags: readonly CatalogTag[];
    tagCount: number;
    /** The picked tags, and what is known of each. */
    tags: readonly string[];
    picked: readonly (CatalogTag | undefined)[];
    /** One unit for all of them, or none. */
    unit?: string;
    /** Changes when the whole screen is read again. */
    version: number;
}

/** A table's columns, tags and period: what every tab of the data explorer stands on. */
export const useTableData = (table: CatalogTable, aTarget: CatalogTarget | null, version: number) => {
    const [sPicked, setPicked] = useState<readonly string[]>(() => aTarget?.tags?.slice(0, MAX_TAGS) ?? []);
    const [sPeriod, setPeriod] = useState<Period>(() => (aTarget?.from !== undefined && aTarget.to !== undefined ? [aTarget.from, aTarget.to] : '1h'));
    const [zoom, setZoom] = useState<CatalogRange>();
    const [sSettings, setSettings] = useState<ChartSettings>({ value: '', aggregate: 'band', interval: 0, compare: 0 });

    const sSchema = useRead(String(version), () => readSchema(table));
    const schema = sSchema.data;
    const canRead = table.readable && schema && table.kind !== 'VIEW';
    const sExtent = useRead(canRead ? `${version}${schema.axis?.column}` : null, () => readExtent(table, schema!.axis));
    const sTags = useRead(canRead && schema.tag ? `${version}` : null, async () => {
        const allTags = await listTags(table, schema!);
        const tagCount = allTags.length < TAG_LIST_LIMIT ? allTags.length : await countTags(table);
        // one asked for by name may be past the end of the list
        const sMissing = sPicked.filter((aName) => !allTags.some(({ name }) => name === aName));
        return { allTags, tagCount, extra: sMissing.length ? await listTags(table, schema!, '', sMissing) : [] };
    });

    const { allTags = [], tagCount = 0, extra = [] } = sTags.data ?? {};
    const sFound = sPicked.map((aName) => [...allTags, ...extra].find(({ name }) => name === aName));
    // tags dropped since, or asked for in another table
    const sThere = sTags.data ? sPicked.filter((_, i) => sFound[i]) : sPicked;
    const tags = sThere.length ? sThere : allTags.slice(0, FIRST_TAGS).map(({ name }) => name);
    const picked = tags.map((aTag) => [...allTags, ...extra].find(({ name }) => name === aTag));
    const sUnits = new Set(picked.map((aTag) => aTag?.unit));
    const values = schema ? valueColumns(schema) : [];
    const period: Period = schema?.axis?.kind === 'distance' && !Array.isArray(sPeriod) ? 'all' : sPeriod;
    const sKnown = picked.every((aTag) => aTag?.range) ? joinRanges(picked.map((aTag) => aTag?.range)) : undefined;
    const data: TableData = {
        table,
        schema,
        extent: sExtent.data,
        allTags,
        tagCount,
        tags,
        picked,
        unit: sUnits.size === 1 ? [...sUnits][0] : undefined,
        version,
    };
    const range = schema?.axis && sExtent.data ? periodRange(period, sKnown ?? sExtent.data.range) : undefined;
    const shown = zoom ?? range;
    return {
        data,
        values,
        settings: {
            ...sSettings,
            value: values.some(({ name }) => name === sSettings.value) ? sSettings.value : (values[0]?.name ?? ''),
            // one picked for a longer or a shorter range waits until it fits again
            interval: shown && !isIntervalUsable(sSettings.interval, shown) ? 0 : sSettings.interval,
        },
        period,
        range,
        zoom,
        /** What the chart and the grid show: the part picked on the chart, or the whole period. */
        shown,
        loading: sSchema.loading || sExtent.loading || sTags.loading,
        error: sSchema.error ?? sExtent.error ?? sTags.error,
        reload: () => [sSchema, sExtent, sTags].forEach((aRead) => aRead.reload()),
        setTags: setPicked,
        setPeriod: (aPeriod: Period) => {
            setPeriod(aPeriod);
            setZoom(undefined);
        },
        setZoom,
        setSettings: (aChange: Partial<ChartSettings>) => setSettings((aSettings) => ({ ...aSettings, ...aChange })),
    };
};

export type TableState = ReturnType<typeof useTableData>;
