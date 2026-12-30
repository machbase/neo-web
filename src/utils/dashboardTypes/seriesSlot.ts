import type { DataKind } from './panelSpecs';

export type Query = Readonly<{
    query: string;
    sql: string;
    tql?: string;
    alias: string;
    dataType: DataKind;
    idx?: number;
    name?: string;
    useQuery?: boolean;
    trx?: boolean;
    time?: { start: unknown; end: unknown };
    isFakePlaceholder?: boolean;
    color?: string;
}>;
export type Alias = Readonly<{ name: string; color: string; type: 'block' | 'trxBlock'; useQuery?: boolean }>;

export type SeriesSlot = Readonly<{
    origin: Readonly<{ kind: 'block' | 'transform'; index: number }>;
    query: Query;
    alias: Alias;
    visible: boolean;
}>;

export const seriesIndex = ({ origin }: SeriesSlot) => origin.index + (origin.kind === 'transform' ? 100 : 0);

export function projectSeries(slots: readonly SeriesSlot[]) {
    return {
        queries: slots.map(({ query, alias }) => ({ ...query, color: alias.color })),
        aliases: slots.map(slot => ({ ...slot.alias, sourceIndex: seriesIndex(slot) })),
    };
}
