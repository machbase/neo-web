import { isNeoInternalTable } from '@/utils/internalTable';
import { VECTOR_COLUMN_TYPE, VECTOR_ELEMENT_BYTES } from '@/utils/constants';
import { getColumnType } from '@/utils/dashboardUtil';
import { formatDistanceReadout } from '@/utils/distanceRange';
import { DATETIME_COLUMN_TYPE } from '@/utils/timeFieldColumns';
import { isArrayTypeColumn } from '@/utils/arrayValue';
import moment from 'moment';
import { sqlIdentifierPath, sqlString } from '@/utils/queryText';

// Doubles as the tree's bucket order and as the sort key for getTableType results, so the
// entries must match DBExplorer's TableTypeConverter output exactly. 'transaction' sits
// next to 'log' because that is what it replaced for unqualified CREATE TABLE on v8.7.
export const TableTypeOrderList: string[] = ['tag', 'log', 'transaction', 'fixed', 'volatile', 'lookup', 'keyValue', 'view', 'exception'];

export type STR_NUM_ARR_TYPE = (string | number)[];
export type FetchCommonType = {
    columns: string[];
    rows: (string | number)[][];
    types: string[];
};
export enum E_TABLE_TYPE {
    LOG = 'LOG',
    FIXED = 'FIXED', // MEAT | VIRTUAL
    VOLATILE = 'VOLATILE',
    LOOKUP = 'LOOKUP',
    KV = 'KV',
    TAG = 'TAG',
    VIEW = 'VIEW',
    // v8.7. An unqualified `CREATE TABLE` produces this type, where pre-v8.7 servers produced
    // LOG — so it is not a rare corner, it is what most newly created tables now are.
    TRANSACTION = 'TRANSACTION',
}
export enum E_TABLE_INFO {
    DB_NM = 0,
    USER_NM = 1,
    TB_ID = 2,
    TB_NM = 3,
    TB_TYPE = 4,
    TB_FLAG = 5,
    DB_ID = 6,
    PRIV = 7,
}

/**
 * The name to copy, and the name a query can use.
 *
 * Always three parts. The shorter forms this used to produce — `table` for your own tables,
 * `owner.table` for someone else's — are only unambiguous while a server holds one database.
 * v8.7 allows several, and a bare or two-part name silently resolves to the *current* one: ask
 * for `ATABLE` while looking at FACTORY_A's copy and you read MACHBASEDB's instead. That is a
 * wrong answer rather than an error, so the qualified form is the only safe one to hand out.
 *
 * `database.owner.object` also works against the current database and against pre-v8.7 servers,
 * so no version branch is needed. Note that the owner may not be dropped: `database.object`
 * makes the engine read the first part as a user (ERR-2080).
 *
 * Callers still pass `databaseId` / `currentUserName`; they no longer select a name form, and
 * are kept so the signature does not churn across the three call sites.
 */
export const buildQualifiedTableName = ({
    dbName,
    userName,
    tableName,
}: {
    dbName: string;
    userName: string;
    tableName: string;
    databaseId?: string | number;
    currentUserName?: string;
}): string => {
    const sParts = [dbName, userName, tableName].map((aPart) => String(aPart ?? '').trim());
    // A missing database or owner would produce `.SYS.TAG` or `DB..TAG`, neither of which
    // resolves — fall back to whatever parts we actually have rather than emitting a broken name.
    return sParts.every(Boolean) ? sParts.join('.') : sParts.filter(Boolean).join('.');
};
export const E_TABLE_TYPE_COLOR = {
    LOG: 'rgb(252, 121, 118)',
    FIXED: '#ffdc72',
    LOOKUP: '#ffdc72',
    VOLATILE: 'rgb(255, 202, 40)',
    KV: 'rgb(92, 226, 220)',
    TAG: 'rgb(92, 163, 220)',
    VIEW: '#9C8FFF',
    TRANSACTION: 'rgb(157, 196, 133)',
} as const;
export enum E_COLUMN_FLAG {
    TAGNAME = 0x08000000, // 134217728
    BASETIME = 0x01000000, // 16777216
    SUMMARIZED = 0x02000000, // 33554432
    METACOLUMN = 0x04000000, // 67108864
    LSL = 0x00004000, // LSL mask 67,125,248
    USL = 0x00008000, // USL mask 67,141,632
    PK = 0x00400000,
}
export const COLUMN_HIDDEN_REGEX = /^_.*/;
export const DATA_NUMBER_TYPE = ['short', 'ushort', 'integer', 'uinteger', 'long', 'ulong', 'float', 'double'];

