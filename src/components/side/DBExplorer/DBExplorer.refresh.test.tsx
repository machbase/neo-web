import i18n from '@/i18n';
// issue #1570 F-180 — a failed Refresh (network failure or HTTP 500) emptied the tree and said
// nothing, so it read as an empty database. The tree the user had must stay, with a line under the
// header that says it was not refreshed (Side.LoadError) — not a toast that fades.

import { render, renderHook, screen, fireEvent, act } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { CanceledError } from 'axios';
import { DBExplorer } from './DBExplorer';
import * as api from '@/api/repository/api';
import * as catalogue from '@/api/repository/currentDatabase';
import { LEGACY_DATABASE, resetCurrentDatabase } from '@/utils/currentDatabaseState';
import request from '@/api/core';
import { getRequestSession, invalidateRequestSession } from '@/api/core/requestSession';
import { getLogin, logOut, postLogin, startAuthenticatedSession } from '@/api/repository/login';
import { fetchRollupVersion } from '@/api/repository/database';
import { tableMetadataApi } from '@/components/tagAnalyzer/api/tableMetadataApi';
import { seriesDataApi } from '@/components/tagAnalyzer/api/seriesDataApi';
import { useTargetDatabases } from '@/components/database/targetDatabase/useTargetDatabases';
import { getRollupTableList, fetchTableName, fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { createRollupLoader } from '@/dashboardRuntime/boardStartup';
import { exitTabSession, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import { Toast } from '@/design-system/components';

jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }) }));
jest.mock('./TableInfo', () => ({
    TableInfo: ({ pValue }: any) => <div data-testid="db-node">{`${pValue.dbName}:${pValue.tableLen}`}</div>,
    BackupTableInfo: () => null,
}));
jest.mock('./DBMountModal', () => ({ DBMountModal: () => null }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: () => false }));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

// row: DB_NM, USER_NM, TB_NM, TB_ID, TB_TYPE, …
const OK = { success: true, data: { columns: [], rows: [['MACHBASEDB', 'SYS', 'T1', 1, 6, 0, 0, 0, 1]] } };

const refresh = async () => {
    await act(async () => {
        fireEvent.click(screen.getByTestId('db-explorer-refresh'));
    });
};

const mountExplorer = async () => {
    let view!: ReturnType<typeof render>;
    await act(async () => {
        view = render(
            <RecoilRoot>
                <DBExplorer />
            </RecoilRoot>
        );
    });
    return view;
};

const getTableList = jest.fn();
const mount = () => {
    jest.spyOn(api, 'getTableList').mockImplementation(getTableList);
    jest.spyOn(api, 'getConnectableDatabases').mockResolvedValue([]);
    jest.spyOn(catalogue, 'refreshDatabases').mockResolvedValue(LEGACY_DATABASE);
    return mountExplorer();
};
beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

const gate = () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    return { wait, release };
};

const token = (sub: string, revision = 1) => 'mock.' + btoa(JSON.stringify({ sub, revision })) + '.test';

