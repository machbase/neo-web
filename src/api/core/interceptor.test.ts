// The request interceptor decides "raw text file" GETs (transformResponse passthrough) and upload Content-Type
// from the URL. It used indexOf('.sql') etc. on the whole path (case-sensitive, any segment); it now uses the
// last segment's extension lower-cased, like the rest of the app (issue-1544 r10).

jest.mock('@/api/repository/login', () => ({ reLogin: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn() } }));

import request, { setSessionExpiredHandler } from './index';
import { getRequestSession } from './requestSession';
import { registerSessionExpiredNotice } from '@/components/sessionExpiredNotice';

const runRequestInterceptor = (aConfig: any) => {
    const sHandlers = (request.interceptors.request as any).handlers.filter(Boolean);
    expect(sHandlers.length).toBeGreaterThan(0);
    return sHandlers[0].fulfilled({ headers: {}, ...aConfig });
};

const isPassthrough = (aConfig: any) => typeof aConfig.transformResponse === 'function' && aConfig.transformResponse('{"a":1}') === '{"a":1}';

describe('request interceptor — /api/files raw text detection', () => {
    it('passes an upper-case extension (X.DSH) through as raw text', () => {
        const sConfig = runRequestInterceptor({ url: '/api/files/d/X.DSH', method: 'get' });
        expect(isPassthrough(sConfig)).toBe(true);
        expect(sConfig.headers['Content-Type']).toBe('text/plain');
    });
    it('still passes a lower-case .sql through', () => {
        expect(isPassthrough(runRequestInterceptor({ url: '/api/files/d/a.sql', method: 'get' }))).toBe(true);
    });
    it('does not pass through when only a parent folder looks like a text file (/a.sql/b.json)', () => {
        const sConfig = runRequestInterceptor({ url: '/api/files/a.sql/b.json', method: 'get' });
        expect(isPassthrough(sConfig)).toBe(false);
    });
    it('does not pass through a directory listing with a trailing "/"', () => {
        expect(isPassthrough(runRequestInterceptor({ url: '/api/files/d/', method: 'get' }))).toBe(false);
        expect(isPassthrough(runRequestInterceptor({ url: '/api/files/x.sql/', method: 'get' }))).toBe(false);
    });
    it('keeps text/plain for a POST upload of x.SQL', () => {
        const sConfig = runRequestInterceptor({ url: '/api/files/d/x.SQL', method: 'post', data: 'SELECT 1' });
        expect(sConfig.headers['Content-Type']).toBe('text/plain');
    });
});

// r17/r18: URL download stores py/sh/htm/mjs/markdown/svg/images. Under the instance default 'application/json' axios
// JSON.stringify()s a string body, so the file was saved as a quoted JSON literal (measured on the real instance).
describe('request interceptor — POST Content-Type for the URL download extensions', () => {
    it.each([
        ['x.py', 'text/plain'],
        ['x.SH', 'text/plain'],
        ['x.htm', 'text/html'],
        ['x.mjs', 'text/javascript'],
        ['i.svg', 'image/svg+xml'],
        ['img.PNG', 'application/octet-stream'],
        // r18: the rest of the 29 server-file extensions
        ['r.markdown', 'text/plain'],
        ['a.apng', 'application/octet-stream'],
        ['x.AVIF', 'application/octet-stream'],
        ['scan.tiff', 'application/octet-stream'],
    ])('%s → %s', (aName, aType) => {
        const sConfig = runRequestInterceptor({ url: '/api/files/d/' + aName, method: 'post', data: 'x' });
        expect(sConfig.headers['Content-Type']).toBe(aType);
    });

    it('the real instance puts a .py string body on the wire unchanged', async () => {
        let sCaptured: any;
        const sAdapter = (request as any).defaults.adapter;
        (request as any).defaults.adapter = async (aConfig: any) => {
            sCaptured = aConfig;
            return { data: { success: true }, status: 200, statusText: 'OK', headers: {}, config: aConfig };
        };
        try {
            await request({ url: '/api/files/d/x.py', method: 'POST', data: 'print("hi")\n' });
            expect(sCaptured.data).toBe('print("hi")\n');
        } finally {
            (request as any).defaults.adapter = sAdapter;
        }
    });

    it('the real instance puts an .avif ArrayBuffer body on the wire unchanged (octet-stream)', async () => {
        let sCaptured: any;
        const sAdapter = (request as any).defaults.adapter;
        (request as any).defaults.adapter = async (aConfig: any) => {
            sCaptured = aConfig;
            return { data: { success: true }, status: 200, statusText: 'OK', headers: {}, config: aConfig };
        };
        try {
            const sBytes = new Uint8Array([0, 1, 2, 255]).buffer;
            await request({ url: '/api/files/d/x.avif', method: 'POST', data: sBytes });
            expect(sCaptured.data).toBe(sBytes);
            expect(sCaptured.headers['Content-Type']).toBe('application/octet-stream');
        } finally {
            (request as any).defaults.adapter = sAdapter;
        }
    });
});

// F-154: a .json save went out under 'application/json' — text that is not strict JSON was quoted into one string
// literal, text that is JSON was trimmed. Both now reach the server as typed (like .txt).
describe('request interceptor — .json save body', () => {
    const capture = async (aConfig: any) => {
        let sCaptured: any;
        const sAdapter = (request as any).defaults.adapter;
        (request as any).defaults.adapter = async (aSent: any) => {
            sCaptured = aSent;
            return { data: { success: true }, status: 200, statusText: 'OK', headers: {}, config: aSent };
        };
        try {
            await request(aConfig);
        } finally {
            (request as any).defaults.adapter = sAdapter;
        }
        return sCaptured;
    };
    it.each([
        ['trailing comma', '{\n  "a": 1,\n}\n\n'],
        ['comment', '// comment\n{"a": 1}\n'],
        ['JSON Lines', '{"a": 1}\n{"a": 2}\n'],
        ['valid JSON with outer whitespace', ' {"a": 1}\n\n'],
    ])('%s goes on the wire unchanged as text/plain', async (_aCase, aText) => {
        const sSent = await capture({ url: '/api/files/d/x.json', method: 'POST', data: aText });
        expect(sSent.data).toBe(aText);
        expect(sSent.headers['Content-Type']).toBe('text/plain');
    });
    it('an object body (URL download of a .json) is still serialized', async () => {
        const sSent = await capture({ url: '/api/files/d/x.JSON', method: 'POST', data: { a: 1 } });
        expect(sSent.data).toBe('{"a":1}');
    });
});

it('translates session expiry without changing the returned server error', async () => {
    const i18n = (await import('@/i18n')).default;
    const { reLogin } = await import('@/api/repository/login');
    const { Toast } = await import('@/design-system/components/Toast');
    registerSessionExpiredNotice();
    await i18n.changeLanguage('ko');
    try {
        jest.mocked(reLogin).mockResolvedValue({ success: false } as never);
        const error = { response: { status: 401, config: { url: '/api/query' }, data: { reason: 'SERVER SQL ERROR' } }, config: { url: '/api/query', loginSession: getRequestSession() } };
        const rejected = (request.interceptors.response as any).handlers.filter(Boolean)[0].rejected;
        expect(await rejected(error)).toBe(error.response);
        expect(Toast.error).toHaveBeenCalledWith('세션이 만료되었습니다. 다시 로그인해 주세요.', { content: expect.anything() });
        expect(error.response.data.reason).toBe('SERVER SQL ERROR');
    } finally {
        setSessionExpiredHandler(undefined);
        await i18n.changeLanguage('en');
    }
});