export const CheckTableFlag = (aTableFlag: number): string => {
    switch (aTableFlag) {
        case 0:
            return E_TABLE_TYPE.LOG;
        case 1:
            return E_TABLE_TYPE.FIXED;
        case 3:
            return E_TABLE_TYPE.VOLATILE;
        case 2:
        case 4:
            return E_TABLE_TYPE.LOOKUP;
        case 5:
            return E_TABLE_TYPE.KV;
        case 6:
            return E_TABLE_TYPE.TAG;
        case 7:
            return E_TABLE_TYPE.VIEW;
        case 8:
            return E_TABLE_TYPE.TRANSACTION;
        default:
            return 'UNKWON';
    }
};

/**
 * DROP names the object in full, database included.
 *
 * A two-part `owner.table` resolves against the *current* database, so dropping a table the
 * tree showed under another database would delete the same-named table here instead — silently,
 * because both names are valid. Measured: with `ZZDROPTEST` present in MACHBASEDB and
 * FACTORY_A, `DROP TABLE SYS.ZZDROPTEST` issued for the FACTORY_A row removed the MACHBASEDB
 * one. `dbName` is therefore required rather than optional.
 */
export const buildDropObjectQuery = ({
    tableType,
    dbName,
    userName,
    tableName,
    cascade,
}: {
    tableType: number;
    dbName: string;
    userName: string;
    tableName: string;
    cascade: boolean;
}): string => {
    const qualified = buildQualifiedTableName({ dbName, userName, tableName });
    // `buildQualifiedTableName` shortens rather than emitting an empty segment, so a row that
    // carried no database name yields `SYS.ATABLE` — the two-part form described above, which
    // deletes the current database's copy of a table the tree showed under another one. There
    // is no statement that means what the user clicked, so build none and let the caller say so.
    if (qualified.split('.').length < 3) return '';
    if (CheckTableFlag(tableType) === E_TABLE_TYPE.VIEW) return `DROP VIEW ${sqlIdentifierPath(qualified)}`;
    return `DROP TABLE ${sqlIdentifierPath(qualified)}${cascade ? ' CASCADE' : ''}`;
};

/**
 * The retention policy of one table, read from the database the table actually lives in.
 *
 * `V$RETENTION_JOB` used to be scoped to the session's own database and to carry no column
 * saying which one, so the only way to read another database's policy was to move the session
 * with TQL's `use()`. The engine changed that: the view gained `DATABASE_ID`/`DATABASE_NAME`
 * and now reports *every* database's jobs regardless of the session. Measured on engine
 * dev-4158 with `SYS.DEMO_TAG` present in both MACHBASEDB and FACTORY_A, the directive form
 * answered `ZZRET_DEMO` *and* `ZZRET_FACTORY` under `use('FACTORY_A')`, under
 * `use('MACHBASEDB')` and with no directive at all — identical rows in all three. `use()` no
 * longer narrows this view, so the panel was showing a table one policy that was its own and
 * one that belonged to a same-named table in another database.
 *
 * The join can only be narrowed on the job side: `M$RETENTION` is `USER_ID, POLICY_NAME,
 * DURATION, INTERVAL` and has never distinguished databases. `DATABASE_ID` is therefore the
 * filter, which is also how the rest of this panel scopes its catalogue queries.
 *
 * Naming the target in the statement also makes this independent of the session. How the view
 * is scoped is the server's to decide and may change again; what the panel needs is the policy
 * of the table it is displaying, and an id says which table that is either way.
 *
 * A server without logical databases has no such column and still scopes the view to the
 * session, so `databaseId` is omitted there and the statement stays as it was.
 */
