import { testFile } from './testFile';
import i18n from '@/i18n';
import { insertRows, readStageBytes, readStageRows } from '@/api/repository/importData';
import { listCatalogTables, readSchema, type CatalogSchema, type CatalogTable } from '@/api/repository/catalog';
import { isDatabaseWritable, verifyDatabases } from '@/api/repository/currentDatabase';
import * as importJobs from '@/api/repository/importJobs';
import type { ImportJob } from '@/api/repository/importJobs';
import { countStageRows, listStageEntries, readStageEntry, readStageHead } from '@/api/repository/stages';
import { NoAnswerError, runStatement, StatementError } from '@/api/repository/sysTable';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import { stageSourceOf } from './source';
import { columnsError, withRole } from './newTable';
import { say } from './text';
import {
    addFiles,
    backFromLoad,
    canGoBack,
    clearTableSql,
    continueLoad,
    getImport,
    goToStep,
    importAgain,
    loadColumns,
    mapColumn,
    mappingError,
    newTableSql,
    pickTable,
    readingError,
    removeFile,
    removeFixedValue,
    resetColumns,
    resetImport,
    retryTables,
    setErrorPolicy,
    setExistingTagMode,
    setFixedValue,
    setIsNew,
    setKind,
    setNewTagMode,
    setNewTable,
    setReading,
    setSkipRowsInput,
    setWriteMode,
    startLoad,
    tableDisplayPath,
    tableSqlPath,
} from './importStore';

jest.mock('@/api/repository/importData');
jest.mock('@/api/repository/catalog');
jest.mock('@/api/repository/stages', () => ({
    ...jest.requireActual('@/api/repository/stages'),
    listStageEntries: jest.fn(),
    readStageEntry: jest.fn(),
    readStageHead: jest.fn(),
    countStageRows: jest.fn(),
}));
jest.mock('@/api/repository/sysTable', () => ({ ...jest.requireActual('@/api/repository/sysTable'), runStatement: jest.fn() }));
jest.mock('@/api/repository/currentDatabase', () => ({
    ensureCurrentDatabase: jest.fn(async () => {}),
    refreshDatabases: jest.fn(async () => {}),
    verifyDatabases: jest.fn(async () => {}),
    getCurrentDatabaseName: () => 'MACHBASEDB',
    isDatabaseWritable: jest.fn(),
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));

const mock = (aFn: unknown) => aFn as jest.Mock;
const TAG_TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '1', kind: 'TAG', readable: true };
const LOG_TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'EVENTS', id: '2', kind: 'LOG', readable: true };
const LOOKUP_TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'CODES', id: '3', kind: 'LOOKUP', readable: true };

const TAG_SCHEMA: CatalogSchema = {
    columns: [
        { name: 'NAME', type: 'VARCHAR(20)', flag: E_COLUMN_FLAG.TAGNAME, role: 'Tag name', numeric: false, meta: false },
        { name: 'TIME', type: 'DATETIME', flag: E_COLUMN_FLAG.BASETIME, role: 'Base time', numeric: false, meta: false },
        { name: 'VALUE', type: 'DOUBLE', flag: E_COLUMN_FLAG.SUMMARIZED, role: 'Summarized', numeric: true, meta: false },
        { name: 'SITE', type: 'VARCHAR(8)', flag: 0, role: '', numeric: false, meta: false },
    ],
    listed: [],
    indexes: [],
};
const LOG_SCHEMA: CatalogSchema = {
    columns: [
        { name: 'TS', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
        { name: 'VAL', type: 'DOUBLE', flag: 0, role: '', numeric: true, meta: false },
        { name: 'LINE', type: 'VARCHAR(10)', flag: 0, role: '', numeric: false, meta: false },
    ],
    listed: [],
    indexes: [],
};

const flush = () => new Promise((aResolve) => setTimeout(aResolve, 0));
const waitUntil = async (aPred: () => boolean) => {
    for (let i = 0; i < 60 && !aPred(); i++) await flush();
    expect(aPred()).toBe(true);
};

beforeEach(() => {
    jest.resetAllMocks();
    resetImport();
    mock(isDatabaseWritable).mockReturnValue(true);
    mock(verifyDatabases).mockResolvedValue({ id: LOG_TABLE.databaseId, name: LOG_TABLE.database });
    mock(listCatalogTables).mockResolvedValue([TAG_TABLE, LOG_TABLE, LOOKUP_TABLE]);
    mock(readSchema).mockImplementation(async (aTable: CatalogTable) => (aTable.kind === 'TAG' ? TAG_SCHEMA : LOG_SCHEMA));
    mock(insertRows).mockResolvedValue([]);
    mock(runStatement).mockResolvedValue({});
});

it('re-scans on skipRows, custom separator and flattenJson, and re-infers types on nullValuesText and customTimePattern', async () => {
    await addFiles([testFile('plc.csv', '# metadata\n# line 2\nTIME|VALUE\n12/21/2026 10:00:00|N/A\n12/21/2026 10:01:00|2.5\n')]);
    setReading({ skipRows: 2, separator: '|' });
    await waitUntil(() => getImport().files[0]?.status === 'ready');
    expect(getImport().columns.map(({ name, type }) => [name, type])).toEqual([
        ['TIME', 'VARCHAR'],
        ['VALUE', 'VARCHAR'],
    ]);

    setReading({ nullValuesText: 'N/A', timeFormat: 'custom', customTimePattern: 'MM/DD/YYYY HH:mm:ss', timeZone: 'UTC' });
    expect(readingError(getImport())).toBeUndefined();
    expect(getImport().columns.map(({ name, type }) => [name, type])).toEqual([
        ['TIME', 'DATETIME'],
        ['VALUE', 'DOUBLE'],
    ]);

    // Invalid custom time pattern or empty separator reports readingError
    setReading({ customTimePattern: 'HH:mm' });
    expect(readingError(getImport())).toBeDefined();
    setReading({ timeFormat: 'iso', separator: '' });
    expect(readingError(getImport())).toBeDefined();

    // Nested JSON flatten expands columns
    resetImport();
    await addFiles([testFile('events.jsonl', '{"ts":"2026-12-21T10:00:00Z","sensor":{"temp":25}}\n')]);
    expect(getImport().columns.map(({ name }) => name)).toEqual(['ts', 'sensor']);
    setReading({ flattenJson: true });
    await waitUntil(() => getImport().files[0]?.status === 'ready');
    expect(getImport().columns.map(({ name }) => name)).toEqual(['ts', 'sensor.temp']);
});

it('supports fixed tag name, filename tag stem across multiple files, and fixed constants on existing tables', async () => {
    await addFiles([
        testFile('motor_01.csv', 'TIME,VALUE\n2026-12-21T10:00:00Z,10\n'),
        testFile('motor_02.csv', 'TIME,VALUE\n2026-12-21T10:01:00Z,20\n'),
    ]);
    goToStep(1);
    await pickTable(TAG_TABLE);
    // Initially NAME is missing
    expect(mappingError(getImport())).toBeDefined();

    // Fixed tag mode requires non-empty value and validates VARCHAR length
    setExistingTagMode('fixed');
    expect(mappingError(getImport())).toBeDefined();
    setFixedValue('NAME', 'a'.repeat(25));
    expect(mappingError(getImport())).toBeDefined();
    setFixedValue('NAME', 'PUMP_A');
    // Also attach a fixed constant for an extra non-tag column
    setFixedValue('SITE', 'LINE_1');
    expect(mappingError(getImport())).toBeUndefined();

    // Switch to filename tag mode — each file uses its own stem without extension
    setExistingTagMode('filename');
    expect(mappingError(getImport())).toBeUndefined();
    expect(loadColumns(getImport()).find(({ name }) => name === 'NAME')?.fromFileName).toBe(true);
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    expect(getImport().check?.ok).toBe(2);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls).toEqual([
        [
            {
                path: 'MACHBASEDB.SYS.VIB',
                columns: [
                    { sql: 'NAME', isTime: false },
                    { sql: 'TIME', isTime: true },
                    { sql: 'VALUE', isTime: false },
                    { sql: 'SITE', isTime: false },
                ],
            },
            [['motor_01', '1797847200000000000', '10', 'LINE_1']],
        ],
        [
            {
                path: 'MACHBASEDB.SYS.VIB',
                columns: [
                    { sql: 'NAME', isTime: false },
                    { sql: 'TIME', isTime: true },
                    { sql: 'VALUE', isTime: false },
                    { sql: 'SITE', isTime: false },
                ],
            },
            [['motor_02', '1797847260000000000', '20', 'LINE_1']],
        ],
    ]);

    // Mapping a file column clears any conflicting fixed value; removing fixed value drops it
    resetImport();
    await addFiles([testFile('m.csv', 'TS,VAL\n2026-12-21T10:00:00Z,1\n')]);
    await pickTable(LOG_TABLE);
    setFixedValue('LINE', 'L1');
    expect(getImport().fixedValues).toEqual({ LINE: 'L1' });
    mapColumn(0, 'LINE');
    expect(getImport().fixedValues).toEqual({});
    setFixedValue('LINE', 'L2');
    removeFixedValue('LINE');
    expect(getImport().fixedValues).toEqual({});
});

it('supports filename tag mode when creating a new TAG table', async () => {
    await addFiles([testFile('motor_01.csv', 'TIME,VALUE\n2026-12-21T10:00:00Z,10\n')]);
    setIsNew(true);
    setNewTable({ name: 'NEW_VIB' });
    setNewTagMode('filename');
    expect(mappingError(getImport())).toBeUndefined();
    expect(newTableSql(getImport().newTable)).toContain('NAME VARCHAR(80) PRIMARY KEY');
    // A generated TAG name matching a configured NULL token is rejected up front
    setReading({ nullValuesText: 'motor_01' });
    expect(mappingError(getImport())).toBeDefined();
    setReading({ nullValuesText: '' });
    expect(mappingError(getImport())).toBeUndefined();
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['motor_01', '1797847200000000000', '10']]);
});

it('enforces abort error policy in check and during batch load', async () => {
    await addFiles([testFile('bad.csv', 'TS,VAL\n2026-12-21T10:00:00Z,1\n2026-12-21T10:01:00Z,bad\n')]);
    await pickTable(LOG_TABLE);
    setErrorPolicy('abort');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    expect(getImport().check?.left).toBe(1);
    // startLoad refuses to start when abort policy sees invalid rows
    startLoad();
    expect(getImport().load).toBeUndefined();

    // Clean check, then server refuses 1 row during load -> abort halts immediately
    resetImport();
    await addFiles([
        testFile('f1.csv', 'TS,VAL\n2026-12-21T10:00:00Z,1\n2026-12-21T10:01:00Z,2\n'),
        testFile('f2.csv', 'TS,VAL\n2026-12-21T10:02:00Z,3\n'),
    ]);
    await pickTable(LOG_TABLE);
    setErrorPolicy('abort');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(insertRows).mockResolvedValueOnce([[1, 'duplicate key']]);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    // Second file was never sent
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(getImport().load?.cause).toBe('refused');
});

