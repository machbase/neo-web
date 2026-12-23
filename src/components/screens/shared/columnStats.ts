import { isNumericType } from '@/utils/isNumericType';
import { cellTime, isTimeType } from './cellTime';
import { cellText, isEmptyCell, type RowCondition } from './rowFilter';

/** One bar of a column's distribution, and the condition that leaves only its rows. */
export interface StatsBar {
    label: string;
    /** Of a bar from one value to another: both, for a label in the reader's words. */
    range?: [string, string];
    count: number;
    condition: RowCondition;
}

export interface ColumnStats {
    empty: number;
    distinct: number;
    min?: string | number;
    max?: string | number;
    average?: number;
    bars: StatsBar[];
    /** Distinct values with no bar of their own. */
    more: number;
    /** Text that never repeats: bars of one row each say nothing. */
    allDiffer: boolean;
}

const BARS = 12;

const digits = (aSpan: number) => (aSpan >= 100 ? 0 : aSpan >= 5 ? 1 : aSpan >= 0.5 ? 2 : aSpan >= 0.05 ? 3 : 6);
const numberText = (aSpan: number) => (aValue: number) => {
    const sDigits = Number.isInteger(aValue) ? 0 : digits(aSpan);
    return aValue.toLocaleString('en-US', { minimumFractionDigits: sDigits, maximumFractionDigits: sDigits });
};
const timeText = (aSpan: number) => (aValue: number) => {
    const sText = new Date(aValue).toISOString();
    return aSpan < 60_000 ? sText.slice(11, 23) : aSpan < 86_400_000 ? sText.slice(11, 19) : sText.slice(0, 16).replace('T', ' ');
};

const range = (aColumn: number, aCells: readonly unknown[], aRead: (aCell: unknown) => number | undefined, aIsTime: boolean) => {
    const sValues: number[] = [];
    let sMin = Infinity;
    let sMax = -Infinity;
    let sFirst: unknown;
    let sLast: unknown;
    for (const aCell of aCells) {
        const sValue = aRead(aCell);
        if (sValue === undefined || !Number.isFinite(sValue)) return null;
        sValues.push(sValue);
        if (sValue < sMin) [sMin, sFirst] = [sValue, aCell];
        if (sValue > sMax) [sMax, sLast] = [sValue, aCell];
    }
    const sSpan = sMax - sMin;
    const sCount = sSpan > 0 ? BARS : 1;
    const sStep = sSpan / sCount;
    const sCounts = new Array<number>(sCount).fill(0);
    for (const sValue of sValues) sCounts[sStep ? Math.min(sCount - 1, Math.floor((sValue - sMin) / sStep)) : 0] += 1;
    const toText = (aIsTime ? timeText : numberText)(sSpan);
    const sBars: StatsBar[] = sCounts.map((aCount, i) => {
        const from = sMin + sStep * i;
        const last = i === sCount - 1;
        const to = last ? sMax : sMin + sStep * (i + 1);
        const label = from === to ? toText(from) : `${toText(from)} to ${toText(to)}`;
        const range: StatsBar['range'] = from === to ? undefined : [toText(from), toText(to)];
        return { label, range, count: aCount, condition: { column: aColumn, op: 'range', from, to, last, label, range, read: aRead } };
    });
    return {
        min: aIsTime ? cellText(sFirst) : sMin,
        max: aIsTime ? cellText(sLast) : sMax,
        average: aIsTime ? undefined : sValues.reduce((aSum, aValue) => aSum + aValue, 0) / sValues.length,
        bars: sBars,
        more: 0,
    };
};

const values = (aColumn: number, aCells: readonly unknown[]) => {
    const sCounts = new Map<string, number>();
    for (const aCell of aCells) sCounts.set(cellText(aCell), (sCounts.get(cellText(aCell)) ?? 0) + 1);
    const sOrdered = [...sCounts].sort((a, b) => b[1] - a[1]);
    return {
        bars: sOrdered.slice(0, BARS).map(([label, count]): StatsBar => ({ label, count, condition: { column: aColumn, op: 'is', value: label } })),
        more: Math.max(0, sOrdered.length - BARS),
    };
};

const asNumber = (aCell: unknown) => (typeof aCell === 'object' ? undefined : Number(aCell));

/** What each column of the received rows holds. */
export const columnStats = (aTypes: readonly unknown[], aRows: readonly (readonly unknown[])[]): ColumnStats[] =>
    aTypes.map((aType, aColumn) => {
        const sCells = aRows.map((aRow) => aRow[aColumn]).filter((aCell) => !isEmptyCell(aCell));
        const sBase = { empty: aRows.length - sCells.length, distinct: new Set(sCells.map(cellText)).size };
        if (!sCells.length) return { ...sBase, bars: [], more: 0, allDiffer: false };
        const sRange = isTimeType(aType) ? range(aColumn, sCells, cellTime, true) : isNumericType(aType) ? range(aColumn, sCells, asNumber, false) : null;
        const allDiffer = !sRange && sBase.distinct > 1 && sBase.distinct === sCells.length;
        return { ...sBase, ...(sRange ?? values(aColumn, sCells)), allDiffer };
    });