export const buildRetentionQuery = ({
    tableName,
    userName,
    databaseId,
}: {
    tableName: string;
    userName: string;
    databaseId?: string | number;
}): string => {
    // Only a plain unsigned id is interpolated. The value comes from the catalogue, but this
    // position takes no placeholder, and the legacy sentinel `-1` must not be written into a
    // column that never holds it. Anything else leaves the statement in its pre-v8.7 shape.
    const sDatabaseId = String(databaseId ?? '').trim();
    const sDatabaseCondition = /^[0-9]+$/.test(sDatabaseId) ? ` and DATABASE_ID=${sDatabaseId}` : '';
    return `select j.POLICY_NAME as 'POLICY', r.'DURATION' as "DURATION", r.'INTERVAL' as "INTERVAL", j.STATE, j.LAST_DELETED_TIME from M$retention r, V$retention_job j where r.policy_name=j.policy_name and table_name=upper(${sqlString(tableName)}) and user_name=upper(${sqlString(userName)})${sDatabaseCondition}`;
};

const TABLE_TYPE_KEY: Record<string, keyof typeof E_TABLE_TYPE_COLOR> = {
    tag: 'TAG',
    keyValue: 'KV',
    log: 'LOG',
    volatile: 'VOLATILE',
    fixed: 'FIXED',
    lookup: 'LOOKUP',
    view: 'VIEW',
    transaction: 'TRANSACTION',
};

/**
 * A table type's icon in the tree: the type's colour, and under a light scheme the deeper shade of
 * the same hue global.scss gives it (`--table-type-*`) — the colour still says the type, read 3:1 on
 * a light panel and its selected row.
 */
export const getTableTypeIconColor = (aTableType: string) => {
    const sKey = TABLE_TYPE_KEY[aTableType];
    return sKey ? `var(--table-type-${sKey.toLowerCase()}, ${E_TABLE_TYPE_COLOR[sKey]})` : getTableTypeColor(aTableType);
};

export const getTableTypeColor = (aTableType: string) => {
    switch (aTableType) {
        case 'tag':
            return E_TABLE_TYPE_COLOR.TAG;
        case 'keyValue':
            return E_TABLE_TYPE_COLOR.KV;
        case 'log':
            return E_TABLE_TYPE_COLOR.LOG;
        case 'volatile':
            return E_TABLE_TYPE_COLOR.VOLATILE;
        case 'fixed':
            return E_TABLE_TYPE_COLOR.FIXED;
        case 'lookup':
            return E_TABLE_TYPE_COLOR.LOOKUP;
        case 'view':
            return E_TABLE_TYPE_COLOR.VIEW;
        case 'transaction':
            return E_TABLE_TYPE_COLOR.TRANSACTION;
        default:
            return 'var(--neo-text-icon, #818181)';
    }
};

const ROW_COUNT_UNITS = [
    { value: 1e9, suffix: 'G' },
    { value: 1e6, suffix: 'M' },
    { value: 1e3, suffix: 'K' },
];

/** A table's row count in three figures: 999, 5.12K, 18.2M, 3.84G. The exact count is in the row's tooltip. */
export const formatRowCount = (aCount: number | string): string => {
    const sCount = Number(aCount);
    if (!Number.isFinite(sCount) || sCount < 1000) return String(aCount);
    const sAt = ROW_COUNT_UNITS.findIndex((aUnit) => sCount >= aUnit.value);
    const sScaled = sCount / ROW_COUNT_UNITS[sAt].value;
    const sRounded = Number(sScaled.toFixed(sScaled < 10 ? 2 : sScaled < 100 ? 1 : 0));
    // 999,500 rounds to 1000K: that is 1M
    if (sRounded >= 1000 && sAt > 0) return `1${ROW_COUNT_UNITS[sAt - 1].suffix}`;
    return `${sRounded}${ROW_COUNT_UNITS[sAt].suffix}`;
};

/** Whether two table-list rows are one table. By name: a table's id changes when it is dropped and created again. */
export const isSameTable = (aLeft?: readonly unknown[], aRight?: readonly unknown[]): boolean =>
    !!aLeft && !!aRight && [E_TABLE_INFO.DB_NM, E_TABLE_INFO.USER_NM, E_TABLE_INFO.TB_NM].every((aIdx) => String(aLeft[aIdx] ?? '') === String(aRight[aIdx] ?? ''));

// Composite indexes have one catalog row per column. Encode both names before joining them.
export const getIndexRowKey = (indexName: string | number, columnName: string | number) =>
    `${encodeURIComponent(indexName)}:${encodeURIComponent(columnName)}`;

