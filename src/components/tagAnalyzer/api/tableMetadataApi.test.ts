import request from '@/api/core';
import { getTableList } from '@/api/repository/api';
import { resetCurrentDatabase, setCurrentDatabase } from '@/utils/currentDatabaseState';
import { TableMetadataLocalError, TableListLocalError, tableMetadataApi } from './tableMetadataApi';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/api/repository/api', () => ({
    getTableList: jest.fn(),
}));
jest.mock('@/api/repository/currentDatabase', () => ({
    ensureCurrentDatabase: jest.fn().mockResolvedValue(undefined),
}));

const mockedRequest = request as unknown as jest.Mock;
const mockedGetTableList = getTableList as jest.MockedFunction<
    typeof getTableList
>;

describe('tableMetadataApi.fetchTableNames', () => {
    beforeEach(() => {
        mockedGetTableList.mockReset();
    });

    it('marks missing and malformed table responses while preserving server reasons', async () => {
        mockedGetTableList.mockResolvedValueOnce({ success: false } as never)
            .mockResolvedValueOnce({ success: true, data: {} } as never)
            .mockResolvedValueOnce({ success: false, reason: 'Failed to fetch table names.' } as never);
        await expect(tableMetadataApi.fetchTableNames()).rejects.toMatchObject({ key: 'table-list-failed', message: 'Failed to fetch table names.' });
        await expect(tableMetadataApi.fetchTableNames()).rejects.toBeInstanceOf(TableListLocalError);
        try { await tableMetadataApi.fetchTableNames(); throw new Error('expected rejection'); }
        catch (error) { expect(error).not.toBeInstanceOf(TableListLocalError); expect((error as Error).message).toBe('Failed to fetch table names.'); }
    });

    it('retains database-qualified tag tables from the repository list', async () => {
        mockedGetTableList.mockResolvedValue({
            success: true,
            data: {
                columns: [
                    'DB_NAME',
                    'USER_NAME',
                    'TABLE_NAME',
                    'TABLE_TYPE',
                ],
                rows: [
                    ['FACTORY_A', 'USER_A', 'TAG', 6],
                    ['FACTORY_B', 'USER_B', 'TAG', 6],
                    ['FACTORY_B', 'USER_B', 'LOG_DATA', 0],
                ],
            },
        } as unknown as Awaited<ReturnType<typeof getTableList>>);

        await expect(tableMetadataApi.fetchTableNames()).resolves.toEqual([
            'FACTORY_A.USER_A.TAG',
            'FACTORY_B.USER_B.TAG',
        ]);
    });
});

describe('tableMetadataApi.fetchTableColumns', () => {
    beforeEach(() => {
        resetCurrentDatabase();
        mockedRequest.mockReset();
        mockedRequest.mockResolvedValue({
            success: true,
            data: { rows: [['TIME', 6, 0]], columns: [] },
        });
    });

    afterEach(() => resetCurrentDatabase());

    it('distinguishes app-generated column errors from the same server reason', async () => {
        mockedRequest.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true, data: {} })
            .mockResolvedValueOnce({ success: false, reason: 'Table columns request failed.' });
        await expect(tableMetadataApi.fetchTableColumns('SYS.TAG')).rejects.toMatchObject({ key: 'columns-failed' });
        await expect(tableMetadataApi.fetchTableColumns('SYS.TAG')).rejects.toBeInstanceOf(TableMetadataLocalError);
        try { await tableMetadataApi.fetchTableColumns('SYS.TAG'); throw new Error('expected rejection'); }
        catch (error) { expect(error).not.toBeInstanceOf(TableMetadataLocalError); expect((error as Error).message).toBe('Table columns request failed.'); }
    });

    it.each(['MACHBASEDB.SYS.TAG', 'machbasedb.SYS.TAG', 'SYS.TAG', 'TAG'])('uses the current database id for the legacy table %s', async (tableName) => {
        await tableMetadataApi.fetchTableColumns(tableName);

        const sql = decodeURIComponent(mockedRequest.mock.calls[0][0].url);
        expect(sql).toContain('AND SYSTEM_COLUMNS.DATABASE_ID = -1');
        expect(sql).not.toContain('V$STORAGE_MOUNT_DATABASES');
    });

    it('looks up a mounted backup on a legacy server', async () => {
        await tableMetadataApi.fetchTableColumns('BACKUP.SYS.TAG');

        const sql = decodeURIComponent(mockedRequest.mock.calls[0][0].url);
        expect(sql).toContain("AND SYSTEM_COLUMNS.DATABASE_ID = (SELECT BACKUP_TBSID FROM V$STORAGE_MOUNT_DATABASES WHERE MOUNTDB = 'BACKUP')");
        expect(sql).not.toContain('V$DATABASES');
    });

    it.each(['FACTORY_A.SYS.TAG', 'factory_a.SYS.TAG', 'SYS.TAG', 'TAG'])('uses the resolved current database id for %s on a logical-database server', async (tableName) => {
        setCurrentDatabase({ id: '7', name: 'FACTORY_A' });
        await tableMetadataApi.fetchTableColumns(tableName);

        const sql = decodeURIComponent(mockedRequest.mock.calls[0][0].url);
        expect(sql).toContain('AND SYSTEM_COLUMNS.DATABASE_ID = 7');
        expect(sql).not.toContain('V$DATABASES');
        expect(sql).not.toContain('V$STORAGE_MOUNT_DATABASES');
    });

    it.each(['FACTORY_B', 'MACHBASEDB'])('looks up another logical database %s rather than using the current id', async (databaseName) => {
        setCurrentDatabase({ id: '7', name: 'FACTORY_A' });
        await tableMetadataApi.fetchTableColumns(`${databaseName}.SYS.TAG`);

        const sql = decodeURIComponent(mockedRequest.mock.calls[0][0].url);
        expect(sql).toContain(`AND SYSTEM_COLUMNS.DATABASE_ID = (SELECT DATABASE_ID FROM V$DATABASES WHERE NAME = '${databaseName}')`);
        expect(sql).not.toContain('V$STORAGE_MOUNT_DATABASES');
    });
});

