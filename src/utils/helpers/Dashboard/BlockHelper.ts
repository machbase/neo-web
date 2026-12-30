import type { TransformBlockType } from '@/utils/dashboardTypes/transformTypes';
import { panelSpec } from '@/utils/dashboardTypes/panelSpecs';
import { FakeTQL } from '@/utils/TQL/TqlQueryHelper';

export const FakeTextBlock = {
    block: {
        alias: '',
        dataType: '',
        idx: 0,
        name: '',
        query: FakeTQL,
        sql: '',
        tql: '',
        useQuery: true,
        trx: false,
    },
    alias: {
        color: '#EB5757',
        name: '',
        type: 'block',
        useQuery: true,
    },
};

export type CalcBlockTotalType = {
    query: number;
    trx: number;
    total: number;
    limit: number;
    addable: boolean;
};
export const CalcBlockTotal = (aPanelOption: any): CalcBlockTotalType => {
    const spec = panelSpec(aPanelOption?.type);
    const limit = aPanelOption?.chartOptions?.tagLimit ?? 12;
    if (!spec?.blocks) return { query: 0, trx: 0, total: 0, limit, addable: false };
    const query = Array.isArray(aPanelOption?.blockList) ? aPanelOption.blockList.filter((block: any) => block?.isVisible).length : 0;
    const trx = Array.isArray(aPanelOption?.transformBlockList) ? aPanelOption.transformBlockList.filter((block: TransformBlockType) => block?.isVisible).length : 0;
    const total = spec.transformOrder === null ? query : query + trx;
    return { query, trx, total, limit, addable: total < limit };
};

/**
 * The axis series lists after a block is deleted.
 *
 * Both axes name series by their position in `blockList`, so removing a block shifts everything after
 * it down by one. Left unrenumbered the list points at the wrong series - or past the end of the list,
 * which is what made an Adv scatter throw on its x-axis block once that block was gone.
 */
export const renumberBlockIndicesAfterDelete = (aIndexList: any, aDeletedIdx: number): number[] => {
    if (!Array.isArray(aIndexList)) return [];
    return aIndexList.filter((aIdx: number) => aIdx !== aDeletedIdx).map((aIdx: number) => (aIdx > aDeletedIdx && (aIdx < 100) === (aDeletedIdx < 100) ? aIdx - 1 : aIdx));
};

/**
 * The same renumbering for the x-axis, which names exactly one series and cannot go without one: if the
 * deleted block WAS the x-axis, the panel falls back to the first remaining series.
 */
export const renumberXAxisAfterDelete = (aXAxisOptions: any, aDeletedIdx: number) => {
    if (!Array.isArray(aXAxisOptions) || !aXAxisOptions[0]) return aXAxisOptions;
    const sRenumbered = renumberBlockIndicesAfterDelete(aXAxisOptions[0].useBlockList, aDeletedIdx);
    return [{ ...aXAxisOptions[0], useBlockList: sRenumbered.length > 0 ? sRenumbered : [0] }, ...aXAxisOptions.slice(1)];
};

// Formula letters are positions. Removing an earlier row would silently
// retarget a later letter, even when the transform is currently hidden.
export function canDeleteSeries(panel: any, index: number) {
    return index >= 0 && !panel.transformBlockList?.some((item: TransformBlockType) =>
        item?.selectedBlockIdxList?.some(selected => selected >= index));
}

export function afterSeriesDelete(panel: any, deleted: number | 'all-transforms') {
    const shift = (list: number[]) => deleted === 'all-transforms'
        ? list.filter(index => index < 100)
        : renumberBlockIndicesAfterDelete(list, deleted);
    const next = { ...panel };
    if (Array.isArray(panel.yAxisOptions)) {
        next.yAxisOptions = panel.yAxisOptions.map((axis: any, i: number) => i && Array.isArray(axis?.useBlockList)
            ? { ...axis, useBlockList: shift(axis.useBlockList) } : axis);
    }
    if (typeof deleted === 'number' && deleted < 100 && panel.xAxisOptions) {
        next.xAxisOptions = renumberXAxisAfterDelete(panel.xAxisOptions, deleted);
    }
    for (const field of ['textSeries', 'chartSeries']) {
        if (Array.isArray(panel.chartOptions?.[field])) {
            next.chartOptions = { ...next.chartOptions, [field]: shift(panel.chartOptions[field]) };
        }
    }
    return next;
}

export function deleteQueryRow(panel: any, index: number) {
    if (!canDeleteSeries(panel, index) || panel.blockList.length <= 1 || index >= panel.blockList.length) return panel;
    // Legacy rows beyond the query range cannot be named by an axis.
    const next = index < 100 ? afterSeriesDelete(panel, index) : { ...panel };
    const without = (items: any[]) => items.filter((_, i) => i !== index);
    next.blockList = without(panel.blockList);
    if (panel.type === 'Geomap') {
        next.chartOptions = { ...next.chartOptions };
        for (const key of ['coorLat', 'coorLon', 'marker']) {
            if (Array.isArray(next.chartOptions[key])) next.chartOptions[key] = without(next.chartOptions[key]);
        }
    }
    return next;
}