export const CheckIndexFlag = (aIndexFlag: number, aTableType?: number) => {
    switch (Number(aIndexFlag)) {
        case 1:
            return 'BITMAP';
        case 2:
            return 'KEYWORD';
        case 3:
            return 'REDBLACK';
        case 6:
            return 'LSM';
        case 8:
            return CheckTableFlag(Number(aTableType)) === E_TABLE_TYPE.TRANSACTION ? 'BTREE' : 'REDBLACK';
        case 9:
            return 'KEYWORD_LSM';
        case 11:
            return 'TAG';
        case 13:
            return 'HNSW';
        case 14:
            return 'BM25';
        case 15:
            return 'IVF';
        default:
            return '';
    }
};
const columnFlagCode = (aColFlag: number, aColType?: number) => {
    if ((aColFlag & E_COLUMN_FLAG.PK) > 0) return 'pk';
    if ((aColFlag & E_COLUMN_FLAG.TAGNAME) > 0) return 'tag-name';
    if ((aColFlag & E_COLUMN_FLAG.BASETIME) > 0) {
        // base time and base distance share the same BASETIME flag; the column TYPE disambiguates them.
        // datetime -> base time, otherwise (e.g. double odometer) -> base distance.
        return aColType !== undefined && aColType !== DATETIME_COLUMN_TYPE ? 'base-distance' : 'base-time';
    }
    if ((aColFlag & E_COLUMN_FLAG.SUMMARIZED) > 0) return 'summarized';
    if ((aColFlag & E_COLUMN_FLAG.METACOLUMN) > 0) {
        if ((aColFlag & E_COLUMN_FLAG.LSL) > 0) return 'meta-lsl';
        if ((aColFlag & E_COLUMN_FLAG.USL) > 0) return 'meta-usl';
        return 'meta';
    }
    return 'none';
};

// These values are part of the computation table's contract with DataViewer and the base-column resolver.
const flagValues = {
    pk: 'PK',
    'tag-name': 'tag name',
    'base-time': 'base time',
    'base-distance': 'base distance',
    summarized: 'summarized',
    meta: 'meta',
    'meta-lsl': 'meta (lsl)',
    'meta-usl': 'meta (usl)',
    none: '',
} as const;

export const GettColumnFlag = (flag: number, type?: number) => flagValues[columnFlagCode(flag, type)];

/** The display DESC `GettColumnFlag` writes for the one column a tag table orders its rows by. */
export const BASE_DISTANCE_DESC = flagValues['base-distance'];

/**
 * The table header's base column: its name, and whether it measures distance rather than time.
 *
 * Read off the DESC the Column table already shows, because `GettColumnFlag` has decided that
 * question once and a second derivation here could disagree with what the user is looking at. The
 * positional fallback is what a table whose DESC could not be resolved falls back to — index 1 is
 * the base column of every tag table by construction.
 */
export const resolveTableBaseColumn = (aColumnInfo?: FetchCommonType) => {
    const sRows = aColumnInfo?.rows ?? [];
    const sDescIndex = aColumnInfo?.columns?.indexOf('DESC') ?? -1;
    const sDescOf = (aRow?: STR_NUM_ARR_TYPE) => (sDescIndex < 0 ? '' : String(aRow?.[sDescIndex] ?? '').trim().toLowerCase());
    const sBaseRow = sRows.find((aRow) => sDescOf(aRow).startsWith('base')) ?? sRows[1];
    return {
        name: String(sBaseRow?.[0] ?? ''),
        isDistance: sDescOf(sBaseRow) === BASE_DISTANCE_DESC,
    };
};

/**
 * One edge of the table header's data range.
 *
 * A base time is nanoseconds since the epoch; a base distance is a number in the column's own unit,
 * and dividing it by a million and calling it a date is how DISTANCE_SENSOR's 0 .. 999990 came to
 * read `N/A ~ 1970-01-01 09:00:00`. Note which value each axis refuses: 0 is not a timestamp any
 * table holds, but it is the first metre of every odometer.
 */
export const formatTableBaseExtent = (aValue: unknown, aIsDistance: boolean, aUnavailable = 'N/A') => {
    if (aValue === null || aValue === undefined || aValue === '') return aUnavailable;
    const sNumeric = Number(aValue);
    if (!Number.isFinite(sNumeric)) return aUnavailable;
    if (aIsDistance) return formatDistanceReadout(sNumeric);
    return sNumeric > 0 ? moment(sNumeric / 1000000).format('YYYY-MM-DD HH:mm:ss') : aUnavailable;
};

