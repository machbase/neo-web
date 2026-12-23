import type { TFunction } from 'i18next';
import { byteLength, isNumberType, type Needed, type SourceColumn, type TargetColumn } from './convert';
import { baseName, isParquet, isReadableFile } from './source';
import type { Words } from './text';

// The table a file is loaded into when there is none yet (#1610). What each kind takes was measured on 8.7.3.

export type NewTableKind = 'TAG' | 'LOG' | 'LOOKUP' | 'VOLATILE' | 'TRANSACTION';
export type TagNameMode = 'column' | 'fixed' | 'filename';
export type ColumnRole = 'tag' | 'time' | 'distance' | 'value' | 'key' | 'data' | 'skip';

type Said = Exclude<Words, string>;
export const NEW_TABLE_KINDS: readonly { value: NewTableKind; note: Said }[] = [
    { value: 'TAG', note: (t) => t('workspace.import.kind.tag.hint') },
    { value: 'LOG', note: (t) => t('workspace.import.kind.log.hint') },
    { value: 'LOOKUP', note: (t) => t('workspace.import.kind.lookup.hint') },
    { value: 'VOLATILE', note: (t) => t('workspace.import.kind.volatile.hint') },
    { value: 'TRANSACTION', note: (t) => t('workspace.import.kind.transaction.hint') },
];

export interface NewColumn {
    /** The file's column. */
    source: number;
    name: string;
    role: ColumnRole;
    type: string;
    /** VARCHAR: bytes; DECIMAL: all digits. */
    size: number;
    scale: number;
}

export interface NewTable {
    name: string;
    kind: NewTableKind;
    columns: NewColumn[];
    /** The server numbers the rows in a column of its own: ID, when no other has the name. */
    autoId: boolean;
    /** The tag name of every row, when no column of the file holds it. */
    tagName: string | null;
    tagMode?: TagNameMode;
}

export const fileTagStem = (aFileName: string): string => {
    const sName = baseName(aFileName.replace(/\\/g, '/'));
    const sData = sName.replace(/\.(gz|gzip|zst|zstd)$/i, '');
    const sStem = isReadableFile(sData) || isParquet(sData) ? sData.slice(0, sData.lastIndexOf('.')) : sData;
    return sStem || sName;
};

export const effectiveTagMode = ({ kind, tagMode, tagName }: Pick<NewTable, 'kind' | 'tagMode' | 'tagName'>): TagNameMode =>
    kind === 'TAG' ? (tagMode ?? (tagName !== null ? 'fixed' : 'column')) : 'column';

export const hasKey = (aKind: NewTableKind) => aKind === 'LOOKUP' || aKind === 'VOLATILE' || aKind === 'TRANSACTION';

const ROLE_NAMES: Readonly<Record<ColumnRole, Said>> = {
    tag: (t) => t('workspace.import.role.tag.label'),
    time: (t) => t('workspace.import.role.time.label'),
    distance: (t) => t('workspace.import.role.distance.label'),
    value: (t) => t('workspace.import.role.value.label'),
    key: (t) => t('workspace.import.role.key.label'),
    data: (t) => t('workspace.import.role.data.label'),
    skip: (t) => t('workspace.import.columns.skip.label'),
};
const ROLES: Readonly<Record<NewTableKind, readonly ColumnRole[]>> = {
    TAG: ['tag', 'time', 'distance', 'value', 'data', 'skip'],
    LOG: ['data', 'skip'],
    LOOKUP: ['key', 'data', 'skip'],
    VOLATILE: ['key', 'data', 'skip'],
    TRANSACTION: ['key', 'data', 'skip'],
};
const DATA_TYPES = ['VARCHAR', 'DATETIME', 'DOUBLE', 'FLOAT', 'INTEGER', 'LONG', 'DECIMAL', 'JSON'];
const ROLE_TYPES: Partial<Record<ColumnRole, readonly string[]>> = {
    tag: ['VARCHAR'],
    time: ['DATETIME'],
    distance: ['DOUBLE', 'LONG'],
    value: DATA_TYPES.filter(isNumberType),
    key: DATA_TYPES.filter((aType) => aType !== 'JSON'),
};

export const roleOptions = (aTable: NewTable, t: TFunction) =>
    ROLES[aTable.kind]
        .filter((aRole) => !(aRole === 'key' && aTable.autoId) && !(aRole === 'tag' && effectiveTagMode(aTable) !== 'column'))
        .map((value) => ({ value, label: ROLE_NAMES[value](t) }));