it('uses TRUNCATE TABLE for LOG/TRANSACTION and DELETE FROM for TAG/LOOKUP/VOLATILE in replace mode, with safe failure recovery', async () => {
    expect(clearTableSql('LOG', 'MACHBASEDB.SYS.E')).toBe('TRUNCATE TABLE MACHBASEDB.SYS.E');
    expect(clearTableSql('TRANSACTION', 'MACHBASEDB.SYS.E')).toBe('TRUNCATE TABLE MACHBASEDB.SYS.E');
    expect(clearTableSql('TAG', 'MACHBASEDB.SYS.E')).toBe('DELETE FROM MACHBASEDB.SYS.E');
    expect(clearTableSql('LOOKUP', 'MACHBASEDB.SYS.E')).toBe('DELETE FROM MACHBASEDB.SYS.E');
    expect(clearTableSql('VOLATILE', 'MACHBASEDB.SYS.E')).toBe('DELETE FROM MACHBASEDB.SYS.E');

    // 1) StatementError on clear leaves cleared='no' so canGoBack is true and no insertRows runs
    await addFiles([testFile('ok.csv', 'TS,VAL\n2026-12-21T10:00:00Z,1\n')]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(runStatement).mockRejectedValueOnce(new StatementError('no delete privilege'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('clear');
    expect(getImport().load?.cleared).toBe('no');
    expect(canGoBack(getImport().load!)).toBe(true);
    expect(insertRows).not.toHaveBeenCalled();

    // Retry clears with TRUNCATE TABLE and completes load
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(runStatement).toHaveBeenLastCalledWith('TRUNCATE TABLE MACHBASEDB.SYS.EVENTS');
    expect(insertRows).toHaveBeenCalledTimes(1);

    // 2) NoAnswerError on clear marks cleared='unknown' so canGoBack is false
    resetImport();
    await addFiles([testFile('motor_01.csv', 'TIME,VALUE\n2026-12-21T10:00:00Z,1\n')]);
    await pickTable(TAG_TABLE);
    setExistingTagMode('filename');
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(runStatement).mockRejectedValueOnce(new NoAnswerError('timeout'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cleared).toBe('unknown');
    expect(canGoBack(getImport().load!)).toBe(false);
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(runStatement).toHaveBeenLastCalledWith('DELETE FROM MACHBASEDB.SYS.VIB');
});

it('verifies stage files are unchanged before clearing or creating a table in replace mode', async () => {
    const sText = 'TS,VAL\n2026-12-21T10:00:00Z,1\n';
    const sEntry = { stage: 'SYS.PLC', path: 'm.csv', size: sText.length, modified: 10, format: 'CSV' };
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: [sEntry], isCut: false } });
    mock(readStageBytes).mockImplementation(async function* () {
        yield { data: new TextEncoder().encode(sText), end: sText.length, size: sText.length };
    });
    await addFiles([stageSourceOf(sEntry)]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');

    // Stage file changes on the server between check and load
    mock(listStageEntries).mockResolvedValueOnce({ ok: true, data: { files: [{ ...sEntry, modified: 20 }], isCut: false } });
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('file');
    expect(getImport().load?.cleared).toBe('no');
    expect(canGoBack(getImport().load!)).toBe(true);
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('preserves filename tag and fixed constants when nullValuesText triggers type re-inference', async () => {
    await addFiles([testFile('pump.csv', 'NAME,TIME,VALUE,SITE,EXTRA\nold,2026-12-21T10:00:00Z,7,EAST,N/A\nold,2026-12-21T10:01:00Z,8,EAST,1\n')]);
    await pickTable(TAG_TABLE);
    setExistingTagMode('filename');
    mapColumn(3, '');
    setFixedValue('SITE', 'WEST');
    setReading({ nullValuesText: 'N/A' });
    expect(mappingError(getImport())).toBeUndefined();
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([
        ['pump', '1797847200000000000', '7', 'WEST'],
        ['pump', '1797847260000000000', '8', 'WEST'],
    ]);
});

it('preserves Parquet whitespace-only strings instead of turning them into NULL', async () => {
    const sEntry = { stage: 'SYS.PLC', path: 'blank.parquet', size: 100, modified: 10, format: 'Parquet' };
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: [sEntry], isCut: false } });
    mock(readStageHead).mockResolvedValue({ ok: true, data: { columns: [{ name: 'LINE', type: 'string' }], rows: [['   '], ['abc']] } });
    mock(countStageRows).mockResolvedValue({ ok: true, data: 2 });
    mock(readStageRows).mockImplementation(async function* () {
        yield [['   '], ['abc']];
    });
    await addFiles([stageSourceOf(sEntry)]);
    await pickTable(LOG_TABLE);
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['   '], ['abc']]);
});

it('passes stopOnError under abort, counts only rows before the first refusal, and resumes from the untried row', async () => {
    await addFiles([testFile('seq.csv', 'TS,VAL\n2026-12-21T10:00:00Z,1\n2026-12-21T10:01:00Z,2\n2026-12-21T10:02:00Z,3\n')]);
    await pickTable(LOG_TABLE);
    setErrorPolicy('abort');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(insertRows).mockResolvedValueOnce([[1, 'duplicate key']]);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(mock(insertRows).mock.calls[0][0]).toMatchObject({ stopOnError: true });
    expect(getImport().load?.files[0]).toMatchObject({ saved: 1, refused: 1 });
    // Continuing resumes with row 3 (index 2) without skipping it
    mock(insertRows).mockResolvedValueOnce([]);
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[1][1]).toEqual([['1797847320000000000', '3']]);
    expect(getImport().load?.files[0]).toMatchObject({ saved: 2, refused: 1 });
});

it('blocks replace when a cut stage listing hides a deleted file, when a local file is unreadable, or when table id/schema changed', async () => {
    // 1) Cut stage listing falls back to readStageEntry and blocks clear when gone
    const sText = 'TS,VAL\n2026-12-21T10:00:00Z,1\n';
    const sEntry = { stage: 'SYS.PLC', path: 'z.csv', size: sText.length, modified: 10, format: 'CSV' };
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: [sEntry], isCut: false } });
    mock(readStageBytes).mockImplementation(async function* () {
        yield { data: new TextEncoder().encode(sText), end: sText.length, size: sText.length };
    });
    await addFiles([stageSourceOf(sEntry)]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(listStageEntries).mockResolvedValueOnce({ ok: true, data: { files: [], isCut: true } });
    mock(readStageEntry).mockResolvedValueOnce({ ok: true, data: undefined });
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('file');
    expect(runStatement).not.toHaveBeenCalled();

    // 2) Recreated table (different ID) blocks clear before TRUNCATE/DELETE
    resetImport();
    await addFiles([testFile('ok.csv', sText)]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(listCatalogTables).mockResolvedValueOnce([{ ...LOG_TABLE, id: '999' }]);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-changed');
    expect(getImport().load?.cleared).toBe('no');
    expect(runStatement).not.toHaveBeenCalled();

    // 3) Unreadable local file fails before TRUNCATE/DELETE
    resetImport();
    const sBroken = testFile('broken.csv', sText);
    await addFiles([sBroken]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    sBroken.slice = () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }) as unknown as Blob;
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('file');
    expect(runStatement).not.toHaveBeenCalled();

    // 4) Read-only (writable: false) tables are filtered out of target list; non-own table paths are qualified
    resetImport();
    await addFiles([testFile('ok2.csv', sText)]);
    const sOtherOwner: CatalogTable = { ...LOOKUP_TABLE, user: 'OPS', name: 'ORDER' };
    const sReadOnly: CatalogTable = { ...LOG_TABLE, id: '55', name: 'NO_INSERT', writable: false };
    mock(listCatalogTables).mockResolvedValueOnce([sOtherOwner, sReadOnly]);
    goToStep(1);
    await waitUntil(() => getImport().tables.list.length === 1);
    expect(getImport().tables.list.map(({ name }) => name)).toEqual(['ORDER']);
    expect(tableDisplayPath({ isNew: false, newTable: getImport().newTable, table: sOtherOwner })).toBe('OPS.ORDER');
    expect(tableSqlPath(sOtherOwner)).toBe('MACHBASEDB.OPS."ORDER"');
});

it('rejects unsupported separators, redetects on skipRows, syncs Unix format on NULL changes, keeps autoId single-PK, and preserves settings across backFromLoad/importAgain', async () => {
    // 1) Auto-redetect separator after skipRows, reject double-quote separator, sync Unix seconds after NULL token
    await addFiles([testFile('meta.tsv', 'note,note\nTS\tVAL\n1797901200\t1\nN/A\t2\n1797901201\t3\n')]);
    expect(getImport().options.separator).toBe(',');
    setReading({ skipRows: 1 });
    await waitUntil(() => getImport().files[0]?.status === 'ready' && getImport().options.separator === '\t');
    setReading({ nullValuesText: 'N/A' });
    expect(getImport().options.timeFormat).toBe('s');
    setReading({ separator: '"' });
    expect(readingError(getImport())).toBeDefined();
    setReading({ separator: '\t' });
    await waitUntil(() => getImport().files[0]?.status === 'ready');

    // 2) autoId LOOKUP never produces two PRIMARY KEY columns after NULL re-inference
    resetImport();
    await addFiles([testFile('l.csv', 'CODE,VAL\n1,N/A\n2,3\n')]);
    setIsNew(true);
    setKind('LOOKUP');
    setNewTable({ name: 'LKP', autoId: true, columns: getImport().newTable.columns.map((c) => (c.role === 'key' ? { ...c, role: 'data' } : c)) });
    setReading({ nullValuesText: 'N/A' });
    expect((newTableSql(getImport().newTable).match(/PRIMARY KEY/g) ?? []).length).toBe(1);

    // 3) backFromLoad after creating a new TAG table with filename mode preserves filename mode
    resetImport();
    await addFiles([testFile('pump.csv', 'TIME,VALUE\n2026-12-21T10:00:00Z,1\n')]);
    setIsNew(true);
    setNewTable({ name: 'VIB' });
    setNewTagMode('filename');
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
    mock(insertRows).mockRejectedValueOnce(new StatementError('rejected'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    await backFromLoad();
    expect(getImport().existingTagMode).toBe('filename');

    // 4) importAgain keeps explicit ms timeFormat and errorPolicy=abort even when table does not exist
    importAgain({
        id: 'j1',
        status: 'completed',
        database: 'MACHBASEDB',
        user: 'SYS',
        table: 'MISSING_TBL',
        files: [{ name: 't.csv', size: 10, rows: 2, saved: 2, left: 0, refused: 0, unknown: 0 }],
        spec: {
            version: 1,
            options: { ...getImport().options, timeFormat: 'ms', nullValuesText: 'N/A' },
            columns: ['TS', 'VAL'],
            mapping: {},
            errorPolicy: 'abort',
            picked: { timeFormat: true },
            newTable: { name: 'MISSING_TBL', kind: 'TAG', columns: [], autoId: false, tagName: null, tagMode: 'filename' },
        },
        bytes: 10,
        rows: 2,
        left: 0,
        saved: 2,
        refused: 0,
        unknown: 0,
        createdAt: 1,
        updatedAt: 1,
    });
    await addFiles([testFile('t.csv', 'TS,VAL\n1797901200,1\nN/A,2\n')]);
    await waitUntil(() => getImport().step === 1);
    expect(getImport().options.timeFormat).toBe('ms');
    expect(getImport().errorPolicy).toBe('abort');
});

const waitForFiles = () => waitUntil(() => getImport().files.every(({ status }) => status === 'ready'));
const checkRows = async () => {
    goToStep(2);
    await waitUntil(() => getImport().check?.status === 'done');
};

const pauseNextSchema = () => {
    let finish!: (aSchema: typeof LOG_SCHEMA) => void;
    mock(readSchema).mockReturnValueOnce(new Promise((aResolve) => (finish = aResolve)));
    return finish;
};

const pauseNextList = () => {
    let finish!: (aTables: CatalogTable[]) => void;
    mock(listCatalogTables).mockReturnValueOnce(new Promise<CatalogTable[]>((aResolve) => (finish = aResolve)));
    return finish;
};

it('keeps a skipped source when only some headers change and auto-matches an unrelated set', async () => {
    const sSchema = { ...LOG_SCHEMA, columns: [...LOG_SCHEMA.columns, { ...LOG_SCHEMA.columns[1], name: 'C' }, { ...LOG_SCHEMA.columns[2], name: 'D' }] };
    mock(readSchema).mockResolvedValueOnce(sSchema);
    await addFiles([testFile('a.csv', 'A,LINE\nX,LINE\n10,priv\nC,D\n11,data\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    mapColumn(1, '');
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['X', 'LINE']);
    expect(getImport().mapping).toEqual(['', '']);
    setReading({ skipRows: 3 });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['C', 'D']);
});

it('returns a displaced automatic tag to its unique source name', async () => {
    await addFiles([testFile('a.csv', 'X,ID,TS,VAL\nSENSOR,ID,TS,VAL\n' + 'device,old,2026-02-02,2\n'.repeat(10))]);
    setReading({ skipRows: 1 });
    await waitForFiles();
    setIsNew(true);
    setNewTable({ name: 'TARGET' });
    const { newTable } = getImport();
    expect(newTable.columns.map(({ role }) => role)).toEqual(['data', 'tag', 'time', 'value']);
    expect(newTable.columns.map(({ name }) => name)).toEqual(['SENSOR', 'NAME', 'TIME', 'VALUE']);
    expect(columnsError(newTable)).toBeUndefined();
});

it.each(['filename', 'fixed'] as const)('keeps distinct names when a generated %s tag displaces the suggested tag', async (aMode) => {
    await addFiles([testFile('a.csv', 'X,ID,TS,VAL\nSENSOR,ID,TS,VAL\n' + 'device,old,2026-02-02,2\n'.repeat(15))]);
    setIsNew(true);
    setNewTagMode(aMode);
    if (aMode === 'fixed') setNewTable({ tagName: 'PUMP' });
    setReading({ skipRows: 1 });
    await waitForFiles();
    const { newTable } = getImport();
    expect(newTable.columns.map(({ name }) => name)).toEqual(['SENSOR', 'NAME', 'TIME', 'VALUE']);
    expect(columnsError(newTable)).toBeUndefined();
});

it('reserves edited names before finding a free suffix for a displaced tag', async () => {
    await addFiles([testFile('a.csv', 'X,ID,TS,VAL,E,F,G\nSENSOR,ID,TS,VAL,E,F,G\n' + 'device,old,2026-02-02,2,x,y,z\n'.repeat(10))]);
    const sEdited = ['sensor', 'SENSOR_2', 'SENSOR_4'];
    setNewTable({ columns: getImport().newTable.columns.map((c, i) => (i < 4 ? c : { ...c, name: sEdited[i - 4] })) });
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().newTable.columns.map(({ name }) => name)).toEqual(['SENSOR_3', 'NAME', 'TIME', 'VALUE', ...sEdited]);
    expect(columnsError(getImport().newTable)).toBeUndefined();
});

it('does not translate CSV headers when flattening another file in the batch', async () => {
    await addFiles([testFile('a.csv', 'a.b,a\\.b,VAL\n10,99,3\n'), testFile('b.jsonl', '{"VAL":5}\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'LINE');
    setKind('LOG');
    const [a, b, c] = getImport().newTable.columns;
    setNewTable({ columns: [{ ...a, name: 'ORIGINAL' }, b, c] });
    setReading({ flattenJson: true });
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['a.b', 'a\\.b', 'VAL']);
    expect(getImport().mapping).toEqual(['LINE', '', 'VAL']);
    expect(getImport().newTable.columns[0].name).toBe('ORIGINAL');
    setWriteMode('replace');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['10', '3']]);
});

it.each([false, true])('redetects JSON after dropping the CSV that supplied the encoding (manual %s)', async (aManual) => {
    const sCsv = Buffer.from('LINE,VAL\n\xb0\xa1,3\n', 'latin1'); // 가 in EUC-KR
    await addFiles([testFile('events.jsonl', '{"LINE":"OK","VAL":1}\n'), testFile('data.csv', sCsv)]);
    expect(getImport().options.encoding).toBe('euc-kr');
    if (aManual) {
        setReading({ encoding: 'euc-kr' });
        await waitForFiles();
    }
    removeFile(getImport().files[1].id);
    await waitForFiles();
    expect(getImport().options.encoding).toBe(aManual ? 'euc-kr' : 'utf-8');
    if (aManual) return;
    expect(getImport().sample).toEqual([['OK', '1']]);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['OK', '1']]);
});