export const buildDataViewerColumnConfigFromColumnRows = (columnRows?: STR_NUM_ARR_TYPE[]) => {
    const rows = Array.isArray(columnRows) ? columnRows : [];

    const columnNameAt = (index: number, fallback: string) => {
        const name = rows[index]?.[0];
        return String(name ?? fallback).trim() || fallback;
    };

    const findByFlag = (flag: E_COLUMN_FLAG, label: string) => {
        const normalizedLabel = label.toLowerCase();
        return rows.find((row) => {
            const desc = row[4];
            if (typeof desc === 'number') return (desc & flag) > 0;
            const normalizedDesc = String(desc ?? '').trim().toLowerCase();
            // base time and base distance share the BASETIME flag; both display descs start with 'base'.
            if (flag === E_COLUMN_FLAG.BASETIME) return normalizedDesc.startsWith('base');
            return normalizedDesc === normalizedLabel;
        })?.[0];
    };

    const tagColumn = String(findByFlag(E_COLUMN_FLAG.TAGNAME, 'tag name') ?? columnNameAt(0, 'NAME')).trim() || 'NAME';
    const timeColumn = String(findByFlag(E_COLUMN_FLAG.BASETIME, 'basetime') ?? columnNameAt(1, 'TIME')).trim() || 'TIME';
    const valueColumn = String(findByFlag(E_COLUMN_FLAG.SUMMARIZED, 'summarized') ?? columnNameAt(2, 'VALUE')).trim() || 'VALUE';

    return {
        tagColumn,
        timeColumn,
        valueColumn,
        metaTagColumn: tagColumn,
    };
};

const getColumnIndex = (columns: string[], target: string) => columns.indexOf(target);

const getColumnIndexByAliases = (columns: string[], targets: string[]) => {
    const normalizedTargets = targets.map((target) => target.toUpperCase());

    return columns.findIndex((column) => normalizedTargets.includes(column.toUpperCase()));
};

type CatalogCell = string | number | null | undefined;
type CatalogColumnInfo = Omit<FetchCommonType, 'rows'> & { rows: CatalogCell[][] };

const getCellValue = (row: CatalogCell[], index: number) => row[index] ?? '';

const toNumericValue = (value: CatalogCell) => {
    if (value == null || (typeof value === 'string' && value.trim() === '')) return '';
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
};

const toNumber = (value: CatalogCell) => {
    const numeric = toNumericValue(value);
    return typeof numeric === 'number' && !Number.isNaN(numeric) ? numeric : undefined;
};

/** A VECTOR's dimension or an ARRAY's element count: the LENGTH of such a column. */
const isElementCount = (length: unknown): length is number =>
    typeof length === 'number' && Number.isInteger(length) && length > 0;

// Bytes in one element. A DECIMAL's depends on its precision, which the catalog query does not read.
const ELEMENT_BYTES: Record<number, number> = {
    [VECTOR_COLUMN_TYPE]: VECTOR_ELEMENT_BYTES,
    137: 2, // SHORT[]
    141: 2, // USHORT[]
    145: 4, // INTEGER[]
    149: 4, // UINTEGER[]
    153: 8, // LONG[]
    157: 8, // ULONG[]
    161: 4, // FLOAT[]
    165: 8, // DOUBLE[]
};

export const formatDisplayColumnType = (typeValue: string | number, lengthValue: string | number) => {
    const code = toNumber(typeValue);
    if (code === undefined) return String(typeValue ?? '').toLowerCase();

    const type = getColumnType(code);
    const length = Number(lengthValue);
    if (!isElementCount(length)) return type;
    if (code === VECTOR_COLUMN_TYPE) return `${type}[${length}]`;
    return isArrayTypeColumn(code) ? type.replace('[]', `[${length}]`) : type;
};

export type ColumnDescription = { kind: 'flag'; code: keyof typeof flagValues } | { kind: 'server'; text: string };
type DecodedColumn = { name: string | number; type: string | number; length: string | number; description: ColumnDescription };

const descriptionValue = (description: ColumnDescription) => description.kind === 'flag' ? flagValues[description.code] : description.text;

