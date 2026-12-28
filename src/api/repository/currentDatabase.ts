import { fetchQuery } from '@/api/repository/database';
import { getRequestSession } from '@/api/core/requestSession';
import { createCurrentDatabaseResolver } from '@/utils/currentDatabaseResolver';
import { getDatabases } from '@/utils/currentDatabaseState';

/**
 * The editor's resolver: `/web/api/query` with the session's bearer token.
 *
 * The logic lives in `@/utils/currentDatabaseResolver` because the public dashboard needs the
 * same resolution over a different transport — see `src/public-dashboard/api/repository/currentDatabase.ts`.
 */
// Separate pre-login reads from authenticated ones, keeping the cache on token refresh.
const databaseSession = () => {
    const session = getRequestSession();
    try {
        return `${session}:${Boolean(localStorage.getItem('accessToken'))}`;
    } catch {
        return `${session}:false`;
    }
};
const sResolver = createCurrentDatabaseResolver(fetchQuery, databaseSession);

const listeners = new Set<() => void>();
export function subscribeDatabases(listener: () => void) {
    const session = databaseSession();
    let previous = getDatabases();
    const update = () => {
        const next = getDatabases();
        if (next === previous || session !== databaseSession()) return;
        previous = next;
        listener();
    };
    listeners.add(update);
    return () => { listeners.delete(update); };
}

// Any reader can recover a failed probe. Keep the resolver's shared promise intact.
const observeCatalogue = (read: typeof sResolver.ensureCurrentDatabase) => () => {
    const request = read();
    if (listeners.size) void request.then(() => listeners.forEach(update => update()), () => {});
    return request;
};

export const requireCurrentDatabase = observeCatalogue(sResolver.requireCurrentDatabase);
export const ensureCurrentDatabase = observeCatalogue(sResolver.ensureCurrentDatabase);

/** Re-read `V$DATABASES` — the SQL editor's database chip calls this every time it opens. */
export const refreshDatabases = observeCatalogue(sResolver.refreshDatabases);

/** Require a successful, nonempty probe before a destructive write. */
export const verifyDatabases = observeCatalogue(sResolver.verifyDatabases);

/** Test seam. Not used by application code. */
export const __resetCurrentDatabaseResolver = sResolver.reset;

export {
    getCurrentDatabase,
    getCurrentDatabaseId,
    getCurrentDatabaseName,
    hasLogicalDatabases,
    getDatabases,
    findDatabaseById,
    isDatabaseWritable,
    isMountedDatabase,
    isMountedDatabaseName,
    findDatabaseByName,
    normalizeDatabaseId,
    isSameDatabaseId,
} from '@/utils/currentDatabaseState';
export type { CurrentDatabase, DatabaseEntry, DatabaseId } from '@/utils/currentDatabaseState';
