import { isNumericType } from '@/utils/isNumericType';
import { TAG_COLORS } from '@/components/screens/catalog/tagColors';
import type { STATEMENT_TYPE } from '@/utils/sqlFormatter';

// What the SQL editor's CHART tab draws (#1610): the columns picked for it, and the rows made into series.

/** The rows drawn; one more is asked for, to know whether there are others. */
export const CHART_ROWS = 5000;
/** The series drawn at once: no two have the same colour. */
export const CHART_SERIES = 8;
/** The first four are the tags' colours in the mockup (#1610). Deeper on the light screen (global.scss). */
export const SERIES_COLORS = [...TAG_COLORS, 'var(--series-5, #a88b2c)', 'var(--series-6, #9887ef)', 'var(--series-7, #0aac23)', 'var(--series-8, #2c97c9)'] as const;

export type ChartShape = 'line' | 'bar' | 'dot';
export type ColumnKind = 'time' | 'number' | 'text';
export interface ChartColumn {
    name: string;
    kind: ColumnKind;
}

/** A run whose result stands in the RESULT tab: the chart asks for the same statement, in the same database and time zone. */
export interface ChartRun {
    statement: STATEMENT_TYPE;
    timeZone: string;
    columns: readonly string[];
    types: readonly string[];
    /** The first page of the result. */
    rows: readonly (readonly unknown[])[];
}

export interface ChartSettings {
    x: number;
    ys: readonly number[];
    /** The column whose values each get their own series. */
    split: number | null;
    shape: ChartShape;
    /** What the X axis took from the other two: it goes back when the X axis moves on, unless they were picked since. */
    heldSplit?: number;
    heldYs?: readonly number[];
}

export const chartColumns = ({ columns, types }: Pick<ChartRun, 'columns' | 'types'>): ChartColumn[] =>
    columns.map((name, i) => ({ name, kind: types[i] === 'datetime' ? 'time' : isNumericType(types[i]) ? 'number' : 'text' }));

const indexesOf = (aColumns: readonly ChartColumn[], aKind: ColumnKind, aExcept?: number): number[] =>
    aColumns.flatMap(({ kind }, i) => (kind === aKind && i !== aExcept ? [i] : []));

export const splitChoices = (aColumns: readonly ChartColumn[], aX: number) => indexesOf(aColumns, 'text', aX);
/** The only number of a result is still there to pick when it is on the X axis too. */
export const yChoices = (aColumns: readonly ChartColumn[], { x, ys }: Pick<ChartSettings, 'x' | 'ys'>) =>
    indexesOf(aColumns, 'number').filter((i) => i !== x || ys.includes(i));

export const firstSettings = (aColumns: readonly ChartColumn[], aRows: ChartRun['rows']): ChartSettings => {
    const sTime = aColumns.findIndex(({ kind }) => kind === 'time');
    const hasTime = sTime >= 0;
    const x = hasTime ? sTime : Math.max(0, aColumns.findIndex(({ kind }) => kind === 'text'));
    const sNumbers = indexesOf(aColumns, 'number', x);
    const sTexts = hasTime ? splitChoices(aColumns, x) : [];
    const split =
        sTexts.find((i) => aColumns[i].name.toUpperCase() === 'NAME') ?? sTexts.find((i) => new Set(aRows.map((aRow) => aRow[i])).size < aRows.length / 2) ?? null;
    return { x, split, ys: sNumbers.length ? sNumbers.slice(0, split === null ? CHART_SERIES : 1) : [x], shape: hasTime ? 'line' : 'bar' };
};

export const pickX = (aSettings: ChartSettings, aColumns: readonly ChartColumn[], x: number): ChartSettings => {
    let { split, ys, heldSplit, heldYs } = aSettings;
    if (heldSplit !== undefined && heldSplit !== x) {
        split = heldSplit;
        heldSplit = undefined;
    }
    if (heldYs && !heldYs.includes(x)) {
        ys = heldYs;
        heldYs = undefined;
    }
    if (split === x) {
        heldSplit = x;
        split = null;
    }
    if (ys.includes(x)) {
        heldYs ??= ys;
        ys = heldYs.filter((i) => i !== x);
        if (!ys.length) ys = indexesOf(aColumns, 'number', x).slice(0, 1);
        if (!ys.length) ys = [x];
    }
    return { ...aSettings, x, split, ys, heldSplit, heldYs };
};

export const pickSplit = (aSettings: ChartSettings, split: number | null): ChartSettings => ({ ...aSettings, split, heldSplit: undefined });

/** On or off; the last one stays on. */
export const toggleY = (aSettings: ChartSettings, aY: number): ChartSettings => {
    const { ys } = aSettings;
    if (!ys.includes(aY)) return { ...aSettings, ys: [...ys, aY].sort((a, b) => a - b), heldYs: undefined };
    return ys.length === 1 ? aSettings : { ...aSettings, ys: ys.filter((i) => i !== aY), heldYs: undefined };
};