test.each([401, 500, 'cancel', 'success', 'same login', 'rotated token'])('a catalogue retry after HTTP 500 stays with the original login (%s)', async outcome => {
    const original = request.defaults.adapter;
    const retry = gate();
    let probes = 0;
    const calls: string[] = [];
    request.defaults.adapter = async config => {
        const ok = (data: unknown) => ({ config, status: 200, statusText: 'OK', headers: {}, data });
        const rows = (rows: unknown[][]) => ok({ success: true, data: { rows } });
        const fail = (status: number) => {
            throw { isAxiosError: true, config, response: { config, status, data: { success: false, reason: 'failed' } } };
        };
        if (config.url === '/api/logout') return ok({ success: true });
        if (config.url === '/api/login') return ok({ success: true, accessToken: token('B'), refreshToken: 'B_REFRESH' });
        const sql = decodeURIComponent(config.url!);
        if (sql.includes('V$DATABASES')) {
            if (++probes === 2) return fail(500);
            if (probes === 3) {
                await retry.wait;
                if (outcome === 'cancel') throw new CanceledError();
                if (typeof outcome === 'number') return fail(outcome);
            }
            return rows([[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1]]);
        }
        const tables = sql.includes('M$SYS_TABLES');
        const user = sql.includes("'A'") ? 'A' : sql.includes("'B'") ? 'B' : 'unknown';
        calls.push(config.headers.Authorization + ':' + user + ':' + (tables ? 'tables' : sql.includes('M$SYS_USER_ACCESS') ? 'grants' : config.url));
        return tables ? rows([['MACHBASEDB', 'A', 1, 'T1', 6, 0, 1, 0]]) : rows([['MACHBASEDB']]);
    };
    try {
        localStorage.setItem('accessToken', token('A'));
        const explorer = await mountExplorer();
        const initial = ['Bearer ' + token('A') + ':A:tables', 'Bearer ' + token('A') + ':A:grants'];
        expect(calls.splice(0)).toEqual(initial);
        await refresh();
        expect(probes).toBe(3);
        expect(calls).toEqual([]);
        if (outcome === 'rotated token') {
            localStorage.setItem('accessToken', token('A', 2));
        } else if (outcome !== 'same login') {
            explorer.unmount();
            exitTabSession(SessionExitReason.Logout);
            await logOut({ sessionAlreadyEnded: true });
            localStorage.clear();
            const tokens: any = await postLogin({ loginName: 'B', password: 'test' });
            startAuthenticatedSession(tokens);
            await catalogue.ensureCurrentDatabase();
            expect(probes).toBe(4);
        }
        await act(async () => retry.release());
        if (outcome === 'rotated token') {
            expect(calls).toEqual(initial.map(call => call.replace(token('A'), token('A', 2))));
            await catalogue.ensureCurrentDatabase();
            expect(probes).toBe(3);
        } else expect(calls).toEqual(outcome === 'same login' ? initial : []);
        expect(catalogue.getCurrentDatabaseName()).toBe('MACHBASEDB');
        if (outcome === 'same login') expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');
    } finally {
        retry.release();
        request.defaults.adapter = original;
        catalogue.__resetCurrentDatabaseResolver();
        resetCurrentDatabase();
        localStorage.clear();
    }
});

const readers = {
    columns: () => tableMetadataApi.fetchTableColumns('A.TEMP'),
    tables: () => tableMetadataApi.fetchTableNames(),
    chip: () => renderHook(useTargetDatabases),
    dialog: () => fetchTableName('A.TEMP'),
    backup: () => api.getAllowBackupTable('MACHBASEDB'),
    rollup: () => tableMetadataApi.fetchRollupMetadata(),
    series: () => seriesDataApi.fetchSeriesFullRange([{
        table: 'A.TEMP', sourceTagName: 'T', sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeBaseTime: false },
    }]),
    extent: () => fetchBlockTimeMinMax({ type: 'tag', table: 'A.TEMP', name: 'NAME', time: 'TIME', timeType: 6, tag: 'T' }),
};

const readerCases = Object.keys(readers) as (keyof typeof readers)[];

