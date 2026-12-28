import { createCurrentDatabaseResolver, type CurrentDatabaseQuery } from './currentDatabaseResolver';
import { getCurrentDatabaseName, getDatabases, isDatabaseWritable, resetCurrentDatabase } from './currentDatabaseState';

// The public markdown renderer imports the ESM-only Mermaid package.
jest.mock('mermaid', () => ({ initialize: jest.fn(), run: jest.fn() }));

/**
 * The resolver's caching contract, which the DB Explorer's refresh now depends on.
 *
 * Rows are shaped as `V$DATABASES` returns them, in the column order `RESOLVE_SQL` names:
 * DATABASE_ID, NAME, KIND, ACCESS_MODE, IS_DEFAULT, CAN_USE. A mounted id carries the bit-30 tag
 * the server puts there (measured on v8.7: a mounted `ZZPROBE` reports 1073741828).
 */
const ACTIVE_ONLY = [
    [1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1],
    [2, 'FACTORY_A', 'ACTIVE', 'READ_WRITE', 0, 1],
];
const WITH_MOUNT = [...ACTIVE_ONLY, [1073741828, 'ZZPROBE', 'MOUNTED', 'READ_ONLY', 0, 1]];

const ok = (aRows: any[][]) => ({ svrState: true, svrData: { rows: aRows } });

/** A query that answers whatever the current script says, and counts how often it was asked. */
const scripted = (aReplies: (() => ReturnType<CurrentDatabaseQuery>)[]) => {
    let sCalls = 0;
    const query: CurrentDatabaseQuery = () => {
        const sReply = aReplies[Math.min(sCalls, aReplies.length - 1)];
        sCalls += 1;
        return sReply();
    };
    return { query, calls: () => sCalls };
};

beforeEach(() => resetCurrentDatabase());

test('Routes and PublicApp can load when the browser blocks local storage', () => {
    const storage = jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('storage policy', 'SecurityError');
    });
    try {
        jest.isolateModules(() => {
            jest.requireActual('@/Routes');
            jest.requireActual('@/public-dashboard/PublicApp');
        });
    } finally {
        storage.mockRestore();
    }
});

test('the resolver reads the session only when a query starts', async () => {
    const getSession = jest.fn(() => 1);
    const resolver = createCurrentDatabaseResolver(async () => ok(ACTIVE_ONLY), getSession);
    expect(getSession).not.toHaveBeenCalled();
    await resolver.requireCurrentDatabase();
    expect(getSession).toHaveBeenCalled();
});

test('an editor catalogue read falls back safely when storage access is denied', async () => {
    const catalogue = jest.requireActual<typeof import('@/api/repository/currentDatabase')>('@/api/repository/currentDatabase');
    const storage = jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('storage policy', 'SecurityError');
    });
    try {
        await expect(catalogue.ensureCurrentDatabase()).resolves.toEqual({ id: '-1', name: 'MACHBASEDB' });
        await expect(catalogue.requireCurrentDatabase()).rejects.toMatchObject({ name: 'SecurityError' });
    } finally {
        storage.mockRestore();
    }
});

