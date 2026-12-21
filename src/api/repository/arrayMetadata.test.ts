import { fetchTqlWithoutConsole } from './database';
import { fetchArrayColumnMetadata } from './arrayMetadata';

jest.mock('./database', () => ({ fetchTqlWithoutConsole: jest.fn() }));
const fetchTql = jest.mocked(fetchTqlWithoutConsole);
const params = { dbName: 'DB', userName: 'SYS', tableName: 'TAG', valueColumn: 'VALUE' };

test('marks local ARRAY metadata failures without changing identical server text or query names', async () => {
    const message = 'Unable to read ARRAY metadata.';
    fetchTql.mockResolvedValueOnce({ svrState: false, svrReason: '' } as never)
        .mockResolvedValueOnce({ svrState: false, svrReason: message } as never);
    const local = await fetchArrayColumnMetadata(params).catch(error => error);
    const server = await fetchArrayColumnMetadata(params).catch(error => error);
    expect(local).toMatchObject({ message, localKey: 'array-metadata-failed' });
    expect(server.message).toBe(message);
    expect(server.localKey).toBeUndefined();
    expect(fetchTql.mock.calls[0][0]).toContain("UPPER('TAG')");
    expect(fetchTql.mock.calls[0][0]).toContain("UPPER('VALUE')");
});

test.each([
    [[], 'array-metadata-missing'],
    [[[165, 0, null, null]], 'array-metadata-invalid'],
    [[[169, 3, null, null]], 'array-metadata-decimal'],
])('marks malformed ARRAY metadata locally', async (rows, key) => {
    fetchTql.mockResolvedValueOnce({ svrState: true, svrData: { rows } } as never);
    const error = await fetchArrayColumnMetadata(params).catch(error => error);
    expect(error.localKey).toBe(key);
});