const TIME = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(\.\d+)? ([+-]\d\d:\d\d)$/;
/** A time as sqlChartRowsFormatter asks for it: what the clock of its zone shows, held as if it were UTC, so that the axis needs no zone of its own. */
export const wallTime = (aText: unknown): number | null => {
    const sParts = TIME.exec(String(aText));
    if (!sParts) return null;
    const [year, month, day, hour, minute, second] = sParts.slice(1, 7).map(Number);
    return Date.UTC(year, month - 1, day, hour, minute, second) + Number(sParts[7] ?? 0) * 1000;
};

const browserOffset = (aAt: Date): string => {
    const sMinutes = -aAt.getTimezoneOffset();
    const two = (aNumber: number) => String(aNumber).padStart(2, '0');
    return `${sMinutes < 0 ? '-' : '+'}${two(Math.floor(Math.abs(sMinutes) / 60))}:${two(Math.abs(sMinutes) % 60)}`;
};

/** The zone the times are in. `LOCAL` is the server's own, which tells only its offset: it is named when this browser's zone has the same one then. */
export const zoneName = (aZone: string, aColumns: readonly ChartColumn[], aRows: ChartRun['rows']): string => {
    if (aZone.toUpperCase() !== 'LOCAL') return aZone;
    const sTimes = indexesOf(aColumns, 'time');
    for (const sRow of aRows)
        for (const i of sTimes) {
            const sParts = TIME.exec(String(sRow[i]));
            if (!sParts) continue;
            const sText = String(sRow[i]);
            const sAt = new Date(`${sText.slice(0, 10)}T${sText.slice(11, 19)}${sParts[8]}`);
            return browserOffset(sAt) === sParts[8] ? Intl.DateTimeFormat().resolvedOptions().timeZone : `UTC${sParts[8]}`;
        }
    return '';
};

export interface ChartSeries {
    /** Tells two of the same name apart. */
    key: string;
    name: string;
    color: string;
    /** Where it stands on the X axis (a time, or the category's place), and the value there. */
    points: readonly (readonly [number, number | null])[];
}

export interface ChartData {
    series: ChartSeries[];
    /** With the series that are not drawn. */
    total: number;
    /** The X axis's own words, when it is not a time. */
    categories?: string[];
}

const cellText = (aValue: unknown): string => {
    if (aValue === null || aValue === undefined) return 'NULL';
    if (typeof aValue === 'number') return numberText(aValue);
    return typeof aValue === 'object' ? JSON.stringify(aValue) : String(aValue);
};

/** Four places after the point, or four figures of a small one. */
export const numberText = (aValue: number): string => {
    const sSize = Math.abs(aValue);
    if (Number.isInteger(aValue)) return String(aValue);
    if (sSize < 1e-6) return aValue.toExponential(3);
    return String(Number(sSize >= 1 ? aValue.toFixed(4) : aValue.toPrecision(4)));
};

const numberOf = (aValue: unknown): number | null => {
    if (aValue === null || aValue === undefined || aValue === '') return null;
    const sNumber = Number(aValue);
    return Number.isFinite(sNumber) ? sNumber : null;
};

/** The rows as series, named and coloured in the order they come. */
export const chartData = (aRows: ChartRun['rows'], aColumns: readonly ChartColumn[], { x, ys, split }: ChartSettings): ChartData => {
    const isTime = aColumns[x].kind === 'time';
    const sCategories: string[] = [];
    const sPlaces = new Map<string, number>();
    const placeOf = (aValue: unknown): number | null => {
        if (isTime) return wallTime(aValue);
        const sText = cellText(aValue);
        // without a split a row is a place of its own
        if (split === null) return sCategories.push(sText) - 1;
        if (!sPlaces.has(sText)) sPlaces.set(sText, sCategories.push(sText) - 1);
        return sPlaces.get(sText)!;
    };
    const sSeries = new Map<string, ChartSeries & { points: [number, number | null][] }>();
    const sAll = new Set<string>();
    for (const sRow of aRows.slice(0, CHART_ROWS)) {
        const sAt = placeOf(sRow[x]);
        if (sAt === null) continue;
        const sPart = split === null ? null : cellText(sRow[split]);
        for (const y of ys) {
            const key = `${y}:${sPart ?? ''}`;
            sAll.add(key);
            let sOne = sSeries.get(key);
            if (!sOne) {
                if (sSeries.size === CHART_SERIES) continue;
                const name = [sPart, sPart === null || ys.length > 1 ? aColumns[y].name : null].filter((aName) => aName !== null).join(' · ');
                sOne = { key, name, color: SERIES_COLORS[sSeries.size], points: [] };
                sSeries.set(key, sOne);
            }
            sOne.points.push([sAt, numberOf(sRow[y])]);
        }
    }
    const series = [...sSeries.values()];
    if (isTime) series.forEach(({ points }) => points.sort((a, b) => a[0] - b[0]));
    return { series, total: sAll.size, ...(isTime ? {} : { categories: sCategories }) };
};
