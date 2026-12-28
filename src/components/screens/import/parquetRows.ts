import type { FileMetaData, SchemaElement, SchemaTree } from 'hyparquet';
import type { StageColumn } from '@/api/repository/stages';

// A Parquet file of this computer (#1610), read a row group at a time. Its columns have the types and its values the text
// that the server gives for the same file in a stage (readStageRows): wherever a file is chosen, it is the same rows.

/** What the names in the file say of a column that holds one value a row. */
interface Kind {
    type: string;
    text: (aValue: any) => string;
}

const NANOS: Readonly<Record<string, bigint>> = { MILLIS: 1_000_000n, MICROS: 1000n, NANOS: 1n };
const SECOND = 1_000_000_000n;
const DAY = 86_400n;

const fraction = (aNanos: bigint) => aNanos.toString().padStart(9, '0');
/** The date and time of nanoseconds from the epoch, and what is under a second. */
const clockOf = (aNanos: bigint) => {
    const sUnder = ((aNanos % SECOND) + SECOND) % SECOND;
    const sText = new Date(Number((aNanos - sUnder) / SECOND) * 1000).toISOString();
    return { date: sText.slice(0, sText.indexOf('T')), time: sText.slice(-13, -5), under: fraction(sUnder) };
};
const localText = (aNanos: bigint) => {
    const { date, time, under } = clockOf(aNanos);
    return `${date} ${time}.${under}`;
};
const instantText = (aNanos: bigint) => {
    const { date, time, under } = clockOf(aNanos);
    return `${date}T${time}${`.${under}`.replace(/\.?0+$/, '')}Z`;
};
const timeText = (aNanos: bigint) => localText(aNanos % (DAY * SECOND)).slice(-18);

const hexText = (aBytes: Uint8Array) => (aBytes.length ? `0x${Array.from(aBytes, (aByte) => aByte.toString(16).padStart(2, '0')).join('')}` : '');

/** A decimal keeps every digit it has: a number would not. */
const decimalText = (aValue: number | bigint | Uint8Array, aScale: number) => {
    const sWhole =
        aValue instanceof Uint8Array
            ? BigInt.asIntN(
                  aValue.length * 8,
                  aValue.reduce((aSum, aByte) => (aSum << 8n) | BigInt(aByte), 0n),
              )
            : BigInt(aValue);
    const sDigits = (sWhole < 0n ? -sWhole : sWhole).toString().padStart(aScale + 1, '0');
    const sAt = sDigits.length - aScale;
    return `${sWhole < 0n ? '-' : ''}${sDigits.slice(0, sAt)}${aScale ? `.${sDigits.slice(sAt)}` : ''}`;
};

const numberText = (aValue: number) => {
    if (Number.isNaN(aValue)) return 'nan';
    if (!Number.isFinite(aValue)) return aValue > 0 ? 'inf' : '-inf';
    return Object.is(aValue, -0) ? '-0' : String(aValue);
};

/** Within a list or a structure the server writes a whole number as text, as JSON has none that long. */
const jsonText = (aValue: any): string => {
    if (aValue === null || aValue === undefined) return 'null';
    if (typeof aValue === 'bigint') return `"${aValue}"`;
    if (typeof aValue === 'number') return Number.isInteger(aValue) ? `${aValue}.0` : Number.isFinite(aValue) ? String(aValue) : `"${numberText(aValue)}"`;
    if (aValue instanceof Uint8Array) return JSON.stringify(hexText(aValue));
    if (Array.isArray(aValue)) return `[${aValue.map(jsonText).join(',')}]`;
    if (typeof aValue === 'object')
        return `{${Object.entries(aValue)
            .map(([aKey, aItem]) => `${JSON.stringify(aKey)}:${jsonText(aItem)}`)
            .join(',')}}`;
    return JSON.stringify(aValue);
};