/** Decode once per catalog row. Duplicate names must keep their own type and description. */
export const decodeColumns = (raw: CatalogColumnInfo): DecodedColumn[] => {
    const [nameIndex, typeIndex, lengthIndex, descIndex] = ['NAME', 'TYPE', 'LENGTH', 'DESC'].map(key => getColumnIndex(raw.columns, key));
    return raw.rows.map(row => {
        const type = getCellValue(row, typeIndex);
        const desc = getCellValue(row, descIndex);
        return {
            name: getCellValue(row, nameIndex),
            type,
            length: toNumericValue(getCellValue(row, lengthIndex)),
            description: typeof desc === 'number' && !Number.isNaN(desc)
                ? { kind: 'flag', code: columnFlagCode(desc, toNumber(type)) }
                : { kind: 'server', text: String(desc) },
        };
    });
};

export const normalizeLogicalLengthInfo = (columnInfo?: FetchCommonType): FetchCommonType | undefined => {
    if (!columnInfo?.columns || !columnInfo?.rows) return undefined;

    const nameIdx = getColumnIndexByAliases(columnInfo.columns, ['NAME', 'COLUMN']);
    const lengthIdx = getColumnIndexByAliases(columnInfo.columns, ['LENGTH']);

    if (nameIdx < 0 || lengthIdx < 0 || columnInfo.rows.length === 0) return undefined;

    const rows = columnInfo.rows
        .filter((row) => {
            const name = getCellValue(row, nameIdx);
            const length = toNumber(getCellValue(row, lengthIdx));

            return name !== '' && length !== undefined;
        })
        .map((row) => {
            const nextRow = [...row];
            nextRow[lengthIdx] = toNumber(getCellValue(row, lengthIdx)) as number;
            return nextRow;
        });

    if (rows.length === 0) return undefined;

    const types = columnInfo.columns.map((_, index) => {
        if (columnInfo.types?.[index]) return index === lengthIdx ? 'number' : columnInfo.types[index];
        return index === lengthIdx ? 'number' : 'string';
    });
    const columns = [...columnInfo.columns];

    columns[nameIdx] = 'NAME';

    return {
        ...columnInfo,
        columns,
        rows,
        types,
    };
};

const getLogicalLengthMatchCount = (targetColumnNames: string[], descColumnInfo?: FetchCommonType) => {
    if (!descColumnInfo?.columns || !descColumnInfo?.rows) return 0;

    const descNameIdx = getColumnIndex(descColumnInfo.columns, 'NAME');

    if (descNameIdx < 0) return 0;

    const descColumnNames = new Set(
        descColumnInfo.rows.map((row) => String(getCellValue(row, descNameIdx))).filter((columnName) => columnName !== '')
    );

    return targetColumnNames.filter((columnName) => descColumnNames.has(columnName)).length;
};

export const resolveLogicalLengthInfo = (
    targetColumnNames: string[],
    logicalLengthCandidates: Array<FetchCommonType | undefined>
): { logicalLengthInfo?: FetchCommonType; status: 'missing' | 'partial' | 'complete' } => {
    const totalColumnCount = targetColumnNames.length;

    if (totalColumnCount === 0) {
        return { logicalLengthInfo: undefined, status: 'complete' };
    }

    let bestLogicalLengthInfo: FetchCommonType | undefined;
    let bestMatchedColumnCount = 0;

    logicalLengthCandidates.forEach((logicalLengthCandidate) => {
        const matchedColumnCount = getLogicalLengthMatchCount(targetColumnNames, logicalLengthCandidate);

        if (matchedColumnCount > bestMatchedColumnCount) {
            bestMatchedColumnCount = matchedColumnCount;
            bestLogicalLengthInfo = logicalLengthCandidate;
        }
    });

    if (!bestLogicalLengthInfo || bestMatchedColumnCount === 0) {
        return { logicalLengthInfo: undefined, status: 'missing' };
    }

    if (bestMatchedColumnCount === totalColumnCount) {
        return { logicalLengthInfo: bestLogicalLengthInfo, status: 'complete' };
    }

    return { logicalLengthInfo: bestLogicalLengthInfo, status: 'partial' };
};