describe('ensureCurrentDatabase', () => {
    test('asks once and shares the answer, so concurrent callers cannot race', async () => {
        const sQuery = scripted([async () => ok(ACTIVE_ONLY)]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await Promise.all([sResolver.ensureCurrentDatabase(), sResolver.ensureCurrentDatabase()]);
        await sResolver.ensureCurrentDatabase();

        expect(sQuery.calls()).toBe(1);
        expect(getDatabases().map((aDb) => aDb.name)).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });

    test('does not cache a failure — the next caller tries again', async () => {
        const sQuery = scripted([
            async () => {
                throw new Error('unreachable');
            },
            async () => ok(ACTIVE_ONLY),
        ]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        expect(getDatabases()).toEqual([]);
        expect(getCurrentDatabaseName()).toBe('MACHBASEDB');

        await sResolver.ensureCurrentDatabase();
        expect(sQuery.calls()).toBe(2);
        expect(getDatabases()).toHaveLength(2);
    });
});

describe('refreshDatabases', () => {
    test('re-reads the catalogue, which is what the explorer refresh is for', async () => {
        const sQuery = scripted([async () => ok(ACTIVE_ONLY), async () => ok(WITH_MOUNT)]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        expect(getDatabases().map((aDb) => aDb.name)).not.toContain('ZZPROBE');

        // A database mounted from another session — the case where only F5 used to help.
        await sResolver.refreshDatabases();
        expect(getDatabases().map((aDb) => aDb.name)).toContain('ZZPROBE');
        expect(getDatabases().find((aDb) => aDb.name === 'ZZPROBE')?.kind).toBe('MOUNTED');
    });

    test('drops a database that is gone, so an unmounted node can stop being rendered', async () => {
        const sQuery = scripted([async () => ok(WITH_MOUNT), async () => ok(ACTIVE_ONLY)]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        await sResolver.refreshDatabases();

        expect(getDatabases().map((aDb) => aDb.name)).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });

    test('hands the fresh probe to the callers that follow it, not a second round trip', async () => {
        // This is what lets `getDatabaseList` await the refresh and then call `getTableList`,
        // which awaits `ensureCurrentDatabase()` of its own to build its SQL.
        const sQuery = scripted([async () => ok(ACTIVE_ONLY), async () => ok(WITH_MOUNT)]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        await sResolver.refreshDatabases();
        await sResolver.ensureCurrentDatabase();

        expect(sQuery.calls()).toBe(2);
        expect(getDatabases().map((aDb) => aDb.name)).toContain('ZZPROBE');
    });

    test('keeps the catalogue it already had when the probe fails', async () => {
        // Emptying it would answer "not writable" for every database, greying out DROP, metadata
        // editing and rollup across the whole explorer with nothing on screen to explain it.
        const sQuery = scripted([
            async () => ok(ACTIVE_ONLY),
            async () => {
                throw new Error('unreachable');
            },
            async () => ok(WITH_MOUNT),
        ]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        await sResolver.refreshDatabases();

        expect(getDatabases().map((aDb) => aDb.name)).toEqual(['MACHBASEDB', 'FACTORY_A']);
        expect(isDatabaseWritable('2')).toBe(true);

        // And the memo is dropped, so the next reader retries rather than serving the stale list
        // for the rest of the page's life.
        await sResolver.ensureCurrentDatabase();
        expect(sQuery.calls()).toBe(3);
        expect(getDatabases().map((aDb) => aDb.name)).toContain('ZZPROBE');
    });

    test('an empty result is left alone too — it is "could not ask", not "no databases"', async () => {
        // A pre-v8.7 server has no `V$DATABASES`; a v8.7 one never answers zero rows.
        const sQuery = scripted([async () => ok(ACTIVE_ONLY), async () => ok([])]);
        const sResolver = createCurrentDatabaseResolver(sQuery.query);

        await sResolver.ensureCurrentDatabase();
        await sResolver.refreshDatabases();

        expect(getDatabases().map((aDb) => aDb.name)).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });
});

test.each([
    { svrState: false, status: 500, svrReason: 'Internal Server Error' },
    { svrState: false, svrReason: 'Network error' },
    { svrState: false },
    ok([]), ok([ACTIVE_ONLY[1]]), ok([[null, 'bad', 'ACTIVE', '', 1, 1]]),
])('an unproven database result is never memoised (%#)', async failure => {
    const probe = scripted([async () => failure, async () => ok(WITH_MOUNT)]);
    const resolver = createCurrentDatabaseResolver(probe.query);
    await resolver.ensureCurrentDatabase();
    expect(getDatabases()).toEqual([]);
    await resolver.ensureCurrentDatabase();
    expect(probe.calls()).toBe(2);
    expect(getDatabases()).toHaveLength(3);
});

test('late ensure(A) cannot overwrite refresh(B)', async () => {
    let finish!: (value: ReturnType<typeof ok>) => void;
    const probe = scripted([() => new Promise(resolve => { finish = resolve; }), async () => ok([[2, 'B', 'ACTIVE', 'READ_WRITE', 1, 1]])]);
    const resolver = createCurrentDatabaseResolver(probe.query);
    const late = resolver.ensureCurrentDatabase();
    await resolver.refreshDatabases();
    finish(ok(ACTIVE_ONLY));
    expect((await late).name).toBe('B');
    expect(getCurrentDatabaseName()).toBe('B');
    expect(getDatabases()).toHaveLength(1);
});

test.each(['ensureCurrentDatabase', 'refreshDatabases'] as const)('%s never hands a late caller the next login’s database', async read => {
    let session = 1;
    let finish!: (value: ReturnType<typeof ok>) => void;
    const probe = scripted([
        () => new Promise(resolve => { finish = resolve; }),
        async () => ok([[2, 'B', 'ACTIVE', 'READ_WRITE', 1, 1]]),
    ]);
    const resolver = createCurrentDatabaseResolver(probe.query, () => session);
    const late = resolver[read]();
    session++;
    await expect(resolver.requireCurrentDatabase()).resolves.toEqual({ id: '2', name: 'B' });
    finish(ok(ACTIVE_ONLY));
    await expect(late).resolves.toEqual({ id: '-1', name: 'MACHBASEDB' });
    expect(getCurrentDatabaseName()).toBe('B');
    expect(probe.calls()).toBe(2);
});

test('only a confirmed missing V$DATABASES table proves a legacy database', async () => {
    const probe = scripted([
        async () => ({ status: 500, svrState: false, svrReason: 'MACHCLI-ERR-2025, Table OTHER does not exist.' }),
        async () => ({ status: 500, svrState: false, svrReason: 'MACHCLI-ERR-2025, Table V$DATABASES does not exist.' }),
    ]);
    const resolver = createCurrentDatabaseResolver(probe.query);
    await expect(resolver.requireCurrentDatabase()).rejects.toThrow('Table OTHER');
    await expect(resolver.requireCurrentDatabase()).resolves.toEqual({ id: '-1', name: 'MACHBASEDB' });
    await resolver.ensureCurrentDatabase();
    expect(probe.calls()).toBe(2);
});