/** A volatile table takes no JSON. */
export const typeOptions = (aKind: NewTableKind, aRole: ColumnRole) =>
    (ROLE_TYPES[aRole] ?? DATA_TYPES).filter((aType) => aType !== 'JSON' || aKind !== 'VOLATILE').map((value) => ({ value, label: value }));

export const MAX_VARCHAR = 32767;
const SIZES = [20, 40, 80, 100, 200, 400, 1000, 2000, 4000, 8000, 16000, MAX_VARCHAR];
/** Room for the longest value in the file, and some more. */
const sizeFor = (aBytes: number) => SIZES.find((aSize) => aSize >= aBytes * 1.5) ?? MAX_VARCHAR;

/** A name that needs no quotes, where the file's own allows it: `temp (C)` → TEMP_C. */
const columnName = (aName: string) => {
    const sName = aName
        .toUpperCase()
        .replace(/[^\p{L}\p{N}_]+/gu, '_')
        .replace(/^_+|_+$/g, '');
    return /^\p{N}|^$|^ROWID$/u.test(sName) ? `C_${sName}` : sName;
};

const TAG_NAME = /^(tag|sensor|name|device|id)|(tag|sensor|name|device|_id)$/i;
const VALUE_NAME = /^val(ue)?$/i;

const uniqueName = (aName: string, aTaken: ReadonlySet<string>) => {
    let sUnique = aName;
    for (let n = 2; aTaken.has(sUnique); n++) sUnique = `${aName}_${n}`;
    return sUnique;
};

/** The columns as they are first offered for a kind of table. */
export const suggestColumns = (aKind: NewTableKind, aSources: readonly SourceColumn[], aOptions?: { autoId?: boolean }): NewColumn[] => {
    const sTaken = new Set<string>();
    const sColumns = aSources.map(({ name, type, bytes }, source): NewColumn => {
        const sUnique = uniqueName(columnName(name), sTaken);
        sTaken.add(sUnique);
        return { source, name: sUnique, role: 'data', type: type === 'JSON' && aKind === 'VOLATILE' ? 'VARCHAR' : type, size: sizeFor(bytes), scale: 4 };
    });
    /** The column with a name like this, or the first that fits. */
    const pick = (aFits: (aColumn: NewColumn) => boolean, aName: RegExp) => {
        const sFitting = sColumns.filter((aColumn) => aColumn.role === 'data' && aFits(aColumn));
        return sFitting.find(({ source }) => aName.test(aSources[source].name)) ?? sFitting[0];
    };
    if (aKind === 'TAG') {
        const rename = (aColumn: NewColumn | undefined, aRole: ColumnRole, aName: string) => {
            if (!aColumn) return;
            aColumn.role = aRole;
            if (!sColumns.some((aOther) => aOther !== aColumn && aOther.name === aName)) aColumn.name = aName;
        };
        rename(
            pick(({ type }) => type === 'DATETIME', /^(ts|time|timestamp|date)$/i),
            'time',
            'TIME',
        );
        const sTag =
            pick(({ type }) => type === 'VARCHAR', TAG_NAME) ??
            sColumns.find((aColumn) => aColumn.role === 'data' && TAG_NAME.test(aSources[aColumn.source].name));
        if (sTag) [sTag.type, sTag.size] = ['VARCHAR', Math.max(sTag.size, 80)];
        rename(sTag, 'tag', 'NAME');
        const sValue = pick(({ type }) => isNumberType(type), VALUE_NAME);
        if (sValue) sValue.type = 'DOUBLE';
        rename(sValue, 'value', 'VALUE');
    }
    if (aKind === 'LOOKUP' && !aOptions?.autoId) {
        const sKey = pick(({ type }) => type !== 'JSON', /^(id|key|code|no)$|(_|^)(id|key|code|no)$/i);
        if (sKey) sKey.role = 'key';
    }
    return sColumns;
};

const ONLY_ONE: readonly ColumnRole[] = ['tag', 'time', 'distance', 'value', 'key'];
const AXES: readonly ColumnRole[] = ['time', 'distance'];

/** Gives a column a role: another that had it becomes data, and the type becomes one the role takes. */
export const withRole = (aTable: NewTable, aSource: number, aRole: ColumnRole): NewTable => ({
    ...aTable,
    columns: aTable.columns.map((aColumn) => {
        if (aColumn.source !== aSource) {
            const sTaken = aColumn.role === aRole || (AXES.includes(aRole) && AXES.includes(aColumn.role));
            return sTaken && ONLY_ONE.includes(aRole) ? { ...aColumn, role: 'data' } : aColumn;
        }
        const sTypes = typeOptions(aTable.kind, aRole);
        return { ...aColumn, role: aRole, type: sTypes.some(({ value }) => value === aColumn.type) ? aColumn.type : sTypes[0].value };
    }),
});