describe('tableMetadataApi query text', () => {
    const requestedSql = (call: number) => decodeURIComponent(String(mockedRequest.mock.calls[call][0].url).replace('/api/query?q=', ''));

    beforeEach(() => {
        resetCurrentDatabase();
        mockedRequest.mockReset();
        mockedRequest.mockResolvedValue({ success: true, data: { rows: [], columns: [] } });
    });

    afterEach(() => resetCurrentDatabase());

    it('searches tags with `_` and `%` taken literally', async () => {
        await tableMetadataApi.fetchTags('MACHBASEDB.SYS.TAG', 'NAME', 'p_0', 1, 10);
        expect(requestedSql(0)).toBe(String.raw`SELECT NAME
FROM MACHBASEDB.SYS._TAG_META
WHERE NAME LIKE ('%p' || RTRIM('\\ ') || '_0%')
ORDER BY NAME
LIMIT 0, 10`);

        await tableMetadataApi.fetchTags('MACHBASEDB.SYS.TAG', 'NAME', '100%', 1, 10);
        expect(requestedSql(2)).toContain(String.raw`WHERE NAME LIKE ('%100' || RTRIM('\\ ') || '%%')`);
    });

    it('quotes a non-plain table and tag column', async () => {
        await tableMetadataApi.fetchTags('MACHBASEDB.SYS.Q-1545', 'tag name', "o'brien", 1, 10);
        expect(requestedSql(0)).toContain('FROM MACHBASEDB.SYS."_Q-1545_META"');
        expect(requestedSql(0)).toContain(`WHERE "tag name" LIKE '%o''brien%'`);
    });

    it('looks columns up by the raw names', async () => {
        await tableMetadataApi.fetchTableColumns("MACHBASEDB.o'brien.Q-1545");
        expect(requestedSql(0)).toContain("AND SYSTEM_USERS.NAME = UPPER('o''brien')");
        expect(requestedSql(0)).toContain("AND SYSTEM_TABLES.NAME = 'Q-1545'");
    });
});

test('tag search keeps server reasons distinct from local malformed responses', async () => {
    mockedRequest.mockReset();
    mockedRequest.mockResolvedValue({ success: true, data: {} });
    await expect(tableMetadataApi.fetchTags('SYS.TAG', 'NAME', '', 1, 10)).rejects.toMatchObject({ key: 'tag-search-malformed' });
    mockedRequest.mockResolvedValue({ success: false, reason: 'Tag search response was unsuccessful.' });
    try { await tableMetadataApi.fetchTags('SYS.TAG', 'NAME', '', 1, 10); throw new Error('expected rejection'); }
    catch (error) {
        expect(error).not.toBeInstanceOf(TableMetadataLocalError);
        expect((error as Error).message).toBe('Tag search response was unsuccessful.');
    }
    const urls = mockedRequest.mock.calls.map(([arg]) => decodeURIComponent(arg.url));
    expect(urls.every(url => url.includes('SYS._TAG_META'))).toBe(true);
});

test('evicts each failed rollup request and keeps identical server text external', async () => {
    mockedRequest.mockReset()
        .mockResolvedValueOnce({ success: false })
        .mockResolvedValueOnce({ success: false, reason: 'Rollup metadata request failed.' })
        .mockResolvedValueOnce({ success: true, data: { rows: [['bad']] } })
        .mockResolvedValueOnce({ success: true, data: { rows: [] } });
    await expect(tableMetadataApi.fetchRollupMetadata()).rejects.toMatchObject({ key: 'rollup-failed' });
    const server = await tableMetadataApi.fetchRollupMetadata().catch(error => error);
    expect(server).not.toBeInstanceOf(TableMetadataLocalError);
    expect(server.message).toBe('Rollup metadata request failed.');
    await expect(tableMetadataApi.fetchRollupMetadata()).rejects.toMatchObject({ key: 'rollup-malformed' });
    await expect(tableMetadataApi.fetchRollupMetadata()).resolves.toEqual({});
    await expect(tableMetadataApi.fetchRollupMetadata()).resolves.toEqual({});
    expect(mockedRequest).toHaveBeenCalledTimes(4);
});