const isNamed = ({ converted_type: sOld, logical_type: sNew }: SchemaElement, aName: 'LIST' | 'MAP') => sOld === aName || sNew?.type === aName;
/** A value within a list or a structure as the file has it: 32 bits of a whole number come as a number, as a fraction does. */
const nested = (aTree: SchemaTree, aValue: any, aIsItem = false): any => {
    const { element, children } = aTree;
    if (aValue === null || aValue === undefined) return aValue;
    if (element.repetition_type === 'REPEATED' && !aIsItem) return Array.from(aValue, (aItem) => nested(aTree, aItem, true));
    if (!children.length) return element.type === 'INT32' && typeof aValue === 'number' ? BigInt(aValue) : aValue;
    // the group between a list, or a map, and what it holds is not in the value
    const [sInner] = children;
    if (isNamed(element, 'LIST')) {
        const sItem = sInner.children.length === 1 ? sInner.children[0] : sInner;
        return Array.from(aValue, (aItem) => nested(sItem, aItem, sItem === sInner));
    }
    if (isNamed(element, 'MAP')) {
        const [sKey, sValue] = sInner.children;
        return Object.entries(aValue).map(([key, value]) => ({ [sKey.element.name]: key, [sValue.element.name]: nested(sValue, value) }));
    }
    return Object.fromEntries(children.map((aChild) => [aChild.element.name, nested(aChild, aValue[aChild.element.name])]));
};

const wholeKind = (aBits: number, aSigned: boolean): Kind => ({ type: `${aSigned ? '' : 'u'}int${Math.max(aBits, 16)}`, text: String });

const kindOf = (aTree: SchemaTree): Kind => {
    const { element, children } = aTree;
    const { type, converted_type: sOld, logical_type: sNew, scale = 0 } = element;
    if (children.length || element.repetition_type === 'REPEATED') return { type: 'json', text: (aValue) => jsonText(nested(aTree, aValue)) };
    if (sNew?.type === 'DECIMAL' || sOld === 'DECIMAL')
        return { type: 'decimal', text: (aValue) => decimalText(aValue, (sNew?.type === 'DECIMAL' ? sNew.scale : undefined) ?? scale) };
    if (sNew?.type === 'DATE' || sOld === 'DATE') return { type: 'DATE', text: (aValue) => clockOf(BigInt(aValue) * DAY * SECOND).date };
    if (sNew?.type === 'TIMESTAMP' || sOld?.startsWith('TIMESTAMP_')) {
        const sUnit = NANOS[sNew?.type === 'TIMESTAMP' ? sNew.unit : sOld!.slice(10)];
        // without the newer name, the older one is of a moment
        return sNew?.type === 'TIMESTAMP' && !sNew.isAdjustedToUTC
            ? { type: 'TIMESTAMP WITHOUT TIME ZONE', text: (aValue) => localText(BigInt(aValue) * sUnit) }
            : { type: 'datetime', text: (aValue) => instantText(BigInt(aValue) * sUnit) };
    }
    if (type === 'INT96') return { type: 'TIMESTAMP WITHOUT TIME ZONE', text: localText };
    if (sNew?.type === 'TIME' || sOld?.startsWith('TIME_')) {
        const sUnit = NANOS[sNew?.type === 'TIME' ? sNew.unit : sOld!.slice(5)];
        return { type: 'TIME', text: (aValue) => timeText(BigInt(aValue) * sUnit) };
    }
    if (isText(element)) return { type: 'string', text: String };
    if (type === 'BOOLEAN') return { type: 'BOOLEAN', text: String };
    if (type === 'FLOAT') return { type: 'float', text: numberText };
    if (type === 'DOUBLE' || sNew?.type === 'FLOAT16') return { type: 'double', text: numberText };
    if (type === 'INT32' || type === 'INT64') {
        if (sNew?.type === 'INTEGER') return wholeKind(sNew.bitWidth, sNew.isSigned);
        const [, sSign, sBits] = /^(U?)INT_(\d+)$/.exec(sOld ?? '') ?? [];
        return wholeKind(Number(sBits ?? type.slice(3)), !sSign);
    }
    return { type: 'binary', text: (aValue) => (aValue instanceof Uint8Array ? hexText(aValue) : String(aValue)) };
};