/** Every column of the table, in the order the engine wants them: the key, the axis, the summarized value, the others. */
export interface TableColumn extends TargetColumn {
    /** The file's column; absent for a value of its own. */
    source?: number;
    fixed?: string;
    fromFileName?: boolean;
    rule: string;
    /** The server fills it. */
    auto?: boolean;
}
const ORDER: readonly ColumnRole[] = ['tag', 'key', 'time', 'distance', 'value', 'data'];
const RULES: Partial<Record<ColumnRole, string>> = { tag: 'PRIMARY KEY', key: 'PRIMARY KEY', time: 'BASETIME', distance: 'BASEDISTANCE', value: 'SUMMARIZED' };
const neededOf = (aRole: ColumnRole): Needed | undefined => (aRole === 'data' || aRole === 'skip' ? undefined : aRole);

export const tableColumns = (aTable: NewTable, aTagStemBytes = 0): TableColumn[] => {
    const { kind, columns, autoId, tagName } = aTable;
    const sMode = effectiveTagMode(aTable);
    const sAutoId = autoId && hasKey(kind);
    // A generated tag or ID replaces the role, while the original column keeps its data.
    const sColumns = columns.filter(({ role }) => role !== 'skip').map((aColumn): NewColumn => {
        const sReplaced = (sMode !== 'column' && aColumn.role === 'tag') || (sAutoId && aColumn.role === 'key');
        return sReplaced ? { ...aColumn, role: 'data' } : aColumn;
    });
    if (kind === 'TAG') sColumns.sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));
    const freeName = (...aNames: string[]) => {
        const sTaken = new Set(sColumns.map(({ name }) => name.trim().toUpperCase()));
        return aNames.find((aName) => !sTaken.has(aName)) ?? uniqueName(aNames[aNames.length - 1], sTaken);
    };
    const sFixed: TableColumn[] = [];
    if (sAutoId) sFixed.push({ name: freeName('ID', 'ROW_ID', 'AUTO_ID'), type: 'LONG', rule: 'AUTO_INCREMENT PRIMARY KEY', auto: true });
    if (sMode !== 'column')
        sFixed.push({
            name: freeName('NAME', 'TAG_NAME', 'TAG'),
            type: 'VARCHAR',
            size: Math.max(80, sizeFor(sMode === 'filename' ? aTagStemBytes : byteLength(tagName ?? ''))),
            needed: 'tag',
            rule: 'PRIMARY KEY',
            ...(sMode === 'filename' ? { fromFileName: true } : { fixed: (tagName ?? '').trim() }),
        });
    return [
        ...sFixed,
        ...sColumns.map(({ source, name, role, type, size, scale }) => ({
            source,
            name: name.trim().toUpperCase(),
            type,
            size: type === 'VARCHAR' || type === 'DECIMAL' ? size : undefined,
            scale: type === 'DECIMAL' ? scale : undefined,
            needed: neededOf(role),
            rule: RULES[role] ?? '',
        })),
    ];
};

// ---------- SQL ----------

/** Words 8.7.3 refuses as a name unless they are quoted. */
const RESERVED = new Set(
    (
        'ADD ALL ALTER AND AS BACKUP BETWEEN BY CASE CAST CHECK CHECKPOINT COLLATE COLUMN COMMIT COMPRESS CONTAINS CREATE DEFAULT DELETE DISK DISTINCT DROP DURATION ' +
        'ELSE ENCLOSED ESEARCH EXCEPT EXEC EXECUTE EXISTS FLUSH FOR FORCE FROM FULL GRANT GROUP HAVING IF IN INDEX INFILE INSERT INTERVAL INTO IS ISNULL JOIN KEYWORD KILL ' +
        'LIMIT LINES LOAD METADATA MOUNT NO NOT NOTNULL NOW NULL OFF ON OR ORDER OVER PARTITION PIVOT PRIMARY PROPERTY RANGE REGEXP REGEXP_LIKE RENAME RETENTION REVOKE ' +
        'ROLLBACK ROLLUP ROWS SAVE SEARCH SELECT SEPARATOR SERIES SESSION SET STAGE SUMMARIZED SYSDATE SYSTEM TABLE TERMINATED THEN TO TRIM TRUNCATE UNION UNIQUE UNMOUNT ' +
        'UPDATE USER USING VALUES WAIT WHEN WHERE WITH'
    ).split(' '),
);
export const nameSql = (aName: string) =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(aName) && !RESERVED.has(aName.toUpperCase()) ? aName : `"${aName.replace(/"/g, '""')}"`;

