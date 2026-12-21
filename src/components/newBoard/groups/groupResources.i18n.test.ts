import i18n from '@/i18n';
import { getTimer } from '@/api/repository/timer';
import { getApiTokens } from '@/api/repository/token';
import { clearResourceCache, listResources } from './groupResources';
import { resourceDetail } from './resourceDetail';

jest.mock('@/api/repository/timer', () => ({ getTimer: jest.fn() }));
jest.mock('@/api/repository/token', () => ({ getApiTokens: jest.fn() }));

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