it('decodes mixed UTF-8 JSONL and EUC-KR CSV without corrupting either file before or after removing the CSV', async () => {
    const sCsv = Buffer.from('LINE,VAL\n\xb0\xa1,3\n', 'latin1'); // 가 in EUC-KR
    await addFiles([testFile('events.jsonl', '{"LINE":"가","VAL":1}\n'), testFile('data.csv', sCsv)]);
    expect(getImport().options.encoding).toBe('utf-8');
    expect(getImport().files[1].encoding).toBe('euc-kr');
    expect(getImport().sample).toEqual([['가', '1']]);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.map(([, rows]) => rows)).toEqual([[['가', '1']], [['가', '3']]]);
    resetImport();
    await addFiles([testFile('events.jsonl', '{"LINE":"가","VAL":1}\n'), testFile('data.csv', sCsv)]);
    removeFile(getImport().files[1].id);
    await waitForFiles();
    expect(getImport().options.encoding).toBe('utf-8');
    expect(getImport().sample).toEqual([['가', '1']]);
});

it.each([false, true])('reads EUC-KR JSON with an ASCII CSV separator (repeat detection %s)', async (aRepeat) => {
    const sJson = testFile('a.jsonl', Buffer.from('{"VAL":1,"LINE":"\xb0\xa1"}\n', 'latin1'));
    await addFiles([sJson, testFile('b.csv', 'VAL,LINE\n2,OK\n')]);
    if (aRepeat) {
        setReading({ skipRows: 0 });
        await waitForFiles();
    }
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.map(([, rows]) => rows)).toEqual([[['1', '가']], [['2', 'OK']]]);
    expect(getImport().options).toMatchObject({ encoding: 'euc-kr', separator: ',' });
});

it('detects a later EUC-KR CSV without corrupting or re-reading an existing UTF-8 file', async () => {
    const sJson = testFile('a.jsonl', '{"VAL":1,"LINE":"OK"}\n');
    await addFiles([sJson]);
    const sRead = jest.spyOn(sJson, 'slice');
    await addFiles([testFile('b.csv', Buffer.from('VAL;LINE\n2;\xb0\xa1\n', 'latin1'))]);
    expect(getImport().options).toMatchObject({ encoding: 'euc-kr', separator: ';' });
    expect(getImport().files[0].encoding).toBe('utf-8');
    expect(sRead).not.toHaveBeenCalled();
    sRead.mockRestore();
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.map(([, rows]) => rows)).toEqual([[['1', 'OK']], [['2', '가']]]);
});

it('rechecks encoding when adding and removing a non-first JSON file, unless the user chose one', async () => {
    const sJson = testFile('b.JSONL', Buffer.from('{"VAL":2,"LINE":"\xb0\xa1"}\n', 'latin1'));
    await addFiles([testFile('a.csv', 'VAL,LINE\n1,OK\n')]);
    await addFiles([sJson]);
    expect(getImport().options.encoding).toBe('euc-kr');
    removeFile(getImport().files[1].id);
    await waitForFiles();
    expect(getImport().options.encoding).toBe('utf-8');
    setReading({ encoding: 'utf-8' });
    await addFiles([sJson]);
    expect(getImport().options.encoding).toBe('utf-8');
});

it.each([false, true])('keeps assignments with the source name when removing the first file (manual %s)', async (aManual) => {
    await addFiles([testFile('first.csv', 'VAL,LINE\n1,9\n'), testFile('second.CSV', 'LINE,VAL\n8,2\n')]);
    await pickTable(LOG_TABLE);
    if (aManual) {
        mapColumn(0, 'LINE');
        mapColumn(1, 'VAL');
    }
    removeFile(getImport().files[0].id);
    await waitForFiles();
    const sTargets = aManual ? ['VAL', 'LINE'] : ['LINE', 'VAL'];
    expect(getImport().mapping).toEqual(sTargets);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0]).toEqual([
        expect.objectContaining({ columns: sTargets.map((sql) => ({ sql, isTime: false })) }),
        [['8', '2']],
    ]);
});

