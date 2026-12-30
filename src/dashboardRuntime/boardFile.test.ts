import { readBoardFile } from './boardFile';

// The repo's jsdom setup has no Fetch Response. Keep its inherited getters and read-once body.
class Response {
    bodyUsed = false;
    constructor(private body: string, private init = { status: 200 }) {}
    get status() { return this.init.status; }
    get headers() { return {}; }
    get ok() { return this.status >= 200 && this.status < 300; }
    async text() {
        if (this.bodyUsed) throw Error('body used');
        this.bodyUsed = true;
        return this.body;
    }
}

test.each([404, 500])('recognizes inherited Response.status %i before reading the body', async status => {
    const response = new Response('invalid', { status });
    expect(Object.prototype.hasOwnProperty.call(response, 'status')).toBe(false);
    expect(await readBoardFile(async () => response)).toEqual({ error: status === 404 ? 'missing' : 'load' });
    expect(response.bodyUsed).toBe(false);
});
test('distinguishes malformed JSON, rejected requests, and successful board data', async () => {
    expect(await readBoardFile(async () => new Response('{'))).toEqual({ error: 'invalid' });
    expect(await readBoardFile(async () => { throw new Error('offline'); })).toEqual({ error: 'load' });
    const board = { dashboard: { timeRange: { refresh: 'Off' } } };
    expect(await readBoardFile(async () => new Response(JSON.stringify(board)))).toMatchObject({ board });
});
