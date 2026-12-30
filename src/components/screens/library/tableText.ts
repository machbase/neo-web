import type { TableData } from './tqlOutput';

const plain = (aCell: unknown) => (aCell === null || aCell === undefined ? '' : typeof aCell === 'object' ? JSON.stringify(aCell) : String(aCell));
const field = (aCell: unknown, aSeparator: string) => {
    const sText = plain(aCell);
    return sText.includes('"') || sText.includes(aSeparator) || /[\r\n]/.test(sText) ? `"${sText.replace(/"/g, '""')}"` : sText;
};

/** The rows that are here, as the text of a file. */
export const tableText = ({ columns, rows, isNameless }: TableData, aFormat: string): string => {
    if (aFormat === 'csv' || aFormat === 'tsv') {
        const sSeparator = aFormat === 'csv' ? ',' : '\t';
        return [...(isNameless ? [] : [columns]), ...rows].map((aRow) => `${aRow.map((aCell) => field(aCell, sSeparator)).join(sSeparator)}\n`).join('');
    }
    // written out name by name: an object would put names that are numbers first
    const sNames = columns.map((aName) => JSON.stringify(aName));
    const sRows = rows.map((aRow) => `{${sNames.map((aName, i) => `${aName}:${JSON.stringify(aRow[i] ?? null)}`).join(',')}}`);
    return aFormat === 'json' ? `[\n${sRows.join(',\n')}\n]\n` : sRows.map((aRow) => `${aRow}\n`).join('');
};

/** The names more than one column has: a file's columns go by them. */
export const sameNames = (aColumns: readonly string[]): string[] => {
    const sSeen = new Set<string>();
    const sSame = new Set<string>();
    for (const aName of aColumns) {
        const sKey = aName.toUpperCase();
        if (sSeen.has(sKey)) sSame.add(sKey);
        sSeen.add(sKey);
    }
    return [...sSame];
};

const TYPES: Readonly<Record<string, string>> = { csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', jsonl: 'application/x-ndjson' };
export const downloadText = (aName: string, aText: string, aFormat: string) => {
    const sUrl = URL.createObjectURL(new Blob([aText], { type: `${TYPES[aFormat] ?? 'text/plain'};charset=utf-8` }));
    const sLink = document.createElement('a');
    sLink.href = sUrl;
    sLink.download = aName;
    document.body.appendChild(sLink);
    sLink.click();
    sLink.remove();
    // the browser reads it after the press is over
    setTimeout(() => URL.revokeObjectURL(sUrl), 60_000);
};