export const resolveDisplayColumnInfo = (
    decoded: DecodedColumn[],
    logicalLengthCandidates: Array<FetchCommonType | undefined>,
    opt: { includeMeta: boolean; hideHidden: boolean }
) => {
    const columns = decoded.filter(({ name, description }) => {
        const isMeta = description.kind === 'flag' ? description.code.startsWith('meta') : description.text.includes('meta');
        return isMeta === opt.includeMeta && (isMeta || !opt.hideHidden || !COLUMN_HIDDEN_REGEX.test(String(name)));
    });
    const names = columns.map(column => String(column.name)).filter(Boolean);
    const { logicalLengthInfo, status } = resolveLogicalLengthInfo(names, logicalLengthCandidates);
    return {
        columnInfo: buildDisplayColumnInfo(columns, logicalLengthInfo),
        descriptions: columns.map(column => column.description),
        status,
    };
};

export const buildDisplayColumnInfo = (columns: DecodedColumn[], descColumnInfo?: CatalogColumnInfo): FetchCommonType => {
    const descNameIdx = descColumnInfo ? getColumnIndex(descColumnInfo.columns, 'NAME') : -1;
    const descLengthIdx = descColumnInfo ? getColumnIndex(descColumnInfo.columns, 'LENGTH') : -1;
    const descLengthMap = new Map<string, string | number>();

    descColumnInfo?.rows.forEach((row) => {
        const name = getCellValue(row, descNameIdx);
        const length = getCellValue(row, descLengthIdx);

        if (name !== '') {
            descLengthMap.set(String(name), toNumericValue(length));
        }
    });

    return {
        columns: ['NAME', 'TYPE', 'LENGTH', 'BYTE', 'DESC'],
        rows: columns.map(({ name: columnName, type: typeValue, length, description }) => {
            const type = Number(typeValue);
            let rawLength = length;
            const descLength = descLengthMap.get(String(columnName));
            let elementCount: number | undefined;
            let byteLength = rawLength;
            if (type === VECTOR_COLUMN_TYPE || isArrayTypeColumn(type)) {
                if (typeof rawLength === 'number' && !Number.isFinite(rawLength)) rawLength = '';
                elementCount = [rawLength, descLength].find(isElementCount);
                byteLength = elementCount !== undefined && type in ELEMENT_BYTES ? elementCount * ELEMENT_BYTES[type] : '';
            }

            return [
                columnName,
                formatDisplayColumnType(typeValue, elementCount ?? rawLength),
                descLength ?? rawLength,
                byteLength,
                descriptionValue(description),
            ];
        }),
        types: ['string', 'string', 'number', 'number', 'string'],
    };
};

export const TABLE_PERMISSION = {
    SELECT: 1,
    INSERT: 2,
    DELETE: 4,
    UPDATE: 8,
} as const;

export const hasTablePermission = (permissions: number, permission: number): boolean => {
    return (permissions & permission) === permission;
};

/**
 * `M$SYS_USER_ACCESS.PRIV` as a number, whichever encoding the server used.
 *
 * v8.7 types the column `int64` and hands over a bitmask (`1`, `575`, …). Older servers typed
 * it `varchar` and packed two fields into `"<mask>|<label>"`. Calling `.split` on the new form
 * throws — a number has no such method — and that threw inside a render, so the whole explorer
 * went down with it rather than one badge.
 *
 * Anything unparseable answers 0: no privileges, which is the safe reading.
 */
export const parseTablePrivilege = (aPriv: unknown): number => {
    if (typeof aPriv === 'number') return Number.isFinite(aPriv) ? aPriv : 0;
    const sText = String(aPriv ?? '').trim();
    if (!sText) return 0;
    const sMask = Number(sText.includes('|') ? sText.split('|')[0].trim() : sText);
    return Number.isFinite(sMask) ? sMask : 0;
};

/** The granted privileges spelled out, e.g. `SELECT, INSERT`. Empty when none are set. */
export const describeTablePrivilege = (aPriv: unknown): string => {
    const sMask = parseTablePrivilege(aPriv);
    return Object.entries(TABLE_PERMISSION)
        .filter(([, aBit]) => hasTablePermission(sMask, aBit))
        .map(([aName]) => aName)
        .join(', ');
};

/**
 * The database-level privilege bits, as `M$SYS_USER_ACCESS.PRIV` encodes them.
 *
 * Measured on a v8.7 server by granting one privilege at a time to a scratch user and reading
 * the mask back (each grant revoked afterwards). `ALL` is 944 — every bit below except MOUNT,
 * which is instance-scoped and only accepted on MACHBASEDB.
 *
 * These are a different space from `TABLE_PERMISSION` (1/2/4/8): the engine refuses
 * `GRANT SELECT ON DATABASE` with ERR-2186, and refuses `GRANT CONNECT ON TABLE` likewise.
 */
