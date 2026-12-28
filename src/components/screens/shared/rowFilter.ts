import type { TFunction } from 'i18next';

// Filters over the rows already received (#1610). Nothing here asks the server again.

export type FilterOp = 'has' | 'eq' | 'ne' | 'ge' | 'le' | 'nul';

export type RowCondition =
    | { column: number; op: FilterOp; value: string }
    /** Exactly this text: a bar of the distribution. */
    | { column: number; op: 'is'; value: string }
    /** A bar of the distribution: from `from` up to `to` (included when it is the last bar). `read` turns a cell into the bar's scale. */
    | {
          column: number;
          op: 'range';
          from: number;
          to: number;
          last: boolean;
          label: string;
          range?: [string, string];
          read: (aCell: unknown) => number | undefined;
      };

/** Each with the key of its label. */
export const FILTER_OPS: readonly { value: FilterOp; label: string }[] = [
    { value: 'has', label: 'workspace.shared.filter.has.label' },
    { value: 'eq', label: 'workspace.shared.filter.eq.label' },
    { value: 'ne', label: 'workspace.shared.filter.ne.label' },
    { value: 'ge', label: 'workspace.shared.filter.ge.label' },
    { value: 'le', label: 'workspace.shared.filter.le.label' },
    { value: 'nul', label: 'workspace.shared.filter.nul.label' },
];

export const isEmptyCell = (aCell: unknown) => aCell === null || aCell === undefined || aCell === '';
export const cellText = (aCell: unknown): string => (isEmptyCell(aCell) ? '' : typeof aCell === 'object' ? JSON.stringify(aCell) : String(aCell));

/** An empty text is no number, though Number('') is 0. */
const numberOf = (aText: string) => (aText.trim() ? Number(aText) : NaN);
/** An IPv4 address as one number: as text, 10.0.3.10 comes before 10.0.3.9. */
const addressOf = (aText: string) =>
    /^\d{1,3}(\.\d{1,3}){3}$/.test(aText) ? aText.split('.').reduce((aSum, aPart) => aSum * 256 + Number(aPart), 0) : NaN;

const compare = (aCell: string, aValue: string): number => {
    for (const read of [numberOf, addressOf]) {
        const sOrder = read(aCell) - read(aValue);
        if (!Number.isNaN(sOrder)) return sOrder;
    }
    return aCell === aValue ? 0 : aCell < aValue ? -1 : 1;
};

const matches = (aRow: readonly unknown[], aCondition: RowCondition): boolean => {
    const sCell = aRow[aCondition.column];
    if (aCondition.op === 'nul') return isEmptyCell(sCell);
    if (aCondition.op === 'range') {
        const sValue = isEmptyCell(sCell) ? undefined : aCondition.read(sCell);
        return sValue !== undefined && sValue >= aCondition.from && (aCondition.last ? sValue <= aCondition.to : sValue < aCondition.to);
    }
    if (aCondition.op === 'is') return cellText(sCell) === aCondition.value;
    const sText = cellText(sCell).toLowerCase();
    const sValue = aCondition.value.trim().toLowerCase();
    if (aCondition.op === 'has') return sText.includes(sValue);
    if (aCondition.op === 'ne') return compare(sText, sValue) !== 0;
    if (isEmptyCell(sCell)) return false;
    const sOrder = compare(sText, sValue);
    return aCondition.op === 'eq' ? sOrder === 0 : aCondition.op === 'ge' ? sOrder >= 0 : sOrder <= 0;
};

export const filterRows = <T extends readonly unknown[]>(aRows: readonly T[], aConditions: readonly RowCondition[]): readonly T[] =>
    aConditions.length ? aRows.filter((aRow) => aConditions.every((aCondition) => matches(aRow, aCondition))) : aRows;

export const conditionLabel = (aColumns: readonly string[], aCondition: RowCondition, t: TFunction): string => {
    const column = aColumns[aCondition.column] ?? '';
    if (aCondition.op === 'range') {
        const { label, range } = aCondition;
        return `${column} ${range ? t('workspace.shared.stats.range.label', { from: range[0], to: range[1] }) : label}`;
    }
    return t(`workspace.shared.filter.${aCondition.op === 'is' ? 'eq' : aCondition.op}-condition.label`, { column, value: aCondition.value });
};
