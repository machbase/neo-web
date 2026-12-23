import { ReadableStream } from 'stream/web';
import { TextDecoder, TextEncoder } from 'util';
import { readBytes, stageSourceOf } from '@/components/screens/import/source';
import { listCatalogTables } from './catalog';
import { insertRows, readStageBytes, readStageRows } from './importData';
import { NoAnswerError, StatementError } from './sysTable';

Object.assign(globalThis, { TextDecoder, TextEncoder });

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
const mockTables = jest.fn();
const mockAdmin = jest.fn();
jest.mock('./api', () => ({ getTableList: () => mockTables() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'me', isCurUserEqualAdmin: () => mockAdmin() }));

const FILE = { stage: 'SYS.PLC', path: "o'k.csv" };
let sCancelled = false;
/** The text, cut into pieces of a few bytes: a line, or a character, may end in the next one. */
const answer = (aText: string, aPiece = 7) => {
    const sBytes = new TextEncoder().encode(aText);
    let sAt = 0;
    return new ReadableStream({
        pull: (aControl) => {
            if (sAt >= sBytes.length) return aControl.close();
            aControl.enqueue(sBytes.slice(sAt, (sAt += aPiece)));
        },
        cancel: () => void (sCancelled = true),
    });
};
const all = async <T>(aPieces: AsyncIterable<T>) => {
    const sAll: T[] = [];
    for await (const sPiece of aPieces) sAll.push(sPiece);
    return sAll;
};
const piece = (aOffset: number, aText: string, aSize: number) =>
    `${JSON.stringify({ _OFFSET: aOffset, _TOTAL_SIZE: aSize, _CONTENT: Buffer.from(aText).toString('base64') })}\n`;

beforeEach(() => {
    sCancelled = false;
    mockRequest.mockReset();
    mockTables.mockReset();
    mockAdmin.mockReset();
});

it('distinguishes INSERT from SELECT for import targets while allowing the owner and admin', async () => {
    const row = (name: string, priv: number | string, owner = 'OTHER') => ['MACHBASEDB', owner, 1, name, 0, 0, 1, priv];
    mockTables.mockResolvedValue({
        success: true,
        data: { rows: [row('A', 1), row('B', 2), row('C', '3|SELECT, INSERT'), row('D', 0, 'ME'), row('E', '')] },
    });
    expect(await listCatalogTables()).toMatchObject([
        { name: 'A', readable: true, writable: false },
        { name: 'B', readable: false, writable: true },
        { name: 'C', readable: true, writable: true },
        { name: 'D', readable: true, writable: true },
        { name: 'E', readable: false, writable: false },
    ]);
    mockAdmin.mockReturnValue(true);
    expect((await listCatalogTables()).every(({ writable }) => writable)).toBe(true);
});

it.each([true, false, undefined])('executes the submitted insert script with stopOnError set to %s', async (stopOnError) => {
    const exec = jest.fn((_sql: string, aValue: string) => {
        if (aValue === 'bad') throw new Error('refused');
    });
    mockRequest.mockImplementation(({ params, data }) => {
        const sScript = params.$.slice('SCRIPT({'.length, params.$.lastIndexOf('})'));
        const sYield = jest.fn();
        new Function('$', sScript)({ payload: data, db: () => ({ exec }), yield: sYield });
        return { data: { success: true, data: { rows: sYield.mock.calls } } };
    });
    const sTarget = { path: 'T', columns: [{ sql: 'V', isTime: false }], stopOnError };
    await expect(insertRows(sTarget, [['first'], ['bad'], ['last']])).resolves.toEqual([[1, 'refused']]);
    expect(exec.mock.calls.map(([, aValue]) => aValue)).toEqual(stopOnError ? ['first', 'bad'] : ['first', 'bad', 'last']);
    expect(JSON.parse(mockRequest.mock.calls[0][0].data).stopOnError).toBe(Boolean(stopOnError));
});

it("reads a stage's file as the bytes it is", async () => {
    mockRequest.mockResolvedValue(answer(`${piece(0, 'a,가', 7)}${piece(5, '\n1', 7)}\n\n`));
    const sPieces = await all(readStageBytes(FILE, 1024));
    expect(Buffer.concat(sPieces.map(({ data }) => data)).toString()).toBe('a,가\n1');
    expect(sPieces.map(({ end }) => end)).toEqual([5, 7]);
    expect(mockRequest.mock.calls[0][0]).toMatchObject({
        adapter: 'fetch',
        responseType: 'stream',
        params: { q: "SELECT _OFFSET, _TOTAL_SIZE, _CONTENT FROM READ('@SYS.PLC/o''k.csv', 'mode=raw', 'raw.chunk_bytes=1024')", binaryformat: 'base64' },
    });
});

// the server ends such an answer as it ends a whole one
it('does not take a file that breaks off for a whole one', async () => {
    mockRequest.mockResolvedValue(answer(piece(0, 'a,b', 7)));
    await expect(all(readStageBytes(FILE, 1024))).rejects.toThrow(NoAnswerError);
    mockRequest.mockResolvedValue(answer(piece(0, 'a,b', 7) + piece(4, 'c,d', 7)));
    await expect(all(readStageBytes(FILE, 1024))).rejects.toThrow(NoAnswerError);
});

