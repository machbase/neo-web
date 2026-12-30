import { readPanelSeries } from '@/utils/dashboardExport';
import type { DataKind } from '@/utils/dashboardTypes/panelSpecs';
import { projectSeries, type SeriesSlot } from '@/utils/dashboardTypes/seriesSlot';

export type Projection = (panel: any, read: (kind: DataKind) => SeriesSlot[], slots: SeriesSlot[]) => SeriesSlot[];

export function panelSeries(input: any, rollup: unknown, time: Parameters<typeof readPanelSeries>[2], id: string, project: Projection,
    variables?: Parameters<typeof readPanelSeries>[3]) {
    const { panel, read, slots, injection } = readPanelSeries(input, rollup, time, variables, id);
    const selected = project(panel, read, slots);
    return { ...projectSeries(selected), panel, slots: selected, injection };
}

export const visible: Projection = (_panel, _read, slots) => slots.filter(slot => slot.visible);
