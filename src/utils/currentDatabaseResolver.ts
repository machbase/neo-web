import { CurrentDatabase, DatabaseEntry, LEGACY_DATABASE, getCurrentDatabase, normalizeDatabaseId, resetCurrentDatabase, setCurrentDatabase, setDatabases } from '@/utils/currentDatabaseState';

/**
 * Resolving which logical database a session is talking to — the logic, over a given transport.
 *
 * Resolution is lazy and memoised rather than run at boot. Boot-time initialisation looked
 * tempting — the `V$ROLLUP_VER` probe in `src/view/Home/Home.tsx` does exactly that — but it is
 * bypassable: `/view/*` renders DashboardView without ever mounting Home. Resolving on first use
 * means there is no boot site to forget, and no window in which one caller races another's
 * in-flight probe: callers in the same session await the same promise.
 *
 * The transport is a parameter because the two trees do not share one. The editor sends a bearer
 * token to `/web/api/query`; the public dashboard is unauthenticated and goes to `/db/query`.
 * That is not a stylistic difference — measured against a v8.7 server, `/web/api/query` without a
 * token answers `401 missing authorization header`, and a resolver that swallowed that would
 * leave every public board believing it was on a pre-v8.7 single-database server: SQL scoped to
 * `DATABASE_ID = -1` returns nothing, and `getRollupTableList` falls back to a join that yields a
 * NULL `root_table`. `src/utils/dashboardBaseMinMax.ts` splits its fetchers for the same reason.
 *
 * Only Neo's missing-table response proves that V$DATABASES is unavailable.
 * Keep the last catalogue on a transient failure and let the next caller retry.
 */

/** The shape both trees' query helpers already return, narrowed to what the resolver reads. */
export type CurrentDatabaseQuery = (aSql: string) => Promise<{ svrState?: boolean; svrReason?: unknown; status?: number; svrData?: { rows?: any[][] } } | undefined>;

/**
 * Every database the server knows, with the two attributes the tree needs about databases it is
 * not connected to: `KIND` (`ACTIVE` / `MOUNTED`) and `ACCESS_MODE` (`READ_WRITE` / `READ_ONLY`).
 * Those, not identity, decide whether a table may be written to.
 *
 * `DATABASE_ID` is read as the plain column. It used to go through `TO_CHAR`: v8.7 tagged a
 * mounted database's id in bit 62, so `MOUNT_DDD` reported `4611686018427387913` — past
 * `Number.MAX_SAFE_INTEGER`, so `JSON.parse` handed it over already rounded and writing it back
 * into SQL matched no rows. The server now generates ids inside int32 and the tag has moved to
 * bit 30: measured on engine dev-4158, a mounted `AA2` reports `1073741825` (2^30 + 1), which
 * survives JSON exactly. Ids are still carried as text (see `DatabaseId`) — `normalizeDatabaseId`
 * absorbs the number form this column now returns.
 *
 * `KIND` leads the ordering so mounted backups sit below the active databases — they are
 * read-only attachments, not places to work, and the tree renders this list in order.
 *
 * `DATABASE_ID` breaks the tie, which means the active group reads in creation order. That is
 * the useful property here rather than an accident of the key: MACHBASEDB is always first
 * because it always existed, and a database you just created lands at the bottom of the active
 * group — the one place you would look for it. Alphabetical by NAME was the alternative and
 * scans better in a long list, but it scatters new databases into the middle and pushes
 * MACHBASEDB below anything named earlier, and MACHBASEDB is where every session starts.
 *
 * Some tie-break is required either way: `KIND` alone leaves the active group in whatever order
 * the server happens to return (measured: MACHBASEDB, FACTORY_C, FACTORY_B, FACTORY_A), which
 * would move the tree around between refreshes.
 *
 * That tie-break needs the plain column rather than an aliased expression. `TO_CHAR(DATABASE_ID)
 * as DATABASE_ID` makes `order by DATABASE_ID` bind to the alias and sort as text — measured,
 * that returned `1, 1073741825, 2, 5, 6`. Harmless while every active id is one digit, wrong the
 * moment a server holds ten of them.
 *
 * `CAN_USE` is the server's own answer to "may this session make this database its target", and it
 * is not derivable from the other columns: measured on v8.7 as SYS, a MOUNTED database reports
 * `CAN_USE = 0` while its STATE is still NORMAL, and `use()` on it fails with
 * *MACHCLI-ERR-2840, Database (AA2) is not an active database.*
 *
 * Columns are named rather than `select *`. The view carries three more — TABLESPACE_ID,
 * SOURCE_DATABASE_ID, STATE — that nothing here reads, and naming them keeps the row indices
 * below tied to this statement rather than to whatever order the view happens to declare.
 */
