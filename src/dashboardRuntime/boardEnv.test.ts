import { createBoardEnv, resolvePublicRequest, type PublicRequest } from './boardEnv';

const cases: [PublicRequest, string, string, string, string, string?][] = [
    [{ target: 'availability' }, 'POST', '/db/tql', 'fetch', 'none'],
    [{ target: 'boardFile' }, 'GET', '/db/tql', 'fetch', 'none'],
    [{ target: 'query' }, 'GET', '/db/query', 'fetch', 'acceptJson'],
    [{ target: 'chart' }, 'POST', '/db/tql', 'fetch', 'tqlJson'],
    [{ target: 'scriptFile' }, 'GET', '/db/tql', 'fetch', 'tqlJson'],
    [{ target: 'registry' }, 'POST', '/db/tql', 'fetch', 'none', 'omit'],
    [{ target: 'publicMarkdown' }, 'POST', '/web/api/rpc', 'publicRpc', 'publicRpc'],
    [{ target: 'series', mode: 'public' }, 'POST', '/db/tql', 'generated', 'series'],
    [{ target: 'series', mode: 'saved' }, 'POST', '/db/tql', 'generated', 'savedSeries'],
    [{ target: 'nestedScript', mode: 'public' }, 'POST', '/db/tql', 'generated', 'nestedBearer'],
    [{ target: 'nestedScript', mode: 'saved' }, 'POST', '/db/tql', 'generated', 'none'],
];

test.each(cases)('public policy for %j', (request, method, endpoint, transport, headerRule, credentials = undefined) => {
    expect(resolvePublicRequest(request)).toStrictEqual({ method, endpoint, transport, headerRule, ...(credentials ? { credentials } : {}) });
});

test('public bars omit the width key and other surfaces retain the 50px limit', () => {
    const transport = { getTqlChart: jest.fn(), getTqlScripts: jest.fn(), fetchBlockTimeMinMax: jest.fn() };
    expect(createBoardEnv('public', transport)).not.toHaveProperty('barMaxWidth');
    for (const surface of ['main', 'standalone', 'preview'] as const) {
        expect(createBoardEnv(surface, transport)).toEqual({ ...transport, surface, barMaxWidth: 50 });
    }
});