it('rejects a silent empty stream for a nonempty stage file, also through the source reader', async () => {
    mockRequest.mockImplementation(() => answer(''));
    await expect(all(readStageBytes(FILE, 1024, undefined, undefined, 7))).rejects.toThrow(NoAnswerError);
    await expect(all(readBytes(stageSourceOf({ ...FILE, size: 7, modified: 0 }), 1024))).rejects.toThrow(NoAnswerError);
    await expect(all(readStageBytes(FILE, 1024, undefined, undefined, 0))).resolves.toEqual([]);
});

it('checks the expected size for full reads while allowing limited reads', async () => {
    mockRequest.mockImplementation(() => answer(piece(0, 'abc', 3)));
    await expect(all(readStageBytes(FILE, 1024, undefined, undefined, 7))).rejects.toThrow(NoAnswerError);
    await expect(all(readStageBytes(FILE, 1024, undefined, undefined, 3))).resolves.toHaveLength(1);
    await expect(all(readStageBytes(FILE, 1024, 1, undefined, 7))).resolves.toHaveLength(1);
});

it('ends the request when the reading is given up', async () => {
    mockRequest.mockResolvedValue(answer(piece(0, 'a', 3) + piece(1, 'b', 3) + piece(2, 'c', 3)));
    for await (const { end } of readStageBytes(FILE, 1024)) if (end === 1) break;
    await Promise.resolve();
    expect(sCancelled).toBe(true);
});

it("says the server's reason, or that there was no answer", async () => {
    const sResponse = globalThis.Response;
    globalThis.Response = class {
        constructor(private body: string) {}
        text = async () => this.body;
    } as any;
    mockRequest.mockResolvedValue({ status: 500, data: '{"success":false,"reason":"cannot access local file"}' });
    await expect(all(readStageBytes(FILE, 1024))).rejects.toThrow(new StatementError('cannot access local file'));
    mockRequest.mockResolvedValue({ message: 'Network Error' });
    await expect(all(readStageBytes(FILE, 1024))).rejects.toThrow(NoAnswerError);
    globalThis.Response = sResponse;
});

it("keeps the server's reason when it refuses a batch, which comes as text", async () => {
    const send = () => insertRows({ path: 'T', columns: [{ sql: 'A', isTime: false }] }, [['1']]);
    const sBody = '{"success":false,"reason":"script has a syntax error"}';
    mockRequest.mockResolvedValue({ status: 400, data: sBody });
    await expect(send()).rejects.toThrow(new StatementError('script has a syntax error'));
    mockRequest.mockResolvedValue({ status: 500, data: sBody });
    await expect(send()).rejects.toThrow(new NoAnswerError('script has a syntax error'));
    // a page put up by something in front of the server
    mockRequest.mockResolvedValue({ status: 502, data: '<html>Bad gateway</html>' });
    await expect(send()).rejects.toMatchObject({ reason: undefined });
    // the words for it are the screen's, in its language
    mockRequest.mockResolvedValue({ message: 'Network Error' });
    await expect(send()).rejects.toMatchObject({ reason: undefined });
    mockRequest.mockResolvedValue({ status: 200, data: { success: true, data: { rows: [['[[0,"no"]]']] } } });
    expect(await send()).toEqual([[0, 'no']]);
});

it('keeps every digit and character of a typed file', async () => {
    const COLUMNS = [
        { name: 'a"b', type: 'string' },
        { name: 'ts', type: 'datetime' },
        { name: 'big', type: 'int64' },
        { name: 'f', type: 'float' },
        { name: 'd', type: 'double' },
        { name: 'on', type: 'BOOLEAN' },
    ];
    // \a, \x1b and \U are Go's escapes, not JSON's
    const sLines = [
        '{"C0":"x\\\\a \\a\\x1b\\U0001f600\\n","C1":"2026-12-20T04:00:00.123456789Z","C2":"9223372036854775806","C3":"0.100000001","C4":"5.2610999999999999","C5":true}',
        '{"C0":null,"C1":null,"C2":null,"C3":null,"C4":"-0","C5":false}',
        '{"C0":"","C1":null,"C2":"0","C3":"0","C4":"nan","C5":null}',
    ];
    mockRequest.mockResolvedValue(answer(sLines.join('\n')));
    expect((await all(readStageRows(FILE, COLUMNS))).flat()).toEqual([
        ['x\\a \u0007\u001b😀\n', '2026-12-20T04:00:00.123456789Z', '9223372036854775806', '0.10000000149011612', '5.2611', 'true'],
        ['', '', '', '', '-0', 'false'],
        ['', '', '0', '0', 'nan', ''],
    ]);
    const { q, tz } = mockRequest.mock.calls[0][0].params;
    expect(tz).toBe('UTC');
    expect(q).toContain(
        '"a""b" AS C0, "ts" AS C1, CAST("big" AS VARCHAR(64)) AS C2, CAST("f" AS VARCHAR(64)) AS C3, CAST("d" AS VARCHAR(64)) AS C4, "on" AS C5',
    );
});
