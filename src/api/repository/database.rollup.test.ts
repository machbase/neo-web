import request from '../core';
import { CanceledError } from 'axios';
import { fetchRollupVersion } from './database';
import { getRequestSession, invalidateRequestSession } from '../core/requestSession';
import { __resetCurrentDatabaseResolver, requireCurrentDatabase } from './currentDatabase';
import * as publicCatalogue from '@/public-dashboard/api/repository/currentDatabase';
import { getDatabases, resetCurrentDatabase } from '@/utils/currentDatabaseState';
import { getRollupTableList } from './machiot';
import { createRollupLoader, createVersionProbe } from '@/dashboardRuntime/boardStartup';

jest.mock('../core', () => jest.fn());

afterEach(() => {
    jest.restoreAllMocks();
    __resetCurrentDatabaseResolver();
    resetCurrentDatabase();
    localStorage.clear();
});

test('Home re-entry restores the DB Explorer hint from a cached legacy probe, even after a failed write', async () => {
    (request as unknown as jest.Mock).mockResolvedValue({
        status: 500, data: { success: false, reason: 'MACHCLI-ERR-2056, Column name (DATABASE_ID) not found.' },
    });
    await expect(fetchRollupVersion()).resolves.toBe('OLD');
    expect(localStorage.getItem('V$ROLLUP_VER')).toBe('OLD');
    localStorage.clear();
    await expect(fetchRollupVersion()).resolves.toBe('OLD');
    expect(localStorage.getItem('V$ROLLUP_VER')).toBe('OLD');
    localStorage.clear();
    const storage = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const loader = createRollupLoader(fetchRollupVersion, async version => ({ version, db: 'MACHBASEDB', tables: [] }));
    expect(await loader.load()).toMatchObject({ kind: 'ready', snapshot: { version: 'OLD' } });
    expect(storage).toHaveBeenCalledWith('V$ROLLUP_VER', 'OLD');
    await fetchRollupVersion();
    expect(localStorage.getItem('V$ROLLUP_VER')).toBe('OLD');
    expect(request).toHaveBeenCalledTimes(1);
});

test('an old session finishing late cannot run a second lookup or overwrite the new hint', async () => {
    invalidateRequestSession();
    let finish!: (v: unknown) => void;
    const slow = new Promise(resolve => { finish = resolve; });
    (request as unknown as jest.Mock).mockResolvedValueOnce(slow).mockResolvedValueOnce({ success: true, data: { rows: [[1]] } });
    const tables = jest.fn(async (version: string) => ({ version, db: 'B', tables: [] as never[] }));
    const a = createRollupLoader(fetchRollupVersion, tables).load();
    await Promise.resolve();
    await Promise.resolve();
    invalidateRequestSession();
    const b = createRollupLoader(fetchRollupVersion, tables).load();
    await Promise.resolve();
    await Promise.resolve();
    finish({ status: 500, data: { success: false, reason: 'MACHCLI-ERR-2056, Column name (DATABASE_ID) not found.' } });
    expect(await a).toMatchObject({ kind: 'failed' });
    expect(await b).toMatchObject({ kind: 'ready', snapshot: { version: 'RECENT' } });
    expect(tables).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('V$ROLLUP_VER')).toBe('RECENT');
});

test.each([1, 2])('switching sessions %i tick(s) into a cached probe starts only the new table lookup', async ticks => {
    invalidateRequestSession();
    jest.mocked(request).mockResolvedValueOnce({
        status: 500, data: { success: false, reason: 'MACHCLI-ERR-2056, Column name (DATABASE_ID) not found.' },
    }).mockResolvedValueOnce({ success: true, data: { rows: [[1]] } });
    await expect(fetchRollupVersion()).resolves.toBe('OLD');
    const tables = jest.fn(async (version: string) => ({ version, db: 'B', tables: [] as never[] }));
    const load = () => createRollupLoader(fetchRollupVersion, tables).load();
    const old = load();
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    invalidateRequestSession();
    localStorage.clear();
    const writes = jest.spyOn(Storage.prototype, 'setItem');
    const [previous, current] = await Promise.all([old, load()]);
    expect(tables.mock.calls).toEqual([['RECENT']]);
    expect(writes.mock.calls).toEqual([['V$ROLLUP_VER', 'RECENT']]);
    expect(previous.kind).toBe('failed');
    expect(current).toMatchObject({ kind: 'ready', snapshot: { version: 'RECENT' } });
    expect(localStorage.getItem('V$ROLLUP_VER')).toBe('RECENT');
});

