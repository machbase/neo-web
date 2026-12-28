import request from '../core';
import { countTags, type CatalogTable } from './catalog';
import { NoAnswerError } from './sysTable';

jest.mock('../core', () => ({ __esModule: true, default: jest.fn() }));
const mockRequest = request as unknown as jest.Mock;

const TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true };
const failure = () => countTags(TABLE).then(() => undefined, (aError) => aError);

// what the request layer hands over: the error itself, or the response of a failed one
it.each([
    ['a dropped connection', Object.assign(new Error('Network Error'), { isAxiosError: true })],
    ['a page put up in front of the server', { status: 502, data: '<html>Bad gateway</html>' }],
])('tells %s apart from a refusal', async (_name, aResponse) => {
    mockRequest.mockResolvedValueOnce(aResponse);
    expect(await failure()).toBeInstanceOf(NoAnswerError);
});

it("keeps the server's own reason", async () => {
    mockRequest.mockResolvedValueOnce({ status: 500, data: { success: false, reason: 'out of memory' } });
    const sError = await failure();
    expect(sError).not.toBeInstanceOf(NoAnswerError);
    expect(sError.reason).toBe('out of memory');
});