const typeSql = ({ type, size, scale }: TargetColumn) => (type === 'VARCHAR' ? `VARCHAR(${size})` : type === 'DECIMAL' ? `DECIMAL(${size}, ${scale})` : type);

export const createTableSql = (aTable: NewTable, aPath: string, aTagStemBytes = 0) => {
    const sLines = tableColumns(aTable, aTagStemBytes).map((aColumn) => `    ${nameSql(aColumn.name)} ${typeSql(aColumn)}${aColumn.rule ? ` ${aColumn.rule}` : ''}`);
    // a table of no kind is a transaction table
    return `CREATE ${aTable.kind === 'TRANSACTION' ? '' : `${aTable.kind} `}TABLE ${aPath} (\n${sLines.join(',\n')}\n)`;
};

const MAX_NAME = 65;
const isName = (aName: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(aName);
const tooLong = (aName: string) => new TextEncoder().encode(aName).length > MAX_NAME;

export const tableNameError = (aName: string, aTaken: (aName: string) => boolean): Words | undefined => {
    const sName = aName.trim();
    if (!sName) return (t) => t('workspace.import.table-name.empty.error');
    if (!isName(sName)) return (t) => t('workspace.import.table-name.letters.error');
    if (tooLong(sName)) return (t) => t('workspace.import.table-name.long.error');
    if (/^_NEO_/i.test(sName)) return (t) => t('workspace.import.table-name.reserved.error');
    return aTaken(sName.toUpperCase()) ? (t) => t('workspace.import.table-name.taken.error', { name: sName.toUpperCase() }) : undefined;
};

/** What keeps the table from being made, or nothing. */
export const columnsError = (aTable: NewTable): Words | undefined => {
    const sColumns = tableColumns(aTable);
    const sNames = sColumns.map(({ name }) => name);
    const has = (...aRoles: ColumnRole[]) => aTable.columns.some(({ role }) => aRoles.includes(role));
    if (!sColumns.some(({ source }) => source !== undefined)) return (t) => t('workspace.import.missing.any.error');
    const sBad = sNames.find((aName) => !isName(aName));
    if (sBad !== undefined)
        return sBad ? (t) => t('workspace.import.column-name.letters.error', { name: sBad }) : (t) => t('workspace.import.column-name.empty.error');
    const sLong = sNames.find(tooLong);
    if (sLong) return (t) => t('workspace.import.column-name.long.error', { name: sLong });
    const sKept = sNames.find((aName) => ['_RID', 'ROWID', '_ARRIVAL_TIME'].includes(aName));
    if (sKept) return (t) => t('workspace.import.column-name.reserved.error', { name: sKept });
    const sTwice = sNames.find((aName, i) => sNames.indexOf(aName) !== i);
    if (sTwice) return (t) => t('workspace.import.column-name.twice.error', { name: sTwice });
    for (const { type, size = 0, scale = 0, name } of sColumns) {
        if (type === 'VARCHAR' && !(Number.isInteger(size) && size >= 1 && size <= MAX_VARCHAR))
            return (t) => t('workspace.import.column-size.varchar.error', { name, max: MAX_VARCHAR.toLocaleString('en-US') });
        if (type === 'DECIMAL' && !(Number.isInteger(size) && size >= 1 && size <= 65 && Number.isInteger(scale) && scale >= 0 && scale <= Math.min(30, size)))
            return (t) => t('workspace.import.column-size.decimal.error', { name });
    }
    if (aTable.kind === 'TAG') {
        const sMode = effectiveTagMode(aTable);
        if (sMode === 'column' && !has('tag')) return (t) => t('workspace.import.missing.tag.error');
        if (sMode === 'fixed' && !aTable.tagName?.trim()) return (t) => t('workspace.import.missing.tag-name.error');
        if (!has('time', 'distance')) return (t) => t('workspace.import.missing.axis.error');
        if (sColumns.length < 3) return (t) => t('workspace.import.missing.tag-column.error');
    }
    if (aTable.kind === 'LOOKUP' && !aTable.autoId && !has('key')) return (t) => t('workspace.import.missing.key.error');
    return undefined;
};
