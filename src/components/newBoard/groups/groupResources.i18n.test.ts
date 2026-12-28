import i18n from '@/i18n';
import { getTimer } from '@/api/repository/timer';
import { getApiTokens } from '@/api/repository/token';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { startAuthenticatedSession } from '@/api/repository/login';
import { getTableList } from '@/api/repository/api';
import { getFiles } from '@/api/repository/fileTree';
import { clearResourceCache, listDirectory, listResources } from './groupResources';
import { resourceDetail } from './resourceDetail';

jest.mock('@/api/repository/timer', () => ({ getTimer: jest.fn() }));
jest.mock('@/api/repository/token', () => ({ getApiTokens: jest.fn() }));
jest.mock('@/api/repository/api', () => ({ getTableList: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));

test('a fresh SYS login does not share cancelled table reads or cached directories with the previous SYS login', async () => {
    const login = () => startAuthenticatedSession({ accessToken: 'test.' + btoa(JSON.stringify({ sub: 'SYS' })) + '.test', refreshToken: 'refresh' });
    let cancel!: () => void;
    const table = ['MACHBASEDB', 'SYS', 7, 'SENSOR', 6, 0, 1, ''];
    jest.mocked(getTableList)
        .mockImplementationOnce(() => new Promise(resolve => { cancel = () => resolve(undefined); }))
        .mockResolvedValue({ success: true, data: { rows: [table] } });
    const directory = (name: string) => ({ success: true, data: { isDir: true, children: [{ name, isDir: false }] } });
    (getFiles as jest.Mock).mockResolvedValueOnce(directory('old.sql')).mockResolvedValue(directory('new.sql'));
    try {
        login();
        const old = listResources('table');
        expect(listResources('table')).toBe(old);
        expect(await listDirectory('/')).toEqual([{ name: 'old.sql', isDir: false }]);
        invalidateRequestSession();
        localStorage.clear();
        login();
        const current = listResources('table');
        cancel();
        expect(await old).toEqual([]);
        expect(await current).toMatchObject([{ ref: 'MACHBASEDB.SYS.SENSOR', raw: table }]);
        expect(listResources('table')).toBe(current);
        expect(await listDirectory('/')).toEqual([{ name: 'new.sql', isDir: false }]);
        await listResources('table', true);
        await listDirectory('/', true);
        expect(getTableList).toHaveBeenCalledTimes(3);
        expect(getFiles).toHaveBeenCalledTimes(3);
    } finally {
        localStorage.clear();
        clearResourceCache();
    }
});

test('retains server timer and token values while translating local statuses', async () => {
    const timer = { id: 42, name: 'Plant A', schedule: '0 * * * *', state: 'RUNNING', task: 'task.tql', type: 'TQL', autoStart: false };
    const token = { id: 7, name: 'Token A', hint: 'nt_7_abc****xyz', notAfter: Math.floor(Date.now() / 1000) - 1 };
    const stopped = { ...timer, id: 43, state: 'STOPPED' };
    const soon = { ...token, id: 8, notAfter: Math.floor(Date.now() / 1000) + 86400 };
    const valid = { ...token, id: 9, notAfter: Math.floor(Date.now() / 1000) + 86400 * 60 };
    (getTimer as jest.Mock).mockResolvedValue({ success: true, data: [timer, stopped] });
    (getApiTokens as jest.Mock).mockResolvedValue({ success: true, data: [token, soon, valid] });
    clearResourceCache();
    const [timers, tokens] = await Promise.all([listResources('timer'), listResources('token')]);
    try {
        await i18n.changeLanguage('ko');
        expect(resourceDetail(timers[0], i18n.t)).toBe('0 * * * * · 실행 중');
        expect(resourceDetail(tokens[0], i18n.t)).toBe('nt_7_abc****xyz · 만료됨');
        expect(resourceDetail(timers[1], i18n.t)).toBe('0 * * * * · 중지됨');
        expect(resourceDetail(tokens[1], i18n.t)).toBe('nt_7_abc****xyz · 곧 만료됨');
        expect(resourceDetail(tokens[2], i18n.t)).toBe('nt_7_abc****xyz');
        expect(timers[0].raw).toBe(timer);
        expect(tokens[0].raw).toBe(token);
        expect(timers[0].ref).toBe('42');
        expect(tokens[0].ref).toBe('7');
        expect(resourceDetail({ kind: 'bridge', ref: 'b', label: 'b', detail: 'Running' }, i18n.t)).toBe('Running');
    } finally {
        await i18n.changeLanguage('en');
        clearResourceCache();
    }
});