it('reorders manual mappings on skipRows and discards them for unrelated headers', async () => {
    await addFiles([testFile('a.csv', 'A,B\nB,A\n2,x\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'LINE');
    mapColumn(1, 'VAL');
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['VAL', 'LINE']);
    setReading({ header: false });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['', '']);
});

it('matches fresh headers without taking reserved columns', async () => {
    await addFiles([testFile('a.csv', 'A,B\nLINE,VAL\nx,2\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    setFixedValue('LINE', 'fixed');
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['', 'VAL']);
    expect(getImport().fixedValues).toEqual({ LINE: 'fixed' });
});

it('carries new column edits through NULL inference and a source reorder, updating only untouched columns', async () => {
    await addFiles([testFile('a.csv', 'A,B,C,D,E\nNA,NA,NA,p,NA\n1,2,3,q,4\n'), testFile('b.csv', 'E,D,C,B,A\n7,r,6,5,4\n')]);
    setIsNew(true);
    setKind('LOG');
    const [a, b, c, d, e] = getImport().newTable.columns;
    const sEdited = [
        { ...a, name: 'READING' },
        { ...b, name: 'PRICE', type: 'DECIMAL', size: 15, scale: 2 },
        { ...c, role: 'skip' as const },
        { ...d, name: 'LABEL', size: 350 },
        e,
    ];
    setNewTable({ columns: sEdited });
    setReading({ nullValuesText: 'NA' });
    const sExpected = [...sEdited.slice(0, 4), { ...e, type: 'LONG' }];
    expect(getImport().newTable.columns).toEqual(sExpected);
    removeFile(getImport().files[0].id);
    await waitForFiles();
    expect(getImport().newTable.columns).toEqual(sExpected.reverse().map((aColumn, source) => ({ ...aColumn, source })));
});

it('keeps the tag type valid when a numeric tag is inferred and avoids restoring a generated tag role', async () => {
    await addFiles([testFile('a.csv', 'ID,TS,VAL\nNA,2026-12-21T10:00:00Z,2\n1,2026-12-21T10:01:00Z,3\n')]);
    setIsNew(true);
    setNewTable({ columns: getImport().newTable.columns.map((aCol) => (aCol.role === 'tag' ? { ...aCol, name: 'DEVICE' } : aCol)) });
    setReading({ nullValuesText: 'NA' });
    expect(getImport().columns[0].type).toBe('LONG');
    expect(getImport().newTable.columns[0]).toMatchObject({ role: 'tag', type: 'VARCHAR', name: 'DEVICE' });
    setNewTagMode('filename');
    setReading({ nullValuesText: '' });
    expect(getImport().newTable.columns[0]).toMatchObject({ role: 'data', name: 'DEVICE' });
});

it.each(['skipRows', 'separator'])('can flatten JSON after removing CSV with invalid %s', async (aOption) => {
    await addFiles([testFile('a.CSV', 'n\n1\n'), testFile('b.JSONL', '{"n":{"value":2}}\n')]);
    if (aOption === 'skipRows') setSkipRowsInput('bad');
    else setReading({ separator: '"' });
    expect(readingError(getImport())).toBeDefined();
    removeFile(getImport().files[0].id);
    await waitForFiles();
    expect(readingError(getImport())).toBeUndefined();
    setReading({ flattenJson: true });
    await waitForFiles();
    expect(getImport().files[0].columns).toEqual(['n.value']);
    expect(getImport().sample).toEqual([['2']]);
});

it('clears an invalid skip draft on a valid programmatic change or a fresh batch', async () => {
    await addFiles([testFile('a.csv', 'VAL\n1\n')]);
    setSkipRowsInput('abc');
    expect(getImport().skipRowsDraft).toBe('abc');
    setReading({ skipRows: 0 });
    await waitForFiles();
    expect(getImport().skipRowsDraft).toBeUndefined();
    setSkipRowsInput('abc');
    resetImport();
    expect(getImport().skipRowsDraft).toBeUndefined();
});

it.each(['header', 'remove'])('finishes separator detection when %s changes during a read', async (aChange) => {
    const sText = 'note,note\nA\tB\n1\t2\n';
    await addFiles([testFile('a.tsv', sText), testFile('b.tsv', sText)]);
    expect(getImport().options.separator).toBe(',');
    setReading({ skipRows: 1 });
    if (aChange === 'header') setReading({ header: false });
    else removeFile(getImport().files[1].id);
    await waitForFiles();
    expect(getImport().options.separator).toBe('\t');
    expect(getImport().detected.separator).toBe('\t');
    expect(getImport().sample).toEqual(aChange === 'header' ? [['A', 'B'], ['1', '2']] : [['1', '2']]);
});

it('redetects for a different first file, but leaves a manual separator in place', async () => {
    await addFiles([testFile('a.csv', 'A,B\n1,2\n'), testFile('b.tsv', 'B\tA\n2\t1\n')]);
    removeFile(getImport().files[0].id);
    await waitForFiles();
    expect(getImport().options.separator).toBe('\t');
    setReading({ skipRows: 0 });
    setReading({ separator: '||' });
    await waitForFiles();
    expect(getImport().options.separator).toBe('||');
    expect(getImport().sample).toEqual([['2\t1']]);
});

it('clears the old preview when removing its file while CSV reading is paused', async () => {
    await addFiles([testFile('first.csv', 'code,label\n1,one\n'), testFile('second.csv', 'code,label\n9,NEW\n')]);
    expect(getImport().sample).toEqual([['1', 'one']]);
    setReading({ separator: '"' });
    removeFile(getImport().files[0].id);
    expect(getImport()).toMatchObject({ sample: [], columns: [] });
    setReading({ separator: ',' });
    await waitForFiles();
    expect(getImport().sample).toEqual([['9', 'NEW']]);
});

it('drops a slow catalog refresh once checking begins and allows a later refresh', async () => {
    await addFiles([testFile('a.csv', 'VAL\n2\n')]);
    await pickTable(LOG_TABLE);
    let finish!: (aTables: CatalogTable[]) => void;
    mock(listCatalogTables).mockReturnValueOnce(new Promise<CatalogTable[]>((aResolve) => (finish = aResolve)));
    goToStep(1);
    await checkRows();
    const sCheck = getImport().check;
    finish([{ ...LOG_TABLE, id: 'new' }]);
    await flush();
    expect(getImport().step).toBe(2);
    expect(getImport().table).toBe(LOG_TABLE);
    expect(getImport().schema).toBe(LOG_SCHEMA);
    expect(getImport().check).toBe(sCheck);
    goToStep(1);
    await waitUntil(() => getImport().tables.status === 'ok');
    expect(listCatalogTables).toHaveBeenCalledTimes(2);
});

it.each([true, false])('clears the selected table, constants and check if the target disappears (no writable tables %s)', async (aEmpty) => {
    await addFiles([testFile('a.csv', 'TIME,VALUE\n2026-12-21T10:00:00Z,1\n')]);
    await pickTable(TAG_TABLE);
    setExistingTagMode('filename');
    setFixedValue('SITE', 'WEST');
    await checkRows();
    mock(listCatalogTables).mockResolvedValueOnce(aEmpty ? [{ ...TAG_TABLE, writable: false }] : [LOG_TABLE]);
    retryTables();
    await flush();
    const sNow = getImport();
    expect(sNow.table).toBeUndefined();
    expect(sNow.schema).toBeUndefined();
    expect(sNow.schemaError).toBeUndefined();
    expect(sNow.check).toBeUndefined();
    expect(sNow).toMatchObject({ step: 1, isNew: aEmpty, mapping: [], fixedValues: {}, existingTagMode: 'column' });
    startLoad();
    expect(getImport().load).toBeUndefined();
});

it.each([{ id: 'new' }, { databaseId: 'new' }, { kind: 'TRANSACTION' }])('rechecks the selection after replacement of %j', async (aChange) => {
    await addFiles([testFile('a.csv', 'VAL\n2\n')]);
    await pickTable(LOG_TABLE);
    await checkRows();
    const sOther = { ...LOG_TABLE, ...aChange };
    mock(listCatalogTables).mockResolvedValueOnce([sOther]);
    retryTables();
    await flush();
    expect(getImport().step).toBe(1);
    expect(getImport().check).toBeUndefined();
    expect(readSchema).toHaveBeenLastCalledWith(sOther);
    expect(getImport().table).toEqual(sOther);
});

it('cancels an in-flight check when the selected table changes', async () => {
    await addFiles([testFile('a.csv', 'VAL\n2\n')]);
    await pickTable(LOG_TABLE);
    goToStep(2);
    await pickTable(TAG_TABLE);
    await flush();
    expect(getImport().check).toBeUndefined();
    startLoad();
    expect(getImport().load).toBeUndefined();
});

it.each(['empty', 'invalid'])('refuses to load with an %s mapping even after a successful check', async (aMode) => {
    await addFiles([testFile('a.csv', 'VAL\n2\n')]);
    await pickTable(LOG_TABLE);
    await checkRows();
    if (aMode === 'empty') mapColumn(0, '');
    else setFixedValue('LINE', 'far too long for VARCHAR(10)');
    startLoad();
    expect(getImport().load).toBeUndefined();
    expect(insertRows).not.toHaveBeenCalled();
});

const checkReplace = async () => {
    await addFiles([testFile('a.csv', 'VAL,LINE\n2,a\n')]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    await checkRows();
};

it('refreshes database access before clearing a table that has become READ_ONLY', async () => {
    await checkReplace();
    mock(verifyDatabases).mockImplementationOnce(async () => {
        await flush();
        mock(isDatabaseWritable).mockReturnValue(false);
    });
    startLoad();
    await waitUntil(() => ['failed', 'done'].includes(getImport().load?.status ?? ''));
    expect(verifyDatabases).toHaveBeenCalledTimes(1);
    expect(getImport().load).toMatchObject({ cause: 'table-changed', cleared: 'no' });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('does not clear or insert on a failed database probe even with cached write access', async () => {
    await checkReplace();
    mock(verifyDatabases).mockRejectedValueOnce(new Error('current database probe failed'));
    startLoad();
    await waitUntil(() => ['failed', 'done'].includes(getImport().load?.status ?? ''));
    expect(getImport().load).toMatchObject({ status: 'failed', cause: 'table-check', cleared: 'no' });
    expect(verifyDatabases).toHaveBeenCalledTimes(1);
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('rejects a fixed DECIMAL that would round out of range before clearing the table', async () => {
    mock(readSchema).mockResolvedValue({ ...LOG_SCHEMA, columns: [{ ...LOG_SCHEMA.columns[1], type: 'DECIMAL(20, 4)' }, LOG_SCHEMA.columns[2]] });
    await addFiles([testFile('a.csv', 'LINE\na\n')]);
    await pickTable(LOG_TABLE);
    setFixedValue('VAL', '9999999999999999.99999');
    setWriteMode('replace');
    expect(say(mappingError(getImport()), i18n.t)).toBe('VAL: Out of range for DECIMAL');
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 0, left: 1 });
    startLoad();
    await flush();
    expect(getImport().load).toBeUndefined();
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('requires another check after a valid mapping changes, but keeps the check for load policies', async () => {
    await checkReplace();
    setErrorPolicy('abort');
    setWriteMode('append');
    setWriteMode('replace');
    expect(getImport().check?.ok).toBe(1);
    goToStep(1);
    mapColumn(1, 'VAL');
    expect(getImport().check).toBeUndefined();
    startLoad();
    await flush();
    expect(getImport().load).toBeUndefined();
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it.each([
    ['setFixedValue', () => setFixedValue('SITE', 'EAST')],
    ['removeFixedValue', () => removeFixedValue('SITE')],
    ['setExistingTagMode', () => setExistingTagMode('filename')],
    ['resetColumns', resetColumns],
] as const)('discards a previous check on %s', async (_, edit) => {
    await addFiles([testFile('a.csv', 'NAME,TIME,VALUE\nA,2026-01-02,3\n')]);
    await pickTable(TAG_TABLE);
    setFixedValue('SITE', 'WEST');
    await checkRows();
    expect(getImport().check?.ok).toBe(1);
    goToStep(1);
    edit();
    expect(getImport().check).toBeUndefined();
});

it.each([
    ['setNewTable', () => setNewTable({ name: 'NEXT' })],
    ['setKind', () => setKind('LOG')],
    ['setNewTagMode', () => setNewTagMode('filename')],
    ['edit column', () => setNewTable({ columns: getImport().newTable.columns.map((c) => ({ ...c, name: 'NEW_' + c.name })) })],
    ['edit role', () => setNewTable(withRole(getImport().newTable, 2, 'data'))],
    ['resetColumns', resetColumns],
] as const)('discards a previous new table check on %s', async (_, edit) => {
    await addFiles([testFile('a.csv', 'NAME,TIME,VALUE\nA,2026-01-02,3\n')]);
    setIsNew(true);
    setNewTable({ name: 'TARGET' });
    await checkRows();
    expect(getImport().check?.ok).toBe(1);
    goToStep(1);
    edit();
    expect(getImport().check).toBeUndefined();
});

const failOnNarrowerColumn = async () => {
    const sChanged = { ...LOG_SCHEMA, columns: [LOG_SCHEMA.columns[1], { ...LOG_SCHEMA.columns[2], type: 'VARCHAR(2)' }] };
    await addFiles([testFile('a.csv', 'VAL,LINE\n2,abc\n')]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    await checkRows();
    expect(getImport().check?.ok).toBe(1);
    mock(readSchema).mockResolvedValue(sChanged);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-changed');
    return sChanged;
};

it('reloads the schema after a replace schema timeout before allowing append', async () => {
    await addFiles([testFile('a.csv', 'VAL,LINE\n2,abc\n')]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    await checkRows();
    expect(getImport().check?.ok).toBe(1);
    const sChanged = { ...LOG_SCHEMA, columns: [LOG_SCHEMA.columns[1], { ...LOG_SCHEMA.columns[2], type: 'VARCHAR(2)' }] };
    mock(readSchema).mockRejectedValueOnce(new NoAnswerError('timeout')).mockResolvedValue(sChanged);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-check');
    await backFromLoad();
    setWriteMode('append');
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 0, left: 1 });
    expect(getImport().schema).toBe(sChanged);
    startLoad();
    expect(getImport().load).toBeUndefined();
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it.each(['pending', 'failed'])('hides an unwritable table while the recovery list is %s, even when switching table modes', async (aState) => {
    await addFiles([testFile('a.csv', 'VAL\n2\n')]);
    goToStep(1);
    await waitUntil(() => getImport().tables.status === 'ok');
    expect(getImport().tables.list).toContain(LOG_TABLE);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    await checkRows();
    const sList = [TAG_TABLE, { ...LOG_TABLE, writable: false }];
    mock(listCatalogTables).mockResolvedValue(sList);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-changed');
    const finish = aState === 'pending' ? pauseNextList() : undefined;
    if (!finish) mock(listCatalogTables).mockRejectedValueOnce(new NoAnswerError('timeout')).mockRejectedValueOnce(new NoAnswerError('still offline'));
    const sBack = backFromLoad();
    if (!finish) await sBack;
    expect(getImport().tables).toMatchObject({ status: finish ? 'loading' : 'error', list: [] });
    expect(getImport().table).toBeUndefined();
    setIsNew(true);
    setIsNew(false);
    await flush();
    expect(getImport().tables).toMatchObject({ status: finish ? 'loading' : 'error', list: [] });
    expect(getImport().table).toBeUndefined();
    expect(readSchema).toHaveBeenCalledTimes(1);
    expect(getImport().schema).toBeUndefined();
    setWriteMode('append');
    goToStep(2);
    startLoad();
    expect(getImport()).toMatchObject({ step: 1, check: undefined, load: undefined });
    if (finish) finish(sList);
    else retryTables();
    await sBack;
    await waitUntil(() => getImport().tables.status === 'ok');
    expect(getImport().tables.list).toEqual([TAG_TABLE]);
    expect(getImport().table).toBeUndefined();
    expect(getImport().schema).toBeUndefined();
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('retries a lost schema refresh even if the catalog returns the same table ID', async () => {
    const sChanged = await failOnNarrowerColumn();
    mock(listCatalogTables).mockRejectedValueOnce(new NoAnswerError('timeout'));
    await backFromLoad();
    expect(getImport().tables.status).toBe('error');
    expect(getImport().schema).toBeUndefined();
    const finish = pauseNextSchema();
    retryTables();
    await flush();
    expect(readSchema).toHaveBeenCalledTimes(3);
    expect(getImport().schema).toBeUndefined();
    finish(sChanged);
    await waitUntil(() => getImport().schema === sChanged);
    expect(loadColumns(getImport()).find(({ name }) => name === 'LINE')?.size).toBe(2);
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 0, left: 1 });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('refreshes the unavailable schema when switching back to the existing table after a failed lookup', async () => {
    const sChanged = await failOnNarrowerColumn();
    mock(listCatalogTables).mockRejectedValueOnce(new NoAnswerError('timeout'));
    await backFromLoad();
    const finish = pauseNextList();
    setIsNew(true);
    setIsNew(false);
    await flush();
    expect(readSchema).toHaveBeenCalledTimes(2);
    expect(getImport().table).toBeUndefined();
    expect(getImport().schema).toBeUndefined();
    finish([LOG_TABLE]);
    await flush();
    expect(readSchema).toHaveBeenCalledTimes(3);
    expect(getImport().schema).toBe(sChanged);
    expect(getImport().mapping).toEqual(['VAL', 'LINE']);
});

it('drops the stale schema before waiting for the replacement table list', async () => {
    const sChanged = await failOnNarrowerColumn();
    let finish!: (aTables: CatalogTable[]) => void;
    mock(listCatalogTables).mockReturnValueOnce(new Promise((aResolve) => (finish = aResolve)));
    const sBack = backFromLoad();
    expect(getImport().schema).toBeUndefined();
    expect(getImport()).toMatchObject({ mapping: [], fixedValues: {}, existingTagMode: 'column' });
    setWriteMode('append');
    goToStep(2);
    expect(getImport().check).toBeUndefined();
    startLoad();
    const sReplacement = { ...LOG_TABLE, id: 'new' };
    finish([sReplacement]);
    await sBack;
    expect(readSchema).toHaveBeenLastCalledWith(sReplacement);
    expect(getImport().schema).toBe(sChanged);
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it.each([{ databaseId: '7' }, { writable: false }, { kind: 'TRANSACTION' }, { user: 'OTHER' }])(
    'leaves existing data untouched if the live target changed (%j)',
    async (aChange) => {
        await checkReplace();
        mock(listCatalogTables).mockResolvedValueOnce([{ ...LOG_TABLE, ...aChange }]);
        startLoad();
        await flush();
        expect(getImport().load).toMatchObject({ status: 'failed', cause: 'table-changed', cleared: 'no' });
        expect(runStatement).not.toHaveBeenCalled();
        expect(insertRows).not.toHaveBeenCalled();
    },
);

it.each([{ name: 'OTHER' }, { type: 'TEXT' }, { type: 'VARCHAR(9)' }, { flag: E_COLUMN_FLAG.PK }])(
    'does not clear when a mapped column changed (%j)',
    async (aChange) => {
        await checkReplace();
        mock(readSchema).mockResolvedValueOnce({ ...LOG_SCHEMA, columns: LOG_SCHEMA.columns.map((c) => (c.name === 'LINE' ? { ...c, ...aChange } : c)) });
        startLoad();
        await flush();
        expect(getImport().load).toMatchObject({ status: 'failed', cause: 'table-changed', cleared: 'no' });
        expect(runStatement).not.toHaveBeenCalled();
        expect(insertRows).not.toHaveBeenCalled();
    },
);

it('checks the scale of a fixed DECIMAL target before clearing', async () => {
    const schema = (aScale: number) => ({ ...LOG_SCHEMA, columns: [{ ...LOG_SCHEMA.columns[1], type: 'DECIMAL(10, ' + aScale + ')' }, LOG_SCHEMA.columns[2]] });
    mock(readSchema).mockResolvedValueOnce(schema(3)).mockResolvedValueOnce(schema(2));
    await addFiles([testFile('a.csv', 'LINE\na\n')]);
    await pickTable(LOG_TABLE);
    setFixedValue('VAL', '2.123');
    setWriteMode('replace');
    await checkRows();
    startLoad();
    await flush();
    expect(getImport().load).toMatchObject({ cause: 'table-changed', cleared: 'no' });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it.each(['table', 'schema', 'network'])('checks the live %s on resume without clearing twice', async (aChange) => {
    await checkReplace();
    mock(insertRows).mockRejectedValueOnce(new StatementError('not sent'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cleared).toBe('yes');
    if (aChange === 'table') mock(listCatalogTables).mockResolvedValueOnce([{ ...LOG_TABLE, id: 'new' }]);
    else if (aChange === 'schema') mock(readSchema).mockResolvedValueOnce({ columns: [LOG_SCHEMA.columns[1]] });
    else mock(readSchema).mockRejectedValueOnce(new NoAnswerError('timeout'));
    continueLoad();
    await flush();
    expect(getImport().load).toMatchObject({ status: 'failed', cause: aChange === 'network' ? 'table-check' : 'table-changed', cleared: 'yes' });
    expect(insertRows).toHaveBeenCalledTimes(1);
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).toHaveBeenCalledTimes(2);
});

it('distinguishes a catalog timeout from an unanswered clear', async () => {
    await checkReplace();
    mock(listCatalogTables).mockRejectedValueOnce(new NoAnswerError('offline'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load).toMatchObject({ cause: 'table-check', cleared: 'no', reason: 'offline' });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('counts a later invalid row only when abort resumes past the earlier server refusal', async () => {
    const sFile = testFile('v.csv', 'VAL\n1\n2\n3\n4\n');
    await addFiles([sFile]);
    await pickTable(LOG_TABLE);
    setErrorPolicy('abort');
    await checkRows();
    // Check passed, but the read for loading now has a bad value later in the same batch.
    const sChanged = testFile('v.csv', 'VAL\n1\n2\nx\n4\n');
    sFile.slice = sChanged.slice.bind(sChanged);
    mock(insertRows).mockResolvedValueOnce([[1, 'duplicate key']]);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.files[0]).toMatchObject({ saved: 1, refused: 1, left: 0 });
    expect(getImport().load?.problems.map(({ line }) => line)).toEqual([3]);
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.problems.map(({ line }) => line)).toEqual([3, 4]);
    continueLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(getImport().load?.files[0]).toMatchObject({ saved: 2, refused: 1, left: 1 });
    expect(mock(insertRows).mock.calls.map((aCall) => aCall[1])).toEqual([[['1'], ['2']], [['4']]]);
});

const recordedJob = (): ImportJob => ({
    id: 'j2',
    status: 'completed',
    database: 'MACHBASEDB',
    user: 'SYS',
    table: 'EVENTS',
    files: [{ name: 'z.csv', size: 10, rows: 1, saved: 1, left: 0, refused: 0, unknown: 0, path: 'logs/z.csv', modified: 1 }],
    spec: { mapping: { OLD: 'VAL' }, fixedValues: { LINE: 'WEST' } },
    bytes: 10,
    rows: 1,
    saved: 1,
    left: 0,
    refused: 0,
    unknown: 0,
    createdAt: 1,
    updatedAt: 1,
});

const createEventsThenRefuse = async (aSource: number) => {
    setIsNew(true);
    setKind('LOG');
    setNewTable({
        name: LOG_TABLE.name,
        columns: getImport().newTable.columns.map((c, i) => (i === aSource ? { ...c, name: 'VAL', type: 'DOUBLE' } : { ...c, role: 'skip' })),
    });
    await checkRows();
    mock(insertRows).mockRejectedValueOnce(new StatementError('rejected'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.created).toBe('yes');
};

const OTHER_TABLE = { ...LOG_TABLE, name: 'OTHER', id: '4' };

it('ignores a late recovery list after navigation and a replace into another table', async () => {
    await addFiles([testFile('a.csv', 'A,B\n10,99\n')]);
    mock(listCatalogTables).mockResolvedValueOnce([OTHER_TABLE]);
    goToStep(1);
    await waitUntil(() => getImport().tables.status === 'ok');
    await createEventsThenRefuse(1);
    const sList = [LOG_TABLE, OTHER_TABLE];
    mock(listCatalogTables).mockResolvedValue(sList);
    const finishList = pauseNextList();
    const sBack = backFromLoad();
    goToStep(0);
    goToStep(1);
    setIsNew(false);
    await pickTable(OTHER_TABLE);
    mapColumn(0, 'VAL');
    setWriteMode('replace');
    await checkRows();
    const finishSchema = pauseNextSchema();
    startLoad();
    await waitUntil(() => mock(readSchema).mock.calls.length === 2);
    finishList(sList);
    await sBack;
    finishSchema(LOG_SCHEMA);
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'MACHBASEDB.SYS.OTHER' }), [['10']]);
    expect(readSchema).not.toHaveBeenCalledWith(LOG_TABLE);
    expect(getImport().table).toBe(OTHER_TABLE);
});

it('ignores a late recovery schema even after reselecting the very same table', async () => {
    await addFiles([testFile('a.csv', 'A,B\n10,99\n')]);
    await createEventsThenRefuse(1);
    mock(listCatalogTables).mockResolvedValue([LOG_TABLE, OTHER_TABLE]);
    const finish = pauseNextSchema();
    const sBack = backFromLoad();
    await waitUntil(() => mock(readSchema).mock.calls.length === 1);
    await pickTable(OTHER_TABLE);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    await checkRows();
    const sCheck = getImport().check;
    finish(LOG_SCHEMA);
    await sBack;
    expect(getImport().check).toBe(sCheck);
    expect(getImport().mapping).toEqual(['VAL', '']);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'MACHBASEDB.SYS.EVENTS' }), [['10']]);
});

it.each(['list', 'schema'])('ignores a late %s from an earlier importAgain with the same table', async (aPending) => {
    const finishList = aPending === 'list' ? pauseNextList() : undefined;
    const finishSchema = aPending === 'schema' ? pauseNextSchema() : undefined;
    importAgain({ ...recordedJob(), id: 'first', spec: { mapping: { B: 'VAL' }, writeMode: 'replace' } });
    const sFirst = addFiles([testFile('one.csv', 'A,B\n10,99\n')]);
    await waitUntil(() => mock(finishList ? listCatalogTables : readSchema).mock.calls.length === 1);
    importAgain({ ...recordedJob(), id: 'second', spec: { mapping: { A: 'VAL' } } });
    await addFiles([testFile('two.csv', 'A,B\n20,88\n')]);
    await checkRows();
    const sCheck = getImport().check;
    finishList?.([LOG_TABLE]);
    finishSchema?.(LOG_SCHEMA);
    await sFirst;
    expect(getImport().mapping).toEqual(['VAL', '']);
    expect(getImport().writeMode).toBe('append');
    expect(getImport().check).toBe(sCheck);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenCalledWith(expect.anything(), [['20']]);
    expect(runStatement).not.toHaveBeenCalled();
});

it('keeps the checked mapping for every file and the recorded job if choices change during the clear', async () => {
    await addFiles([testFile('one.csv', 'A,B\n10,99\n'), testFile('two.csv', 'A,B\n20,88\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    setWriteMode('replace');
    await checkRows();
    const sAdd = jest.spyOn(importJobs, 'addImportJob').mockResolvedValue(undefined);
    const sRecord = jest.spyOn(importJobs, 'updateImportJob').mockResolvedValue(undefined);
    try {
        let finish!: () => void;
        mock(runStatement).mockReturnValueOnce(new Promise<void>((aResolve) => (finish = aResolve)));
        startLoad();
        await waitUntil(() => mock(runStatement).mock.calls.length === 1);
        mapColumn(1, 'VAL');
        finish();
        await waitUntil(() => getImport().load?.status === 'done');
        expect(mock(insertRows).mock.calls.map(([, rows]) => rows)).toEqual([[['10']], [['20']]]);
        expect(sRecord).toHaveBeenLastCalledWith(expect.objectContaining({ spec: expect.objectContaining({ mapping: { A: 'VAL' } }) }));
    } finally {
        sAdd.mockRestore();
        sRecord.mockRestore();
    }
});

it('preserves a skipped column after recovering a newly created table and changing headers', async () => {
    await addFiles([testFile('a.csv', 'A,VAL\nX,VAL\n10,99\n')]);
    await createEventsThenRefuse(0);
    await backFromLoad();
    expect(getImport().mapping).toEqual(['VAL', '']);
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['', '']);
});

it.each([0, 1])('keeps explicit skips from a recorded job when headers change before or after restoring (skip %i)', async (aSkip) => {
    importAgain({ ...recordedJob(), spec: { columns: ['A', 'LINE'], mapping: { A: 'VAL' }, options: { ...getImport().options, skipRows: aSkip } } });
    await addFiles([testFile('a.csv', 'A,LINE\nVAL,LINE\n10,private\n')]);
    if (!aSkip) {
        expect(getImport().mapping).toEqual(['VAL', '']);
        setReading({ skipRows: 1 });
        await waitForFiles();
    }
    expect(getImport().mapping).toEqual(['', '']);
});

const dottedFiles = () => [testFile('a.csv', 'a.b,a\n11,x\n'), testFile('b.jsonl', '{"a.b":10,"a":{"b":99}}\n')];
const expectLiteralLoad = async () => {
    expect(getImport().columns.map(({ name }) => name)).toEqual(['a\\.b', 'a.b']);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenLastCalledWith(expect.anything(), [['10']]);
    expect(getImport().mapping).toEqual(['VAL', '']);
};

it.each([true, false])('keeps literal CSV dots when JSON becomes first (finish reading before flattening %s)', async (aReadFirst) => {
    await addFiles(dottedFiles());
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    setKind('LOG');
    const [a, b] = getImport().newTable.columns;
    setNewTable({ columns: [{ ...a, name: 'LITERAL' }, b] });
    removeFile(getImport().files[0].id);
    if (aReadFirst) await waitForFiles();
    setReading({ flattenJson: true });
    await waitForFiles();
    await expectLiteralLoad();
    expect(getImport().newTable.columns[0].name).toBe('LITERAL');
});

it.each([
    ['back', true],
    ['back', false],
    ['again', true],
    ['again', false],
] as const)('restores a literal CSV name after flattening the new first JSON file during %s (scan first %s)', async (aAction, aScanFirst) => {
    if (aAction === 'back') {
        await addFiles(dottedFiles());
        await createEventsThenRefuse(0);
    } else importAgain({ ...recordedJob(), spec: { columns: ['a.b', 'a'], mapping: { 'a.b': 'VAL' } } });
    const finish = pauseNextSchema();
    const sRestore = aAction === 'back' ? backFromLoad() : addFiles(dottedFiles());
    await waitUntil(() => mock(readSchema).mock.calls.length === 1);
    removeFile(getImport().files[0].id);
    setReading({ flattenJson: true });
    if (aScanFirst) await waitForFiles();
    finish(LOG_SCHEMA);
    await sRestore;
    await waitForFiles();
    await expectLiteralLoad();
});

it('unescapes only literal JSON keys and drops nested assignments when a CSV becomes first', async () => {
    setReading({ flattenJson: true });
    await addFiles([testFile('a.jsonl', '{"a.b":10,"a":{"b":99}}\n'), testFile('b.csv', 'a.b,a\\.b\n11,88\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    mapColumn(1, 'LINE');
    removeFile(getImport().files[0].id);
    await waitForFiles();
    expect(getImport().mapping).toEqual(['VAL', '']);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenCalledWith(expect.anything(), [['11']]);
});

it.each([true, false])('restores a repeated load by the current JSON paths (rescan finishes first %s)', async (aScanFirst) => {
    const finish = pauseNextSchema();
    const sJob = recordedJob();
    importAgain({
        ...sJob,
        files: [{ ...sJob.files[0], name: 'events.jsonl' }],
        spec: { options: { ...getImport().options, flattenJson: false }, columns: ['a', 'a.b'], mapping: { 'a.b': 'VAL' }, writeMode: 'replace' },
    });
    const sRead = addFiles([testFile('events.jsonl', '{"a":{"b":99,"c":88},"a.b":10}\n')]);
    await waitUntil(() => mock(readSchema).mock.calls.length === 1);
    setReading({ flattenJson: true });
    if (aScanFirst) await waitForFiles();
    finish(LOG_SCHEMA);
    await sRead;
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['a.b', 'a.c', 'a\\.b']);
    expect(getImport().mapping).toEqual(['', '', 'VAL']);
    expect(getImport().writeMode).toBe('replace');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0]).toEqual([expect.objectContaining({ columns: [{ sql: 'VAL', isTime: false }] }), [['10']]]);
});

it('does not restore a missing table by position when literal names become nested paths during catalog lookup', async () => {
    let finish!: (aTables: CatalogTable[]) => void;
    mock(listCatalogTables).mockReturnValueOnce(new Promise((aResolve) => (finish = aResolve)));
    const sJob = recordedJob();
    importAgain({
        ...sJob,
        files: [{ ...sJob.files[0], name: 'events.jsonl' }],
        spec: {
            options: { ...getImport().options, flattenJson: false },
            columns: ['a.b'],
            newTable: {
                ...getImport().newTable,
                kind: 'LOG',
                name: 'EVENTS',
                columns: [{ source: 0, name: 'LITERAL', type: 'LONG', role: 'data', size: 20, scale: 0 }],
            },
        },
    });
    const sRead = addFiles([testFile('events.jsonl', '{"a.b":10}\n')]);
    await waitUntil(() => getImport().tables.status === 'loading');
    setReading({ flattenJson: true });
    await addFiles([testFile('other.jsonl', '{"a":{"b":99}}\n')]);
    removeFile(getImport().files[0].id);
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['a.b']);
    finish([]);
    await sRead;
    expect(getImport().newTable.columns[0].name).not.toBe('LITERAL');
});

it('keeps the new table assignments with their source names if files change during recovery', async () => {
    await addFiles([testFile('a.csv', 'A,B\n1,2\n'), testFile('b.csv', 'B,A\n202,101\n')]);
    setIsNew(true);
    setKind('LOG');
    const [a, b] = getImport().newTable.columns;
    setNewTable({ name: 'EVENTS', columns: [{ ...a, name: 'VAL', type: 'DOUBLE' }, { ...b, name: 'LINE', type: 'VARCHAR', size: 10 }] });
    await checkRows();
    mock(insertRows).mockRejectedValueOnce(new StatementError('rejected'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.created).toBe('yes');
    const finish = pauseNextSchema();
    const sBack = backFromLoad();
    await waitUntil(() => mock(readSchema).mock.calls.length === 1);
    removeFile(getImport().files[0].id);
    await waitForFiles();
    finish({ ...LOG_SCHEMA, columns: LOG_SCHEMA.columns.slice(1) });
    await sBack;
    expect(getImport().columns.map(({ name }) => name)).toEqual(['B', 'A']);
    expect(getImport().mapping).toEqual(['LINE', 'VAL']);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(insertRows).toHaveBeenLastCalledWith(
        expect.objectContaining({ columns: [{ sql: 'LINE', isTime: false }, { sql: 'VAL', isTime: false }] }),
        [['202', '101']],
    );
});

it('keeps restored fixed values when new source names require automatic matching', async () => {
    importAgain(recordedJob());
    await addFiles([testFile('z.csv', 'VAL,LINE\n1,EAST\n')]);
    expect(getImport().mapping).toEqual(['VAL', '']);
    expect(getImport().fixedValues).toEqual({ LINE: 'WEST' });
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1', 'WEST']]);
});

it('reads live metadata when the file to import again is beyond the stage listing', async () => {
    const sText = 'VAL\n23\n';
    const sEntry = { stage: 'SYS.PLC', path: 'logs/z.csv', size: sText.length, modified: 5, format: 'CSV' };
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: [{ ...sEntry, path: 'logs/Z.csv' }], isCut: true } });
    mock(readStageEntry).mockResolvedValue({ ok: true, data: sEntry });
    mock(readStageBytes).mockImplementation(async function* () {
        yield { data: new TextEncoder().encode(sText), end: sText.length, size: sText.length };
    });
    importAgain({ ...recordedJob(), stage: sEntry.stage });
    await flush();
    expect(readStageEntry).toHaveBeenCalledWith(sEntry.stage, sEntry.path);
    expect(getImport().files[0].file).toEqual(stageSourceOf(sEntry));
    expect(getImport().sample).toEqual([['23']]);
    await checkRows();
    expect(getImport().check?.ok).toBe(1);
});

it('reports oversized Parquet whitespace as a length error and keeps shorter spaces intact', async () => {
    const sEntry = { stage: 'SYS.PLC', path: 'blank.parquet', size: 100, modified: 10, format: 'Parquet' };
    const rows = [['    '], ['  '], ['\u3000']];
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: [sEntry], isCut: false } });
    mock(readStageHead).mockResolvedValue({ ok: true, data: { columns: [{ name: 'LINE', type: 'string' }], rows: rows.slice(0, 1) } });
    mock(countStageRows).mockResolvedValue({ ok: true, data: rows.length });
    mock(readStageRows).mockImplementation(async function* () {
        yield rows;
    });
    mock(readSchema).mockResolvedValueOnce({ ...LOG_SCHEMA, columns: [{ ...LOG_SCHEMA.columns[2], type: 'VARCHAR(2)' }] });
    await addFiles([stageSourceOf(sEntry)]);
    await pickTable(LOG_TABLE);
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 1, left: 2 });
    expect(getImport().check!.problems.map(({ value }) => value)).toEqual(['    ', '\u3000']);
    expect(getImport().check!.problems.map(({ reason }) => say(reason, i18n.t))).toEqual(['Longer than 2 bytes', 'Longer than 2 bytes']);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['  ']]);
});

it.each(['DECIMAL', 'DECIMAL(10)'])('does not clear a table with incomplete %s metadata on both reads', async (type) => {
    mock(readSchema).mockResolvedValue({ ...LOG_SCHEMA, columns: [{ ...LOG_SCHEMA.columns[1], type }] });
    await checkReplace();
    startLoad();
    await flush();
    expect(getImport().load).toMatchObject({ status: 'failed', cause: 'table-changed', cleared: 'no' });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('blocks replacement when database writes are disabled after the check', async () => {
    await checkReplace();
    mock(isDatabaseWritable).mockReturnValue(false);
    startLoad();
    await flush();
    expect(getImport().load).toMatchObject({ status: 'failed', cause: 'table-changed', cleared: 'no' });
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('never starts a replace with zero valid rows, even in skip mode', async () => {
    await addFiles([testFile('bad.csv', 'VAL\nbad\n')]);
    await pickTable(LOG_TABLE);
    setWriteMode('replace');
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 0, left: 1 });
    startLoad();
    await flush();
    expect(getImport().load).toBeUndefined();
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('refreshes a changed schema on return even when the table ID is unchanged', async () => {
    await checkReplace();
    const sChanged = { ...LOG_SCHEMA, columns: [LOG_SCHEMA.columns[1], { ...LOG_SCHEMA.columns[2], type: 'VARCHAR(2)' }] };
    mock(readSchema).mockResolvedValue(sChanged);
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-changed');
    await backFromLoad();
    expect(getImport().schema).toBe(sChanged);
    expect(loadColumns(getImport()).find(({ name }) => name === 'LINE')?.size).toBe(2);
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it.each([{ skipRows: -1 }, { separator: '"' }])('rereads JSON after removing the last CSV while %j is invalid', async (aChange) => {
    await addFiles([testFile('a.JSONL', '{"n":{"value":2}}\n'), testFile('b.csv', 'n\n1\n')]);
    setReading(aChange);
    setReading({ flattenJson: true });
    expect(getImport().sample).toEqual([['{"value":2}']]);
    expect(getImport().files.map(({ status }) => status)).toEqual(['reading', 'reading']);
    removeFile(getImport().files[1].id);
    await waitForFiles();
    expect(getImport().files[0].columns).toEqual(['n.value']);
    expect(getImport().sample).toEqual([['2']]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['2']]);
});

it('keeps the preview while CSV settings are invalid and resumes after correction', async () => {
    await addFiles([testFile('data.csv', 'a,b\n1,2\n')]);
    setReading({ skipRows: -1 });
    await addFiles([testFile('more.CSV', 'a,b\n3,4\n')]);
    expect(getImport().files.map(({ status }) => status)).toEqual(['reading', 'reading']);
    expect(getImport().sample).toEqual([['1', '2']]);
    setReading({ skipRows: 0 });
    await waitForFiles();
    expect(getImport().files.map(({ rows }) => rows)).toEqual([1, 1]);
});

it('only keeps a completed CSV view for a draft that still reads from line one', async () => {
    await addFiles([testFile('data.csv', 'a,b\n1,2\n3,4\n')]);
    setSkipRowsInput('bad');
    setSkipRowsInput('-2');
    expect(readingError(getImport())).toBeDefined();
    expect(getImport().files[0].status).toBe('ready');
    setSkipRowsInput('1');
    await waitForFiles();
    setSkipRowsInput('bad');
    expect(getImport().files[0].status).toBe('reading');
    setSkipRowsInput('0');
    await waitForFiles();
    expect(getImport().sample).toEqual([['1', '2'], ['3', '4']]);
});

it('keeps new-table edits on their sources when a schema arrives between the new preview and the end of scanning', async () => {
    const sFiles = ['a.csv', 'b.csv', 'c.csv'].map((path) => stageSourceOf({ stage: 'SYS.PLC', path, size: 8, modified: 1 }));
    let sWait = Promise.resolve();
    mock(readStageBytes).mockImplementation(async function* ({ path }) {
        // All three file heads are probed for encoding before the full scan starts.
        if (path === 'c.csv' && getImport().files[0].status === 'ready') await sWait;
        const data = new TextEncoder().encode(path === 'a.csv' ? 'A,B\n1,2\n' : 'B,A\n3,4\n');
        yield { data, end: data.length, size: data.length };
    });
    await addFiles(sFiles);
    let finishSchema!: (aSchema: typeof LOG_SCHEMA) => void;
    mock(readSchema).mockReturnValueOnce(new Promise((aResolve) => (finishSchema = aResolve)));
    const sSchema = pickTable(LOG_TABLE);
    setIsNew(true);
    setKind('LOG');
    const [a, b] = getImport().newTable.columns;
    setNewTable({ columns: [{ ...a, name: 'SOURCE_A' }, b] });
    let finishScan!: () => void;
    sWait = new Promise((aResolve) => (finishScan = aResolve));
    removeFile(getImport().files[0].id);
    await waitUntil(() => getImport().files[0].status === 'ready');
    expect(getImport().files[1].status).toBe('reading');
    finishSchema(LOG_SCHEMA);
    await sSchema;
    finishScan();
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['B', 'A']);
    expect(getImport().newTable.columns.map(({ name }) => name)).toEqual(['B', 'SOURCE_A']);
});

it('follows literal JSON dots and backslashes both ways without moving assignments to nested values', async () => {
    await addFiles([testFile('a.jsonl', JSON.stringify({ 'a.b': 10, a: { b: 99 }, 'c\\d': 'x' }))]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    mapColumn(2, 'LINE');
    setKind('LOG');
    const [a, b, c] = getImport().newTable.columns;
    setNewTable({ columns: [{ ...a, name: 'LITERAL' }, b, { ...c, name: 'SLASH' }] });
    setReading({ flattenJson: true });
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['a\\.b', 'a.b', 'c\\\\d']);
    expect(getImport().mapping).toEqual(['VAL', '', 'LINE']);
    expect(getImport().newTable.columns[0].name).toBe('LITERAL');
    expect(getImport().newTable.columns[2].name).toBe('SLASH');
    setReading({ flattenJson: false });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['VAL', '', 'LINE']);
    expect(getImport().newTable.columns.map(({ name }) => name)).toEqual(['LITERAL', 'A', 'SLASH']);
    setReading({ flattenJson: true });
    await waitForFiles();
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['10', 'x']]);
});

it('drops a nested assignment when unflattening leaves a literal key of the same spelling', async () => {
    setReading({ flattenJson: true });
    await addFiles([testFile('a.jsonl', '{"a":{"b":99},"a.b":10}\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, 'VAL');
    setKind('LOG');
    const [a, b] = getImport().newTable.columns;
    setNewTable({ columns: [{ ...a, name: 'NESTED' }, b] });
    setReading({ flattenJson: false });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['', '']);
    expect(getImport().newTable.columns.map(({ name }) => name)).not.toContain('NESTED');
});

it('does not auto-match a lost nested path to a quoted target via a different literal key', async () => {
    setReading({ flattenJson: true });
    await addFiles([testFile('a.jsonl', '{"a":{"b":99},"a.b":10}\n')]);
    mock(readSchema).mockResolvedValueOnce({ ...LOG_SCHEMA, columns: [{ ...LOG_SCHEMA.columns[1], name: 'a.b' }] });
    await pickTable(LOG_TABLE);
    expect(getImport().mapping).toEqual(['a.b', '']);
    setReading({ flattenJson: false });
    await waitForFiles();
    expect(getImport().mapping).toEqual(['', '']);
    setReading({ nullValuesText: 'NA' });
    expect(getImport().mapping).toEqual(['', '']);
});

it('leaves a retained primary key in charge when a different key is suggested for a new header', async () => {
    await addFiles([testFile('a.csv', 'A,B\nID,B\n1,2\n')]);
    setIsNew(true);
    setKind('LOOKUP');
    setNewTable(withRole(getImport().newTable, 1, 'key'));
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().newTable.columns.map(({ role }) => role)).toEqual(['data', 'key']);
    expect(newTableSql(getImport().newTable).match(/PRIMARY KEY/g)).toHaveLength(1);
});

it('keeps a distance axis instead of adding a suggested time axis alongside it', async () => {
    await addFiles([testFile('a.csv', 'OLD,D,NAME,VAL\nTIME,D,NAME,VAL\n2026-12-22,1,x,2\n')]);
    setIsNew(true);
    setNewTable(withRole(getImport().newTable, 1, 'distance'));
    setReading({ skipRows: 1 });
    await waitForFiles();
    expect(getImport().newTable.columns.slice(0, 2).map(({ role }) => role)).toEqual(['data', 'distance']);
});

it('keeps a manual type and size when NULL settings make the same type automatic and back again', async () => {
    await addFiles([testFile('a.csv', 'VALUE\n1\n2\n')]);
    setIsNew(true);
    setKind('LOG');
    const sEdited = { ...getImport().newTable.columns[0], type: 'VARCHAR', size: 317 };
    setNewTable({ columns: [sEdited] });
    setReading({ nullValuesText: '1,2' });
    expect(getImport().columns[0].type).toBe('VARCHAR');
    setReading({ nullValuesText: '' });
    expect(getImport().columns[0].type).toBe('LONG');
    expect(getImport().newTable.columns).toEqual([sEdited]);
    resetColumns();
    expect(getImport().newTable.columns[0].type).toBe('LONG');
    setReading({ nullValuesText: '1,2' });
    expect(getImport().newTable.columns[0].type).toBe('VARCHAR');
});

it('keeps UTF-16 detection when the first read restarts to skip a line', async () => {
    const sRead = addFiles([testFile('a.tsv', Buffer.from('\ufeffnote\nA\tB\n1\t2\n', 'utf16le'))]);
    setReading({ skipRows: 1 });
    await sRead;
    await waitForFiles();
    expect(getImport().options).toMatchObject({ separator: '\t', encoding: 'utf-16le' });
    expect(getImport().sample).toEqual([['1', '2']]);
    setReading({ encoding: 'utf-8', skipRows: 0 });
    await waitForFiles();
    expect(getImport().options.encoding).toBe('utf-8');
});

it('ignores an older table list even if it would drop the current table', async () => {
    await addFiles([testFile('a.csv', 'VAL\n1\n')]);
    await pickTable(LOG_TABLE);
    let finish!: (aTables: CatalogTable[]) => void;
    mock(listCatalogTables).mockReturnValueOnce(new Promise((aResolve) => (finish = aResolve)));
    retryTables();
    retryTables();
    await waitUntil(() => getImport().tables.status === 'ok');
    finish([]);
    await flush();
    expect(getImport().tables.list).toContain(LOG_TABLE);
    expect(getImport().schema).toBe(LOG_SCHEMA);
});

it.each([true, false])('restores the existing schema after checking a new table (schema arrived %s)', async (aArrived) => {
    await addFiles([testFile('a.csv', 'VAL\n1\n')]);
    let finish!: (aSchema: typeof LOG_SCHEMA) => void;
    mock(readSchema).mockReturnValueOnce(new Promise((aResolve) => (finish = aResolve)));
    const sFirst = pickTable(LOG_TABLE);
    setIsNew(true);
    setKind('LOG');
    await checkRows();
    if (aArrived) {
        finish(LOG_SCHEMA);
        await sFirst;
        expect(getImport().schema).toBe(LOG_SCHEMA);
    }
    goToStep(1);
    setIsNew(false);
    await flush();
    expect(getImport().schema).toBe(LOG_SCHEMA);
    expect(getImport().mapping).toEqual(['VAL']);
    if (!aArrived) {
        finish(TAG_SCHEMA);
        await sFirst;
        expect(getImport().schema).toBe(LOG_SCHEMA);
    }
});

it('respects skipping the last mapped column during type inference until reset', async () => {
    await addFiles([testFile('a.csv', 'VAL\nNA\n1\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(0, '');
    setReading({ nullValuesText: 'NA' });
    expect(getImport().mapping).toEqual(['']);
    resetColumns();
    expect(getImport().mapping).toEqual(['VAL']);
});

it('keeps definite non-ASCII UTF-8 encoding when a later EUC-KR file is added', async () => {
    await addFiles([testFile('first.csv', 'VAL,LINE,NOTE\n1,OK,first\n2,경기,second\n')]);
    await pickTable(LOG_TABLE);
    expect(getImport().options.encoding).toBe('utf-8');
    const sEucKrJson = testFile(
        'second.jsonl',
        new Uint8Array([
            ...new TextEncoder().encode('{"VAL":3,"LINE":"'),
            0xb0,
            0xa1,
            ...new TextEncoder().encode('","NOTE":"'),
            0xb0,
            0xa1,
            ...new TextEncoder().encode('"}\n'),
        ]),
    );
    await addFiles([sEucKrJson]);
    expect(getImport().options.encoding).toBe('utf-8');
    expect(getImport().files[1].encoding).toBe('euc-kr');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.map(([, rows]) => rows)).toEqual([
        [
            ['1', 'OK'],
            ['2', '경기'],
        ],
        [['3', '가']],
    ]);
});

it('keeps an explicitly skipped column after returning from a table-check failure on the same table', async () => {
    await addFiles([testFile('a.csv', 'VAL,LINE\n1,private\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(1, '');
    expect(getImport().mapping).toEqual(['VAL', '']);
    setWriteMode('replace');
    await checkRows();
    mock(readSchema).mockRejectedValueOnce(new Error('timeout'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-check');
    await backFromLoad();
    expect(getImport().schema).toBe(LOG_SCHEMA);
    expect(getImport().mapping).toEqual(['VAL', '']);
    setWriteMode('append');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1']]);
});

it('does not let a late backFromLoad schema response clear a completed new-table check', async () => {
    await addFiles([testFile('a.csv', 'VAL\n1\n')]);
    setIsNew(true);
    setKind('LOG');
    setNewTable({ name: 'EVENTS' });
    await checkRows();
    mock(insertRows).mockRejectedValueOnce(new StatementError('bad row'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');

    let finishSchema!: (aSchema: typeof LOG_SCHEMA) => void;
    mock(readSchema).mockReturnValueOnce(new Promise((aResolve) => (finishSchema = aResolve)));
    const sBack = backFromLoad();
    await waitUntil(() => mock(readSchema).mock.calls.length === 1);

    setIsNew(true);
    setKind('LOG');
    setNewTable({ name: 'FRESH' });
    await checkRows();
    expect(getImport().step).toBe(2);
    expect(getImport().check).toMatchObject({ status: 'done', ok: 1 });

    finishSchema(LOG_SCHEMA);
    await sBack;
    expect(getImport().step).toBe(2);
    expect(getImport().isNew).toBe(true);
    expect(getImport().check).toMatchObject({ status: 'done', ok: 1 });
});

it('uses the recorded job file format when importAgain receives a different file format', async () => {
    const sJob: ImportJob = {
        id: 'j1',
        status: 'completed',
        database: LOG_TABLE.database,
        user: LOG_TABLE.user,
        table: LOG_TABLE.name,
        files: [{ name: 'events.jsonl', size: 30, rows: 1, saved: 1, left: 0, refused: 0, unknown: 0 }],
        bytes: 30,
        rows: 1,
        saved: 1,
        left: 0,
        refused: 0,
        unknown: 0,
        createdAt: 1,
        updatedAt: 2,
        finishedAt: 2,
        spec: {
            version: 1,
            options: {
                separator: ',',
                header: true,
                encoding: 'utf-8',
                skipRows: 0,
                flattenJson: true,
                timeFormat: 'iso',
                customTimePattern: '',
                timeZone: 'UTC',
                nullValuesText: '',
            },
            columns: ['a.b', 'a\\.b'],
            mapping: { 'a\\.b': 'VAL' },
            errorPolicy: 'skip',
            writeMode: 'append',
        },
    };
    importAgain(sJob);
    await addFiles([testFile('replacement.csv', 'a.b,a\\.b\n11,88\n')]);
    await waitUntil(() => getImport().schema === LOG_SCHEMA && getImport().mapping.includes('VAL'));
    expect(getImport().mapping).toEqual(['VAL', '']);
});

it('keeps UTF-8 Korean after 256 KiB of ASCII intact when an EUC-KR file is added later', async () => {
    const sPadding = '1,OK,012345678901234567890123\n'.repeat(9_000); // > 256 KiB of pure ASCII
    await addFiles([testFile('city.csv', `VAL,LINE,NOTE\n${sPadding}2,경기,second\n`)]);
    await pickTable(LOG_TABLE);
    const sEucKrJson = testFile(
        'ga.jsonl',
        new Uint8Array([
            ...new TextEncoder().encode('{"VAL":3,"LINE":"Busan","NOTE":"'),
            0xb0,
            0xa1,
            ...new TextEncoder().encode('"}\n'),
        ]),
    );
    await addFiles([sEucKrJson]);
    expect(getImport().options.encoding).toBe('utf-8');
    expect(getImport().files[0].encoding ?? getImport().options.encoding).toBe('utf-8');
    expect(getImport().files[1].encoding).toBe('euc-kr');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    const sRows = mock(insertRows).mock.calls.flatMap(([, rows]) => rows);
    expect(sRows[9_000]).toEqual(['2', '경기']);
    expect(sRows[9_001]).toEqual(['3', 'Busan']);
});

it('keeps an ASCII CSV readable when a UTF-16LE file is added to the batch', async () => {
    await addFiles([testFile('ascii.csv', 'VAL,LINE\n1,one\n2,two\n')]);
    await addFiles([testFile('wide.csv', Buffer.from('\ufeffVAL,LINE\n3,three\n', 'utf16le'))]);
    expect(getImport().files.map(({ status, rows }) => [status, rows])).toEqual([
        ['ready', 2],
        ['ready', 1],
    ]);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([
        ['1', 'one'],
        ['2', 'two'],
        ['3', 'three'],
    ]);
});

it('keeps an already-detected stage file encoding when adding another file encounters a probe failure', async () => {
    const sCsvBytes = new Uint8Array([
        ...new TextEncoder().encode('VAL,LINE\n1,'),
        0xb0,
        0xa1,
        0x0a,
    ]);
    const sJsonBytes = new TextEncoder().encode('{"VAL":2,"LINE":"OK"}\n');
    const sCsv = stageSourceOf({ stage: 'SYS.PLC', path: 'a.csv', size: sCsvBytes.length, modified: 1 });
    const sJson = stageSourceOf({ stage: 'SYS.PLC', path: 'b.jsonl', size: sJsonBytes.length, modified: 1 });
    mock(listStageEntries).mockResolvedValue({
        ok: true,
        data: {
            files: [
                { stage: 'SYS.PLC', path: 'a.csv', size: sCsvBytes.length, modified: 1 },
                { stage: 'SYS.PLC', path: 'b.jsonl', size: sJsonBytes.length, modified: 1 },
            ],
            isCut: false,
        },
    });
    let sCsvHeadCalls = 0;
    mock(readStageBytes).mockImplementation(async function* ({ path }, aPiece) {
        if (path === 'a.csv' && aPiece === 1 << 18) {
            sCsvHeadCalls++;
            if (sCsvHeadCalls === 2) throw new Error('Network Error');
        }
        const data = path === 'a.csv' ? sCsvBytes : sJsonBytes;
        yield { data, end: data.length, size: data.length };
    });
    await addFiles([sCsv]);
    await addFiles([sJson]);
    // Even if a subsequent skipRows re-probe fails transiently, the cached encoding survives.
    setReading({ skipRows: 0 });
    await waitForFiles();
    expect(sCsvHeadCalls).toBe(2);
    expect(getImport().files.map(({ status }) => status)).toEqual(['ready', 'ready']);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([
        ['1', '가'],
        ['2', 'OK'],
    ]);
});

it('keeps explicitly skipped columns and fixed values when schema loading fails on return and is retried', async () => {
    await addFiles([testFile('a.csv', 'VAL,LINE\n1,private\n')]);
    await pickTable(LOG_TABLE);
    mapColumn(1, '');
    setFixedValue('LINE', 'mask');
    setWriteMode('replace');
    await checkRows();
    mock(readSchema).mockRejectedValueOnce(new Error('timeout'));
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-check');

    mock(readSchema).mockRejectedValueOnce(new Error('schema retry failure'));
    await backFromLoad();
    expect(getImport().table).toEqual(LOG_TABLE);
    expect(getImport().schema).toBeUndefined();
    expect(getImport().schemaError).toBeDefined();

    await pickTable(LOG_TABLE);
    expect(getImport().schema).toBe(LOG_SCHEMA);
    expect(getImport().mapping).toEqual(['VAL', '']);
    expect(getImport().fixedValues).toEqual({ LINE: 'mask' });
});

it('aborts replace before clearing when the database becomes READ_ONLY while readSchema is in flight', async () => {
    await checkReplace();
    let sWritable = true;
    mock(isDatabaseWritable).mockImplementation(() => sWritable);
    mock(readSchema).mockImplementationOnce(async () => {
        sWritable = false;
        return LOG_SCHEMA;
    });
    startLoad();
    await waitUntil(() => getImport().load?.status === 'failed');
    expect(getImport().load?.cause).toBe('table-changed');
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
});

it('recovers EUC-KR Korean after 256 KiB of ASCII in a second CSV added after an EUC-KR file', async () => {
    const sFirst = testFile('a.csv', Buffer.from('VAL,LINE\n1,\xb0\xa1\n', 'latin1'));
    const sAsciiPrefix = '2,asciiOK\n'.repeat(30_000); // > 256 KiB of pure ASCII
    const sSecond = testFile('b.csv', Buffer.from(`VAL,LINE\n${sAsciiPrefix}3,\xb0\xa1\n`, 'latin1'));
    await addFiles([sFirst, sSecond]);
    expect(getImport().options.encoding).toBe('euc-kr');
    expect(getImport().files.map(({ status }) => status)).toEqual(['ready', 'ready']);
    await pickTable(LOG_TABLE);
    await checkRows();
    expect(getImport().check).toMatchObject({ ok: 30_002, left: 0 });
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    const sRows = mock(insertRows).mock.calls.flatMap(([, rows]) => rows);
    expect(sRows[0]).toEqual(['1', '가']);
    expect(sRows[30_001]).toEqual(['3', '가']);
});

it('recovers a second Stage EUC-KR file even when its initial encoding probe fails', async () => {
    const sFirstBytes = new Uint8Array([...new TextEncoder().encode('VAL,LINE\n1,'), 0xb0, 0xa1, 0x0a]);
    const sSecondBytes = new Uint8Array([...new TextEncoder().encode('VAL,LINE\n3,'), 0xb0, 0xa1, 0x0a]);
    const sFirst = stageSourceOf({ stage: 'SYS.PLC', path: 'a.csv', size: sFirstBytes.length, modified: 1 });
    const sSecond = stageSourceOf({ stage: 'SYS.PLC', path: 'b.csv', size: sSecondBytes.length, modified: 1 });
    mock(listStageEntries).mockResolvedValue({
        ok: true,
        data: {
            files: [
                { stage: 'SYS.PLC', path: 'a.csv', size: sFirstBytes.length, modified: 1 },
                { stage: 'SYS.PLC', path: 'b.csv', size: sSecondBytes.length, modified: 1 },
            ],
            isCut: false,
        },
    });
    let sSecondProbeCalls = 0;
    mock(readStageBytes).mockImplementation(async function* ({ path }, aPiece) {
        if (path === 'b.csv' && aPiece === 1 << 18) {
            sSecondProbeCalls++;
            if (sSecondProbeCalls === 1) throw new Error('Network Error');
        }
        const data = path === 'a.csv' ? sFirstBytes : sSecondBytes;
        yield { data, end: data.length, size: data.length };
    });
    await addFiles([sFirst, sSecond]);
    expect(sSecondProbeCalls).toBe(1);
    expect(getImport().files.map(({ status }) => status)).toEqual(['ready', 'ready']);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([
        ['1', '가'],
        ['3', '가'],
    ]);
});

it('keeps a ready CSV open for preview when re-selecting the same encoding during a paused skip-rows draft', async () => {
    await addFiles([testFile('a.csv', 'VAL,LINE\n1,one\n')]);
    setSkipRowsInput('100000');
    await addFiles([testFile('b.jsonl', Buffer.from('{"VAL":2,"LINE":"\xb0\xa1"}\n', 'latin1'))]);
    expect(getImport().files[0].status).toBe('ready');
    setReading({ encoding: 'utf-8' });
    expect(getImport().files[0].status).toBe('ready');
    expect(getImport().files[1].status).toBe('reading');
});

it('recovers EUC-KR when the first 256 KiB contains coincidental valid UTF-8 bytes or a split boundary byte', async () => {
    const sFirst = testFile('a.csv', Buffer.from('VAL,LINE\n1,\xb0\xa1\n', 'latin1'));
    // 청 (C3 BB) and 카 (C4 AB) are valid 2-byte UTF-8 sequences inside the first 256 KiB, followed by EUC-KR 가 (B0 A1) past 256 KiB.
    const sCoincidental = testFile(
        'b.csv',
        Buffer.from(`VAL,LINE\n2,\xc3\xbb\n${'2,asciiOK\n'.repeat(30_000)}3,\xb0\xa1\n`, 'latin1'),
    );
    await addFiles([sFirst, sCoincidental]);
    expect(getImport().options.encoding).toBe('euc-kr');
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    const sRows1 = mock(insertRows).mock.calls.flatMap(([, rows]) => rows);
    expect(sRows1[1]).toEqual(['2', '청']);
    expect(sRows1[30_002]).toEqual(['3', '가']);

    // 차 (C2 F7) split right across the 262,144-byte sample boundary (C2 at byte 262,143, F7 at byte 262,144).
    resetImport();
    mock(insertRows).mockClear();
    const sHeader = 'VAL,LINE\n';
    const sPrefix = '2,asciiOK\n'.repeat(Math.floor((262_143 - sHeader.length) / 10));
    const sPad = 'x'.repeat(262_143 - sHeader.length - sPrefix.length - 2);
    const sSplitBody = `${sHeader}${sPrefix}2,${sPad}\xc2\xf7\n`;
    expect(Buffer.from(sSplitBody, 'latin1').indexOf(0xc2)).toBe(262_143);
    await addFiles([sFirst, testFile('split.csv', Buffer.from(sSplitBody, 'latin1'))]);
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    const sRows2 = mock(insertRows).mock.calls.flatMap(([, rows]) => rows);
    expect(sRows2[sRows2.length - 1][1]).toBe(`${sPad}차`);
});

it('cancels an in-flight auto-detection when the user chooses an encoding manually during reading', async () => {
    const sCsvBytes = new Uint8Array([...new TextEncoder().encode('VAL,LINE\n1,'), 0xb0, 0xa1, 0x0a]);
    const sStageCsv = stageSourceOf({ stage: 'SYS.PLC', path: 'a.csv', size: sCsvBytes.length, modified: 1 });
    mock(listStageEntries).mockResolvedValue({
        ok: true,
        data: { files: [{ stage: 'SYS.PLC', path: 'a.csv', size: sCsvBytes.length, modified: 1 }], isCut: false },
    });
    let releaseFirstProbe!: () => void;
    let sProbeCount = 0;
    mock(readStageBytes).mockImplementation(async function* (_aFile, aPiece) {
        if (aPiece === 1 << 18 && ++sProbeCount === 1) {
            await new Promise<void>((aResolve) => (releaseFirstProbe = aResolve));
        }
        yield { data: sCsvBytes, end: sCsvBytes.length, size: sCsvBytes.length };
    });

    const sAdd = addFiles([sStageCsv]);
    await waitUntil(() => sProbeCount === 1);
    setReading({ encoding: 'euc-kr' });
    releaseFirstProbe();
    await sAdd;
    await waitForFiles();
    expect(getImport().options.encoding).toBe('euc-kr');
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([['1', '가']]);
});

it('cancels strict UTF-8 auto recovery when the user manually locks UTF-8 mid-scan', async () => {
    const sBody = Buffer.from(`VAL,LINE\n${'2,asciiOK\n'.repeat(30_000)}3,\xb0\xa1\n`, 'latin1');
    const sStageCsv = stageSourceOf({ stage: 'SYS.PLC', path: 'slow.csv', size: sBody.length, modified: 1 });
    mock(listStageEntries).mockResolvedValue({
        ok: true,
        data: { files: [{ stage: 'SYS.PLC', path: 'slow.csv', size: sBody.length, modified: 1 }], isCut: false },
    });
    let releaseFullScan!: () => void;
    let sFullCount = 0;
    mock(readStageBytes).mockImplementation(async function* (_aFile, aPiece) {
        if (aPiece !== 1 << 18 && ++sFullCount === 1) {
            await new Promise<void>((aResolve) => (releaseFullScan = aResolve));
        }
        for (let sAt = 0; sAt < sBody.length; sAt += aPiece) {
            const sEnd = Math.min(sAt + aPiece, sBody.length);
            yield { data: new Uint8Array(sBody.subarray(sAt, sEnd)), end: sEnd, size: sBody.length };
        }
    });

    const sAdd = addFiles([sStageCsv]);
    await waitUntil(() => sFullCount === 1);
    setReading({ encoding: 'utf-8' });
    releaseFullScan();
    await sAdd;
    await waitForFiles();
    expect(getImport().options.encoding).toBe('utf-8');
    expect(getImport().files[0].encoding).toBeUndefined();
});

it('records that no encoding was picked and re-detects per-file encodings on importAgain for mixed UTF-8 and EUC-KR files', async () => {
    const sAddJob = jest.spyOn(importJobs, 'addImportJob').mockResolvedValue(undefined);
    const sUpdateJob = jest.spyOn(importJobs, 'updateImportJob').mockResolvedValue(undefined);
    const sUtf8 = testFile('a.csv', 'VAL;LINE\n1;가\n');
    const sEucKr = testFile('b.csv', new Uint8Array([...new TextEncoder().encode('VAL;LINE\n2;'), 0xb0, 0xa1, 0x0a]));

    await addFiles([sUtf8, sEucKr]);
    await waitForFiles();
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([
        ['1', '가'],
        ['2', '가'],
    ]);
    const sRecorded = sAddJob.mock.calls[0]?.[0];
    expect(sRecorded).toBeDefined();
    expect((sRecorded.spec as { picked?: { encoding?: boolean } }).picked?.encoding).toBeFalsy();

    mock(insertRows).mockClear();
    expect(importAgain(sRecorded)).toBe(true);
    await addFiles([
        testFile('a.csv', 'VAL;LINE\n1;가\n'),
        testFile('b.csv', new Uint8Array([...new TextEncoder().encode('VAL;LINE\n2;'), 0xb0, 0xa1, 0x0a])),
    ]);
    await waitUntil(() => getImport().schema === LOG_SCHEMA && getImport().files.every(({ status }) => status === 'ready'));
    expect(getImport().options.separator).toBe(';');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([
        ['1', '가'],
        ['2', '가'],
    ]);
    sAddJob.mockRestore();
    sUpdateJob.mockRestore();
});

it('preserves manual encoding choice across importAgain without overriding it by auto-detection', async () => {
    const sAddJob = jest.spyOn(importJobs, 'addImportJob').mockResolvedValue(undefined);
    const sUpdateJob = jest.spyOn(importJobs, 'updateImportJob').mockResolvedValue(undefined);
    const sFile = testFile('manual.csv', new Uint8Array([...new TextEncoder().encode('VAL,LINE\n1,'), 0xc3, 0xbb, 0x0a])); // EUC-KR 청 / UTF-8 û

    await addFiles([sFile]);
    await waitForFiles();
    setReading({ encoding: 'euc-kr' });
    await waitForFiles();
    await pickTable(LOG_TABLE);
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([['1', '청']]);
    const sRecorded = sAddJob.mock.calls[0]?.[0];
    expect((sRecorded.spec as { autoEncoding?: boolean }).autoEncoding).toBeUndefined();

    mock(insertRows).mockClear();
    expect(importAgain(sRecorded)).toBe(true);
    await addFiles([testFile('manual.csv', new Uint8Array([...new TextEncoder().encode('VAL,LINE\n1,'), 0xc3, 0xbb, 0x0a]))]);
    await waitUntil(() => getImport().schema === LOG_SCHEMA && getImport().files.every(({ status }) => status === 'ready'));
    expect(getImport().options.encoding).toBe('euc-kr');
    await checkRows();
    startLoad();
    await waitUntil(() => getImport().load?.status === 'done');
    expect(mock(insertRows).mock.calls.flatMap(([, rows]) => rows)).toEqual([['1', '청']]);
    sAddJob.mockRestore();
    sUpdateJob.mockRestore();
});

it('records distinct job status and spec.cleared/cause for clear refused, clear unanswered, and cleared-then-refused replace loads', async () => {
    const sRecorded: ImportJob[] = [];
    const sAddJob = jest.spyOn(importJobs, 'addImportJob').mockImplementation(async (aJob) => {
        sRecorded.push(aJob);
        return undefined;
    });
    const sUpdateJob = jest.spyOn(importJobs, 'updateImportJob').mockImplementation(async (aJob) => {
        sRecorded.push(aJob);
        return undefined;
    });

    const runReplace = async () => {
        sRecorded.length = 0;
        resetImport();
        await addFiles([testFile('rep.csv', 'VAL\n1\n')]);
        await waitForFiles();
        await pickTable(LOG_TABLE);
        setWriteMode('replace');
        await checkRows();
        startLoad();
        await waitUntil(() => getImport().load?.status === 'failed');
        await flush();
        return sRecorded[sRecorded.length - 1];
    };

    // 1) Clear refused
    mock(runStatement).mockRejectedValueOnce(new StatementError('permission denied'));
    const sRefused = await runReplace();
    expect(sRefused.status).toBe('failed');
    expect(sRefused.spec).toMatchObject({ writeMode: 'replace', cleared: 'no', cause: 'clear' });

    // 2) Clear unanswered
    mock(runStatement).mockRejectedValueOnce(new NoAnswerError());
    const sUnknown = await runReplace();
    expect(sUnknown.status).toBe('review');
    expect(sUnknown.spec).toMatchObject({ writeMode: 'replace', cleared: 'unknown', cause: 'clear' });

    // 3) Clear succeeded, then request-level insert error (unasked)
    mock(runStatement).mockResolvedValueOnce({});
    mock(insertRows).mockRejectedValueOnce(new StatementError('insert rejected'));
    const sClearedUnasked = await runReplace();
    expect(sClearedUnasked.status).toBe('failed');
    expect(sClearedUnasked.spec).toMatchObject({ writeMode: 'replace', cleared: 'yes', cause: 'unasked' });

    // 4) Clear succeeded, then server refused every row in the first batch (refused)
    mock(runStatement).mockResolvedValueOnce({});
    mock(insertRows).mockResolvedValueOnce([[0, 'constraint violated']]);
    const sClearedRefused = await runReplace();
    expect(sClearedRefused.status).toBe('failed');
    expect(sClearedRefused.spec).toMatchObject({ writeMode: 'replace', cleared: 'yes', cause: 'refused' });

    sAddJob.mockRestore();
    sUpdateJob.mockRestore();
});

it('reads a TXT as what it holds: JSON records, or text cut by a separator', async () => {
    await addFiles([testFile('a.txt', '{"at":"2026-12-28 10:00:00","v":1}\n{"at":"2026-12-28 10:01:00","v":2}\n'), testFile('b.txt', '[{"at":"2026-12-28 10:02:00","v":3}]')]);
    await waitForFiles();
    expect(getImport().columns.map(({ name }) => name)).toEqual(['at', 'v']);
    expect(getImport().files.map(({ rows, holdsJson }) => [rows, holdsJson])).toEqual([[2, true], [1, true]]);
    expect(getImport().sample[1]).toEqual(['2026-12-28 10:01:00', '2']);
    resetImport();
    await addFiles([testFile('c.txt', 'at;v\n2026-12-28 10:00:00;1\n')]);
    await waitForFiles();
    expect(getImport().files[0].holdsJson).toBe(false);
    expect(getImport().options.separator).toBe(';');
    expect(getImport().columns.map(({ name }) => name)).toEqual(['at', 'v']);
});