export const DATABASE_PERMISSION = {
    CREATE: 16,
    DROP: 32,
    MOUNT: 64,
    ALTER: 128,
    BACKUP: 256,
    CONNECT: 512,
} as const;

/** Does this `M$SYS_USER_ACCESS.PRIV` mask carry the privilege? */
export const hasDatabasePermission = (aPriv: unknown, aBit: number): boolean => (parseTablePrivilege(aPriv) & aBit) === aBit;

/**
 * Which databases get a node in the tree, in the order they should appear.
 *
 * The tree used to derive this from the table rows themselves, which cannot represent a
 * database holding no tables the user can see — a freshly created one is invisible, and there
 * is no way to tell from the UI that `CREATE DATABASE` did anything at all. (That is also why
 * 'MACHBASEDB' was hardcoded for admins: the one database guaranteed to exist, forced in
 * because the derivation could not be trusted to produce it.)
 *
 * So the catalogue leads and the table rows follow:
 *
 *  - `aCatalogue` is `V$DATABASES`, already resolved for other reasons, ordered by KIND then
 *    DATABASE_ID — active databases first, mounted backups below them, stable across refreshes
 *    where "first seen in the table rows" was not. This function preserves that order rather
 *    than imposing one of its own.
 *  - `aConnectable` restricts it to the databases a non-admin may actually connect to. Pass
 *    `undefined` for an admin, who is not listed in `M$SYS_USER_ACCESS` at all (SYS has zero
 *    rows there) and may see everything.
 *  - `aTableRowDbNames` is unioned in last rather than intersected. A database that has rows in
 *    the table query but is missing from the catalogue must still appear, or its tables vanish
 *    from the tree — reachable for a non-admin whose CONNECT was revoked while they still own
 *    tables there. Losing a table is worse than showing a database node.
 *
 * An empty catalogue means the server has no `V$DATABASES` (pre-v8.7) or would not answer, and
 * the old table-derived behaviour stands.
 */
export const buildDatabaseNodeList = ({
    catalogue,
    connectable,
    tableRowDbNames,
}: {
    catalogue: { name: string }[];
    connectable?: string[];
    tableRowDbNames: string[];
}): string[] => {
    const sKey = (aName: unknown) => String(aName ?? '').trim().toUpperCase();
    const sFromRows = tableRowDbNames.map((aName) => String(aName ?? '').trim()).filter(Boolean);
    const sRowKeys = new Set(sFromRows.map(sKey));

    if (!catalogue.length) return Array.from(new Set(sFromRows));

    const sAllowed = connectable === undefined ? undefined : new Set(connectable.map(sKey));
    const sNames = catalogue
        .map((aDb) => String(aDb.name ?? '').trim())
        .filter(Boolean)
        .filter((aName) => sAllowed === undefined || sAllowed.has(sKey(aName)) || sRowKeys.has(sKey(aName)));

    const sSeen = new Set(sNames.map(sKey));
    for (const aName of sFromRows) {
        if (sSeen.has(sKey(aName))) continue;
        sSeen.add(sKey(aName));
        sNames.push(aName);
    }
    return sNames;
};

/**
 * Table-list rows a user is allowed to see in the tree.
 *
 * neo's own `_NEO_*` tables come back from `getTableList()` looking exactly like user tables —
 * TYPE 8, FLAG 0 — so the tree's FLAG-based hidden-object filter never removed them. They are
 * dropped here, before the rows are counted, because `tableLen` and each user's `total` are
 * derived from this same array and `UserDiv` only renders when `total > 0`: filtering later would
 * leave a user node claiming tables it no longer shows.
 *
 * Unlike the dashboard, this drops `_NEO_STATZ` too. A panel may chart it; the tree has no reason
 * to list it beside tables the user created.
 */
export const filterVisibleTableRows = (aRows: unknown): any[] => {
    if (!Array.isArray(aRows)) return [];
    return aRows.filter((aRow: any) => !isNeoInternalTable(Array.isArray(aRow) ? aRow[E_TABLE_INFO.TB_NM] : undefined));
};