test.each(['scheduled version', 'cached database', 'pending database'])('a session switch during %s sends only one new version and list request', async stage => {
    invalidateRequestSession();
    const calls: { session: number; kind: string }[] = [];
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const readingDatabase = new Promise<void>(resolve => { started = resolve; });
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => {
        const sql = decodeURIComponent(url);
        if (sql.includes('V$DATABASES')) {
            started();
            if (stage === 'pending database') await delayed;
            return { success: true, data: { rows: [[1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1]] } };
        }
        const version = sql.includes('count(DATABASE_ID)');
        calls.push({ session: getRequestSession(), kind: version ? 'version' : 'list' });
        return { success: true, data: { rows: version ? [[1]] : [['SYS', 'MACHBASEDB.TAG', 60, 'VALUE', 0]] } };
    });
    if (stage !== 'scheduled version') await fetchRollupVersion();
    if (stage === 'cached database') await requireCurrentDatabase();
    const loader = createRollupLoader(fetchRollupVersion, getRollupTableList);
    const previous = loader.load();
    if (stage === 'pending database') await readingDatabase;
    else {
        // The version probe is queued on tick one. A cached version enters the DB await on tick four.
        const ticks = stage === 'scheduled version' ? 1 : 4;
        for (let i = 0; i < ticks; i++) await Promise.resolve();
    }
    invalidateRequestSession();
    const session = getRequestSession();
    const next = loader.load();
    release();
    expect(await previous).toMatchObject({ kind: 'failed' });
    const ready = await next;
    expect(ready).toMatchObject({ kind: 'ready', snapshot: { version: 'RECENT', db: 'MACHBASEDB' } });
    expect(loader.read()).toBe(ready);
    expect(calls.filter(call => call.session === session)).toEqual([{ session, kind: 'version' }, { session, kind: 'list' }]);
});

test.each([401, 500, 'cancel', 'success'])('a late database probe (%s) cannot supply or clear the next login’s first rollup load', async outcome => {
    invalidateRequestSession();
    const first = getRequestSession();
    const calls: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const readingA = new Promise<void>(resolve => { started = resolve; });
    let entered!: () => void;
    const loadingB = new Promise<void>(resolve => { entered = resolve; });
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => {
        const sql = decodeURIComponent(url);
        const db = getRequestSession() === first ? 'A' : 'B';
        if (sql.includes('count(DATABASE_ID)')) return { success: true, data: { rows: [[1]] } };
        if (sql.includes('V$DATABASES')) {
            calls.push(db + ':database');
            if (db === 'A') {
                started();
                await wait;
                if (outcome === 'cancel') throw new CanceledError('Login session changed.');
                if (typeof outcome === 'number') return { status: outcome, data: { success: false, reason: 'failed' } };
            }
            return { success: true, data: { rows: [[db === 'A' ? 1 : 2, db, 'ACTIVE', 'READ_WRITE', 1, 1]] } };
        }
        calls.push(db + ':list');
        return { success: true, data: { rows: [['SYS', db + '.TAG', 60, 'VALUE', 0]] } };
    });
    const loader = createRollupLoader(fetchRollupVersion, version => {
        const result = getRollupTableList(version);
        if (getRequestSession() !== first) entered();
        return result;
    });
    const a = loader.load();
    await readingA;
    invalidateRequestSession();
    const b = loader.load();
    await loadingB;
    release();
    expect((await a).kind).toBe('failed');
    const ready = await b;
    expect(ready).toMatchObject({ kind: 'ready', snapshot: { db: 'B', version: 'RECENT' } });
    expect(loader.read()).toBe(ready);
    await expect(requireCurrentDatabase()).resolves.toEqual({ id: '2', name: 'B' });
    expect(getDatabases().map(db => db.name)).toEqual(['B']);
    expect(calls).toEqual(['A:database', 'B:database', 'B:list']);
});