const RESOLVE_SQL = 'select DATABASE_ID, NAME, KIND, ACCESS_MODE, IS_DEFAULT, CAN_USE from V$DATABASES order by KIND, DATABASE_ID';

/**
 * Builds the resolver over one tree's transport.
 *
 * The memo lives in this closure rather than in module scope so the two trees cannot resolve each
 * other's probe. The *state* they write to is deliberately shared (`currentDatabaseState`) —
 * there is only ever one of these trees on a page, and render-time consumers import the state
 * module directly.
 */
export const createCurrentDatabaseResolver = (aQuery: CurrentDatabaseQuery, getSession?: () => unknown) => {
    let session: unknown;
    let hasSession = false;
    let pending: Promise<CurrentDatabase> | undefined;
    let sequence = 0;

    const probe = async (issued: number, started: unknown, requireRows = false): Promise<CurrentDatabase> => {
        const result = await aQuery(RESOLVE_SQL);
        if (issued !== sequence || started !== getSession?.()) throw new Error('Superseded database probe');
        const reason = String(result?.svrReason ?? '');
        if (!result?.svrState || (result.status ?? 0) >= 400) {
            // Neo returns SQL errors as HTTP 500 too. An unrelated 500 is not evidence.
            if (requireRows || !/^(?:MACHCLI-)?ERR-2025,? Table V\$DATABASES does not exist\.?$/i.test(reason.trim())) {
                throw new Error(reason || 'V$DATABASES query failed');
            }
            setDatabases([]);
            setCurrentDatabase(LEGACY_DATABASE);
            return LEGACY_DATABASE;
        }
        const entries: DatabaseEntry[] = (result.svrData?.rows ?? []).map(row => ({
            id: normalizeDatabaseId(row[0]),
            name: String(row[1] ?? '').trim(),
            kind: String(row[2] ?? ''),
            accessMode: String(row[3] ?? ''),
            isDefault: Number(row[4]) === 1,
            canUse: Number(row[5]) === 1,
        }));
        const defaults = entries.filter(entry => entry.isDefault);
        const db = defaults[0];
        if (defaults.length !== 1 || !db.name || !/^[1-9]\d*$/.test(db.id) || db.kind !== 'ACTIVE') {
            throw new Error('V$DATABASES returned no valid default database');
        }
        const current = { id: db.id, name: db.name };
        setDatabases(entries);
        setCurrentDatabase(current);
        return current;
    };

    const start = (refresh = false, requireRows = false) => {
        const started = getSession?.();
        if (!hasSession) {
            session = started;
            hasSession = true;
        } else if (started !== session) {
            session = started;
            pending = undefined;
            resetCurrentDatabase();
        }
        if (!refresh && pending) return pending;
        const issued = ++sequence;
        pending = probe(issued, started, requireRows).catch(error => {
            // Follow a newer refresh only within the login that started this read.
            if (sequence !== issued && pending && started === session && started === getSession?.()) return pending;
            if (sequence === issued) pending = undefined;
            throw error;
        });
        return pending;
    };
    // Catalogue readers can continue to display the last known value. SQL
    // generation requiring proof must use the rejecting variant instead.
    const readCatalogue = (refresh = false) => {
        const request = start(refresh);
        // start clears the previous login's state before issuing a new probe.
        // A late failure must never read the next login's catalogue.
        const fallback = getCurrentDatabase();
        return request.catch(() => fallback);
    };
    return {
        requireCurrentDatabase: () => start(),
        ensureCurrentDatabase: () => readCatalogue(),
        refreshDatabases: () => readCatalogue(true),
        /** A newer catalogue refresh may supply fresh rows, but never a legacy fallback. */
        verifyDatabases: async () => {
            const started = getSession?.();
            const current = await start(true, true).catch(() => undefined);
            if (!current || current.id === LEGACY_DATABASE.id || started !== getSession?.()) throw new Error('current database probe failed');
            return current;
        },
        reset: () => { sequence++; pending = undefined; },
    };
};