const isText = ({ converted_type: sOld, logical_type: sNew }: SchemaElement) =>
    ['UTF8', 'ENUM', 'JSON'].includes(sOld ?? '') || ['STRING', 'ENUM', 'JSON'].includes(sNew?.type ?? '');

/**
 * The reader makes a Date or a number of these, and what is under a millisecond, or after the 15th digit, is gone. Without
 * their names it hands over the numbers and bytes that are in the file.
 */
const asWritten = (aElement: SchemaElement): SchemaElement => {
    if (isText(aElement)) return { ...aElement, converted_type: 'UTF8', logical_type: undefined };
    const { converted_type: sOld, logical_type: sNew } = aElement;
    if (!/^(DECIMAL|DATE|TIME|TIMESTAMP|INTERVAL|BSON)/.test(sNew?.type ?? sOld ?? '')) return aElement;
    return { ...aElement, converted_type: undefined, logical_type: undefined };
};

export interface ParquetBatch {
    rows: string[][];
    /** Of all the rows there are, how far this goes: 0 to 1. */
    share: number;
}
export interface ParquetFile {
    fields: StageColumn[];
    /** The rows of these columns, `aBatch` at a time. */
    readRows: (aColumns: readonly string[], aBatch: number, aSignal?: AbortSignal) => AsyncGenerator<ParquetBatch>;
}

export const openParquet = async (aFile: Blob): Promise<ParquetFile> => {
    // the readers are asked for with the first such file, not with the page
    const [{ parquetMetadataAsync, parquetRead, parquetSchema }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
    const file = { byteLength: aFile.size, slice: (aFrom: number, aTo?: number) => aFile.slice(aFrom, aTo).arrayBuffer() };
    const sFound = await parquetMetadataAsync(file, { geoparquet: false });
    const sKinds = new Map(parquetSchema(sFound).children.map((aTree) => [aTree.element.name, kindOf(aTree)]));
    const metadata: FileMetaData = { ...sFound, schema: sFound.schema.map(asWritten) };
    const sTotal = Math.max(Number(sFound.num_rows), 1);

    const readRows: ParquetFile['readRows'] = async function* (aColumns, aBatch, aSignal) {
        const sTexts = aColumns.map((aName) => sKinds.get(aName)!.text);
        let sDone = 0;
        for (const { num_rows } of sFound.row_groups) {
            const sRows = Number(num_rows);
            const sValues = new Map<string, { data: ArrayLike<any>; from: number }[]>(aColumns.map((aName) => [aName, []]));
            if (aColumns.length)
                await parquetRead({
                    file,
                    metadata,
                    compressors,
                    geoparquet: false,
                    columns: [...aColumns],
                    rowStart: sDone,
                    rowEnd: sDone + sRows,
                    utf8: false,
                    // INT96, which has no name to take away
                    parsers: { timestampFromNanoseconds: (aNanos) => aNanos },
                    onChunk: ({ columnName, columnData, rowStart }) => void sValues.get(columnName)?.push({ data: columnData, from: rowStart }),
                });
            const sParts = aColumns.map((aName) => ({ parts: sValues.get(aName)!, at: 0 }));
            for (let sFrom = 0; sFrom < sRows; sFrom += aBatch) {
                if (aSignal?.aborted) return;
                const sTo = Math.min(sRows, sFrom + aBatch);
                const rows: string[][] = [];
                for (let i = sFrom; i < sTo; i++) {
                    const sAt = sDone + i;
                    rows.push(
                        sParts.map((aColumn, c) => {
                            while (aColumn.parts[aColumn.at] && sAt >= aColumn.parts[aColumn.at].from + aColumn.parts[aColumn.at].data.length) aColumn.at++;
                            const sPart = aColumn.parts[aColumn.at];
                            const sValue = sPart?.data[sAt - sPart.from];
                            return sValue === null || sValue === undefined ? '' : sTexts[c](sValue);
                        }),
                    );
                }
                yield { rows, share: (sDone + sTo) / sTotal };
            }
            sDone += sRows;
        }
    };
    return { fields: [...sKinds].map(([name, { type }]) => ({ name, type })), readRows };
};