test('a completed database probe belongs to one login only', async () => {
    const calls: number[] = [];
    jest.mocked(request).mockImplementation(async () => {
        calls.push(getRequestSession());
        return { success: true, data: { rows: [[calls.length, 'DB' + calls.length, 'ACTIVE', 'READ_WRITE', 1, 1]] } };
    });
    await expect(requireCurrentDatabase()).resolves.toEqual({ id: '1', name: 'DB1' });
    invalidateRequestSession();
    await expect(requireCurrentDatabase()).resolves.toEqual({ id: '2', name: 'DB2' });
    expect(calls).toHaveLength(2);
});

const token = (sub: string, revision = 1) => 'mock.' + btoa(JSON.stringify({ sub, revision })) + '.test';

test('authentication isolates the database probe while token rotation keeps it shared', async () => {
    const query = jest.mocked(request).mockReset().mockResolvedValue({ success: true, data: { rows: [[2, 'B', 'ACTIVE', 'READ_WRITE', 1, 1]] } });
    let finish!: () => void;
    query.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { finish = resolve; });
        return { status: 500, data: { success: false, reason: 'failed' } };
    });
    const anonymous = requireCurrentDatabase().catch(() => undefined);
    localStorage.setItem('accessToken', token('B'));
    const first = requireCurrentDatabase();
    localStorage.setItem('accessToken', token('B', 2));
    const rotated = requireCurrentDatabase();
    finish();
    await expect(anonymous).resolves.toBeUndefined();
    await expect(first).resolves.toEqual({ id: '2', name: 'B' });
    expect(rotated).toBe(first);
    expect(requireCurrentDatabase()).toBe(first);
    expect(query).toHaveBeenCalledTimes(2);
});

test('the public catalogue still shares one unauthenticated request across login changes', async () => {
    const original = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
        status: 200, ok: true, json: async () => ({ success: true, data: { rows: [[1, 'PUBLIC_DB', 'ACTIVE', 'READ_WRITE', 1, 1]] } }),
    });
    try {
        const first = publicCatalogue.requireCurrentDatabase();
        invalidateRequestSession();
        localStorage.setItem('accessToken', 'B');
        expect(publicCatalogue.requireCurrentDatabase()).toBe(first);
        await expect(first).resolves.toEqual({ id: '1', name: 'PUBLIC_DB' });
        await expect(publicCatalogue.ensureCurrentDatabase()).resolves.toEqual({ id: '1', name: 'PUBLIC_DB' });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/db\/query\?/), { method: 'GET', headers: { Accept: 'application/json' } });
    } finally {
        global.fetch = original;
        publicCatalogue.__resetCurrentDatabaseResolver();
    }
});

test('reusing a loader after login ignores a stale table response even if it arrives last', async () => {
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const tables = jest.fn(async (version: string) => {
        if (version === 'OLD') {
            started();
            await wait;
        }
        return { version, db: version === 'OLD' ? 'A' : 'B', tables: [] as never[] };
    });
    const version = jest.fn().mockResolvedValueOnce('OLD').mockResolvedValueOnce('RECENT');
    const loader = createRollupLoader(version, tables);
    const first = loader.load();
    await pending;
    expect(tables).toHaveBeenCalledWith('OLD');
    invalidateRequestSession();
    const next = loader.load();
    expect(next).not.toBe(first);
    expect(loader.load()).toBe(next);
    const ready = await next;
    expect(ready).toMatchObject({ kind: 'ready', snapshot: { version: 'RECENT', db: 'B' } });
    finish();
    expect(await first).toMatchObject({ kind: 'failed' });
    expect(loader.read()).toBe(ready);
});

test('a rejected probe from the old session leaves the current request and cached version intact', async () => {
    let session = 1;
    let fail!: (reason: Error) => void;
    let finish!: (result: unknown) => void;
    const query = jest.fn()
        .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const probe = createVersionProbe(query, () => session);
    const a = probe();
    await Promise.resolve();
    session++;
    const b = probe();
    fail(new Error('late network failure'));
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    expect(probe()).toBe(b);
    finish({ svrState: true, svrData: { rows: [[0]] } });
    await expect(b).resolves.toBe('RECENT');
    await expect(probe()).resolves.toBe('RECENT');
    expect(query).toHaveBeenCalledTimes(2);
});
