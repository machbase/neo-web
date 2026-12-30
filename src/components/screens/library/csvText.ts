// A CSV as the text it is (#1610): where each field stands in it, so that changing one leaves every other letter alone:
// the quotes, the spaces and the line ends someone else's tool wrote.

export interface CsvField {
    /** From the first letter, quotes included, up to and without the separator. */
    start: number;
    end: number;
}
export interface CsvLine {
    fields: CsvField[];
}
export interface CsvScan {
    /** Without the empty lines: they hold no row. */
    lines: CsvLine[];
    /** The most fields a line has. */
    columns: number;
    /** A quote that is opened and never closed: where the rows end cannot be told. */
    isBroken: boolean;
}

export const scanCsv = (aText: string): CsvScan => {
    const lines: CsvLine[] = [];
    let columns = 0;
    let isBroken = false;
    // the mark some tools put before a UTF-8 text is not a part of the first name
    let i = aText.charCodeAt(0) === 0xfeff ? 1 : 0;
    while (i < aText.length) {
        const sFrom = i;
        const fields: CsvField[] = [];
        for (;;) {
            const start = i;
            if (aText[i] === '"') {
                for (i++; ; i++) {
                    i = aText.indexOf('"', i);
                    if (i < 0) {
                        isBroken = true;
                        i = aText.length;
                        break;
                    }
                    if (aText[i + 1] !== '"') {
                        i++;
                        break;
                    }
                    i++;
                }
            }
            while (i < aText.length && aText[i] !== ',' && aText[i] !== '\n' && aText[i] !== '\r') i++;
            fields.push({ start, end: i });
            if (aText[i] !== ',') break;
            i++;
        }
        if (i > sFrom) {
            lines.push({ fields });
            columns = Math.max(columns, fields.length);
        }
        if (aText[i] === '\r') i++;
        if (aText[i] === '\n') i++;
    }
    return { lines, columns, isBroken };
};

const isQuoted = (aRaw: string) => aRaw.length > 1 && aRaw.startsWith('"') && aRaw.endsWith('"');
/** What a field says; '' for one its line does not have. */
export const csvValue = (aText: string, aField: CsvField | undefined): string => {
    if (!aField) return '';
    const sRaw = aText.slice(aField.start, aField.end);
    return isQuoted(sRaw) ? sRaw.slice(1, -1).replace(/""/g, '"') : sRaw;
};

const written = (aValue: string, aIsQuoted: boolean) => (aIsQuoted || /[",\r\n]/.test(aValue) ? `"${aValue.replace(/"/g, '""')}"` : aValue);

/** The text with that field changed: quoted when it was, or when it has to be. A line that is short of it gets the fields before it too. */
export const setCsvField = (aText: string, aLine: CsvLine, aColumn: number, aValue: string): string => {
    const sField = aLine.fields[aColumn];
    if (sField) {
        const sRaw = aText.slice(sField.start, sField.end);
        // a line of one empty field is an empty line, and those are left out
        const sNext = !aValue && aLine.fields.length === 1 ? '""' : written(aValue, isQuoted(sRaw));
        return aText.slice(0, sField.start) + sNext + aText.slice(sField.end);
    }
    const sEnd = aLine.fields[aLine.fields.length - 1].end;
    return aText.slice(0, sEnd) + ','.repeat(aColumn - aLine.fields.length + 1) + written(aValue, false) + aText.slice(sEnd);
};

/** The text with an empty row under the others. */
export const addCsvRow = (aText: string, aColumns: number): string => {
    const sBreak = /\r\n|\r|\n/.exec(aText)?.[0] ?? '\n';
    const sIsEnded = !aText || /[\r\n]$/.test(aText);
    return `${aText}${sIsEnded ? '' : sBreak}${aColumns > 1 ? ','.repeat(aColumns - 1) : '""'}${sIsEnded ? sBreak : ''}`;
};