test.each(readerCases)('%s waiting for a shared HTTP 500 retry sends no SQL after logout', async kind => {
    const original = request.defaults.adapter;
    const retry = gate();
    const calls: string[] = [];
    let probes = 0;
    request.defaults.adapter = async config => {
        const sql = decodeURIComponent(config.url === '/api/query' ? JSON.parse(config.data).q : config.url!);
        const rows = (rows: unknown[][]) => ({
            config, status: 200, statusText: 'OK', headers: {},
            data: { success: true, data: { columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TABLE_TYPE', 'TABLE_FLAG', 'DBID', 'PRIV'], rows } },
        });
        if (sql.includes('V$DATABASES')) {
            if (++probes === 2) throw { isAxiosError: true, config, response: { config, status: 500, data: { success: false, reason: 'busy' } } };
            if (probes === 3) await retry.wait;
            return rows([[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1], [2, 'SECOND', 'ACTIVE', 'READ_WRITE', 0, 1]]);
        }
        calls.push(config.headers.Authorization + ' ' + sql);
        return rows([]);
    };
    try {
        localStorage.setItem('accessToken', token(kind === 'backup' ? 'SYS' : 'A'));
        const explorer = await mountExplorer();
        await refresh();
        calls.length = 0;
        const read = readers[kind]();
        await act(async () => {});
        expect(probes).toBe(3);
        expect(calls).toEqual([]);
        if ('unmount' in read) read.unmount();
        explorer.unmount();
        exitTabSession(SessionExitReason.Logout);
        startAuthenticatedSession({ accessToken: token('B'), refreshToken: 'new' });
        await catalogue.ensureCurrentDatabase();
        expect(probes).toBe(4);
        await act(async () => {
            retry.release();
            if (kind === 'series') await expect(read).rejects.toBeInstanceOf(CanceledError);
            else await read;
        });
        expect(calls).toEqual([]);
        expect(probes).toBe(4);
    } finally {
        retry.release();
        request.defaults.adapter = original;
        catalogue.__resetCurrentDatabaseResolver();
        resetCurrentDatabase();
        localStorage.clear();
    }
});

test.each(['series', 'extent'] as const)('a late %s view failure cannot trigger a scan as the new account', async kind => {
    const original = request.defaults.adapter;
    const started = gate(), release = gate();
    const calls: string[] = [];
    request.defaults.adapter = async config => {
        const sql = decodeURIComponent(config.url!);
        if (sql.includes('V$DATABASES')) return {
            config, status: 200, statusText: 'OK', headers: {},
            data: { success: true, data: { rows: [[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1]] } },
        };
        calls.push(sql);
        started.release();
        await release.wait;
        throw { isAxiosError: true, config, response: { config, status: 500, data: { success: false, reason: 'unavailable' } } };
    };
    try {
        localStorage.setItem('accessToken', token('A'));
        const read = readers[kind]();
        await started.wait;
        expect(calls[0]).toContain('V$TEMP_STAT');
        exitTabSession(SessionExitReason.Logout);
        startAuthenticatedSession({ accessToken: token('B'), refreshToken: 'new' });
        release.release();
        if (kind === 'series') await expect(read).rejects.toBeInstanceOf(CanceledError);
        else await expect(read).resolves.toBeUndefined();
        expect(calls).toHaveLength(1);
    } finally {
        release.release();
        request.defaults.adapter = original;
        catalogue.__resetCurrentDatabaseResolver();
        resetCurrentDatabase();
        localStorage.clear();
    }
});

test('a 401 refresh with opaque tokens retries the original column query and keeps the catalogue', async () => {
    const original = request.defaults.adapter;
    const calls: string[] = [];
    request.defaults.adapter = async config => {
        const ok = (data: unknown) => ({ config, status: 200, statusText: 'OK', headers: {}, data });
        const auth = config.headers.Authorization;
        if (config.url === '/api/relogin') {
            calls.push('refresh');
            return ok({ success: true, accessToken: 'rotated', refreshToken: 'new' });
        }
        if (decodeURIComponent(config.url!).includes('V$DATABASES')) {
            calls.push('catalogue');
            return ok({ success: true, data: { rows: [[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1]] } });
        }
        calls.push(String(auth));
        if (auth === 'Bearer original') throw { isAxiosError: true, config, response: { config, status: 401, data: { success: false } } };
        return ok({ success: true, data: { rows: [['VALUE', 8, 0]] } });
    };
    try {
        startAuthenticatedSession({ accessToken: 'original', refreshToken: 'old' });
        const session = getRequestSession();
        await expect(fetchTableName('SYS.TEMP')).resolves.toMatchObject({ success: true, data: { rows: [['VALUE', 8, 0]] } });
        await catalogue.ensureCurrentDatabase();
        expect(calls).toEqual(['catalogue', 'Bearer original', 'refresh', 'Bearer rotated']);
        expect(getRequestSession()).toBe(session);
        expect(localStorage.getItem('refreshToken')).toBe('new');
    } finally {
        request.defaults.adapter = original;
        catalogue.__resetCurrentDatabaseResolver();
        resetCurrentDatabase();
        localStorage.clear();
    }
});

test('Axios checks the original login session before sending a query', async () => {
    const adapter = jest.fn();
    const original = request.defaults.adapter;
    request.defaults.adapter = adapter;
    try {
        const loginSession = getRequestSession();
        startAuthenticatedSession({ accessToken: token('B'), refreshToken: 'new' });
        await expect(request.get('/api/query', { loginSession })).rejects.toBeInstanceOf(CanceledError);
        expect(adapter).not.toHaveBeenCalled();
    } finally {
        request.defaults.adapter = original;
        localStorage.clear();
    }
});

test.each([false, true])('Home login check settles a late 401 without replacing new tokens or replaying (refresh started: %s)', async refreshing => {
    const original = request.defaults.adapter;
    const started = gate(), release = gate();
    const urls: string[] = [];
    request.defaults.adapter = async config => {
        urls.push(config.url!);
        if (!refreshing || config.url === '/api/relogin') {
            started.release();
            await release.wait;
        }
        if (config.url !== '/api/relogin') throw { isAxiosError: true, config, response: { config, status: 401, data: { success: false } } };
        return { config, status: 200, statusText: 'OK', headers: {}, data: { success: true, accessToken: token('A', 2), refreshToken: 'old' } };
    };
    try {
        localStorage.setItem('accessToken', token('A'));
        const read = getLogin();
        await started.wait;
        exitTabSession(SessionExitReason.Logout);
        startAuthenticatedSession({ accessToken: token('B'), refreshToken: 'new' });
        release.release();
        await expect(read).resolves.toMatchObject({ status: 401 });
        expect(urls).toEqual(refreshing ? ['/api/check', '/api/relogin'] : ['/api/check']);
        expect(localStorage.getItem('accessToken')).toBe(token('B'));
        expect(localStorage.getItem('refreshToken')).toBe('new');
    } finally {
        release.release();
        request.defaults.adapter = original;
        localStorage.clear();
    }
});

test.each([OK, { status: 500, statusText: 'Error', headers: {}, data: { success: false, reason: 'A failed' } }])('a late table list cannot change the next session’s tree or error (%#)', async result => {
    const list = gate();
    getTableList.mockImplementationOnce(async () => { await list.wait; return result; });
    await mount();
    expect(getTableList).toHaveBeenCalledTimes(1);
    invalidateRequestSession();
    await act(async () => { list.release(); });
    expect(screen.queryByTestId('db-node')).not.toBeInTheDocument();
    expect(screen.queryByTestId('db-explorer-load-error')).not.toBeInTheDocument();
});

describe.each([401, 500])('a pre-token database probe returns HTTP %i', status => {
    test.each([401, 500, 'cancel', 'success'])('a late explorer refresh (%s) cannot start work for B or break B’s first rollup', async outcome => {
        // Keep the real explorer, repositories, session changes and Axios interceptors.
        const tables = jest.spyOn(api, 'getTableList');
        const grants = jest.spyOn(api, 'getConnectableDatabases');
        const original = request.defaults.adapter;
        const a = gate(), login = gate(), anonymous = gate(), afterVersion = gate();
        const calls: string[] = [];
        const expired = jest.fn();
        window.addEventListener('logoutEvent', expired);
        request.defaults.adapter = async config => {
            const ok = (data: unknown) => ({ config, status: 200, statusText: 'OK', headers: {}, data });
            const rows = (rows: unknown[][]) => ok({ success: true, data: { rows } });
            const fail = (code: number) => {
                throw { isAxiosError: true, config, response: { config, status: code, data: { success: false, reason: 'failed' } } };
            };
            if (config.url === '/api/logout') return ok({ success: true });
            if (config.url === '/api/login') {
                await login.wait;
                return ok({ success: true, accessToken: 'B', refreshToken: 'B_REFRESH' });
            }
            if (config.url === '/api/relogin') {
                calls.push('relogin');
                return fail(401);
            }
            const sql = decodeURIComponent(config.url!);
            const auth = config.headers.Authorization || 'anonymous';
            if (sql.includes('V$DATABASES')) {
                calls.push(auth + ':database');
                if (auth === 'anonymous') {
                    await anonymous.wait;
                    return fail(status);
                }
                if (auth === 'Bearer A') {
                    await a.wait;
                    if (outcome === 'cancel') throw new CanceledError('Login session changed.');
                    if (typeof outcome === 'number') return fail(outcome);
                    return rows([[1, 'A', 'ACTIVE', 'READ_WRITE', 1, 1]]);
                }
                return rows([[2, 'B', 'ACTIVE', 'READ_WRITE', 1, 1]]);
            }
            if (sql.includes('count(DATABASE_ID)')) {
                calls.push(auth + ':version');
                return rows([[1]]);
            }
            if (!sql.includes('v$rollup')) return rows([]);
            calls.push(auth + ':list');
            return rows([['SYS', 'B.TAG', 60, 'VALUE', 0]]);
        };
        try {
            localStorage.setItem('accessToken', 'A');
            await mountExplorer();
            expect(calls).toEqual(['Bearer A:database']);
            exitTabSession(SessionExitReason.Logout);
            await logOut({ sessionAlreadyEnded: true });
            localStorage.clear();
            const signingIn = postLogin({ loginName: 'B', password: 'test' });
            await act(async () => { a.release(); });
            const followUps = [tables.mock.calls.length, grants.mock.calls.length];
            // Even an independent reader in this window must not supply B's catalogue.
            const beforeToken = catalogue.ensureCurrentDatabase();
            login.release();
            const tokens: any = await signingIn;
            startAuthenticatedSession(tokens);
            const loader = createRollupLoader(fetchRollupVersion, version => {
                const read = getRollupTableList(version);
                afterVersion.release();
                return read;
            });
            const first = loader.load();
            await afterVersion.wait;
            anonymous.release();
            const [previous, result] = await Promise.all([beforeToken, first]);
            expect({ followUps, calls, state: result.kind }).toEqual({
                followUps: [0, 0], state: 'ready',
                calls: ['Bearer A:database', 'anonymous:database', 'Bearer B:version', 'Bearer B:database', 'Bearer B:list'],
            });
            expect(result).toMatchObject({ snapshot: { db: 'B', tables: { SYS: { 'B.TAG': { VALUE: [60] } } } } });
            expect(previous).toEqual(LEGACY_DATABASE);
            expect(expired).not.toHaveBeenCalled();
            expect(catalogue.getCurrentDatabaseName()).toBe('B');
        } finally {
            a.release();
            login.release();
            anonymous.release();
            request.defaults.adapter = original;
            window.removeEventListener('logoutEvent', expired);
            catalogue.__resetCurrentDatabaseResolver();
            resetCurrentDatabase();
            localStorage.clear();
        }
    });
});

test.each([
    ['network failure', Object.assign(new Error('Network Error'), { isAxiosError: true, name: 'AxiosError' }), 'Network Error'],
    ['HTTP 500', { status: 500, statusText: 'Internal Server Error', headers: {}, data: { success: false, reason: 'server busy' } }, 'server busy'],
])('%s keeps the previous tree and tells the user', async (_label, aFailure, aReason) => {
    (getTableList as jest.Mock).mockResolvedValueOnce(OK).mockResolvedValueOnce(aFailure);
    await mount();
    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');

    await refresh();

    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');
    expect(screen.getByTestId('db-explorer-load-error')).toHaveTextContent(`Not refreshed · ${aReason} · as of`);
    expect(Toast.error).not.toHaveBeenCalled();
});

test('a first read that fails says it could not load', async () => {
    (getTableList as jest.Mock).mockResolvedValueOnce({ status: 500, statusText: 'x', headers: {}, data: { reason: 'server busy' } });
    await mount();

    expect(screen.queryByTestId('db-node')).not.toBeInTheDocument();
    expect(screen.getByTestId('db-explorer-load-error')).toHaveTextContent("Couldn't load · server busy");
});

test('a retry finishing after a login change unlocks the retry button without publishing the old tree', async () => {
    const list = gate();
    getTableList.mockResolvedValueOnce({ status: 500, headers: {}, data: { success: false, reason: 'server busy' } })
        .mockImplementationOnce(async () => { await list.wait; return OK; })
        .mockResolvedValueOnce(OK);
    await mount();
    const retry = screen.getByTestId('db-explorer-load-error-retry');
    await act(async () => { fireEvent.click(retry); });
    expect(retry).toBeDisabled();
    invalidateRequestSession();
    await act(async () => list.release());
    expect(screen.queryByTestId('db-node')).toBeNull();
    expect(retry).toBeEnabled();
    await act(async () => { fireEvent.click(retry); });
    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');
});

test('an earlier refresh cannot unlock the retry button while the latest refresh is running', async () => {
    const first = gate(), last = gate();
    getTableList.mockResolvedValueOnce({ status: 500, headers: {}, data: { success: false, reason: 'server busy' } })
        .mockImplementationOnce(async () => { await first.wait; return OK; })
        .mockImplementationOnce(async () => { await last.wait; return OK; });
    await mount();
    await refresh();
    await refresh();
    await act(async () => first.release());
    expect(screen.getByTestId('db-explorer-load-error-retry')).toBeDisabled();
    expect(screen.queryByTestId('db-node')).toBeNull();
    await act(async () => last.release());
    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');
    expect(screen.queryByTestId('db-explorer-load-error')).toBeNull();
});

test('Retry on the line reads the list again', async () => {
    (getTableList as jest.Mock).mockResolvedValueOnce({ status: 500, statusText: 'x', headers: {}, data: { reason: 'server busy' } }).mockResolvedValueOnce(OK);
    await mount();
    await act(async () => {
        fireEvent.click(screen.getByTestId('db-explorer-load-error-retry'));
    });

    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:1');
    expect(screen.queryByTestId('db-explorer-load-error')).not.toBeInTheDocument();
});

test('a refresh that succeeds after a failure shows the new tree', async () => {
    (getTableList as jest.Mock)
        .mockResolvedValueOnce(OK)
        .mockResolvedValueOnce({ status: 500, statusText: 'x', headers: {}, data: { reason: 'x' } })
        .mockResolvedValueOnce({ success: true, data: { columns: [], rows: [...OK.data.rows, ['MACHBASEDB', 'SYS', 'T2', 2, 6, 0, 0, 0, 1]] } });
    await mount();
    await refresh();
    await refresh();

    expect(screen.getByTestId('db-node')).toHaveTextContent('MACHBASEDB:2');
    expect(screen.queryByTestId('db-explorer-load-error')).not.toBeInTheDocument();
});

// issue #1610 — the first read has its own look, and an empty list says so
test('the first read shows it is loading, and a user with no database is told', async () => {
    let finish!: (aRes: any) => void;
    (getTableList as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await mount();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByText('No databases')).not.toBeInTheDocument();

    await act(async () => finish({ success: true, data: { columns: [], rows: [] } }));
    expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
    expect(screen.getByText('No databases')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('데이터베이스가 없습니다')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
