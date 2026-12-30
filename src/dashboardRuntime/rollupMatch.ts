import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { findRollupColumnMatch, getRollupColumnNameCandidates } from '@/utils/rollupColumnCandidates';
import { ADMIN_ID } from '@/utils/dashboardTypes/sqlTypes';
import { isEmpty } from '@/utils/isEmpty';

export const getRollupMatch = (aRollups: any, aTableName: string, aInterval: number, aColumnName: string, aJsonKey?: string) => {
    if (!aRollups) return undefined;
    const snapshot = typeof aRollups?.version === 'string' && typeof aRollups?.db === 'string' ? aRollups : undefined;
    const sRollupVersion = snapshot?.version ?? localStorage.getItem('V$ROLLUP_VER');
    const tables = snapshot?.tables ?? aRollups;
    const sSplitTableName = aTableName.split('.');
    let sUserName: string = ADMIN_ID.toUpperCase();
    // A name that carries its database supplies the prefix itself; a shorter one — which is
    // what a dashboard saved before v8.7 holds — means the database this session is in. The
    // literal 'MACHBASEDB' this replaced was the same thing only while a server held one
    // database: on a server whose current database is FACTORY_A it looked up
    // `MACHBASEDB.SENSOR`, a key the rollup map does not contain, and the panel scanned raw
    // data instead of reading the rollup. Pre-v8.7 and before the probe settles this still
    // answers MACHBASEDB, so those servers are unaffected.
    let sDBNM: string = snapshot?.db ?? getCurrentDatabaseName();
    if (sSplitTableName.length > 2) sDBNM = sSplitTableName.at(-3) as string;
    let sTableName: string = sSplitTableName.at(-1) as string;
    if (sSplitTableName.length > 1) sUserName = sSplitTableName.at(-2) as string;

    // OLD version does not support MOUNTED DB
    if (sRollupVersion === 'OLD' && sSplitTableName.length > 2 && sDBNM.toUpperCase() !== 'MACHBASEDB') {
        return undefined;
    }

    // Anything but `'OLD'` — an absent version included. `getRollupTableList` builds the map's
    // keys on exactly that condition, so asking `=== 'RECENT'` here split the two apart whenever
    // the version had not been probed: the map held `MACHBASEDB.SENSOR` while the lookup asked
    // for `SENSOR`, and every rollup silently missed.
    //
    // Absent is a normal state, not a corner: opening a shared `/view/...` link clears the flag
    // with the tokens (Routes.tsx) and the post-login redirect returns straight to `/view/...`
    // (Login.tsx), never mounting the one component that probes.
    if (sRollupVersion !== 'OLD') sTableName = sDBNM + '.' + sTableName;
    const sUserNameCandidates = Array.from(new Set([sUserName, sUserName.toUpperCase()]));
    const sTableNameCandidates = Array.from(new Set([sTableName, sTableName.toUpperCase()]));
    const sTableRollups = sUserNameCandidates
        .flatMap((aUserName) => sTableNameCandidates.map((aTableName) => tables?.[aUserName]?.[aTableName]))
        .find((aTableRollups) => aTableRollups);
    if (isEmpty(tables) || !sTableRollups) return undefined;

    return findRollupColumnMatch(sTableRollups, getRollupColumnNameCandidates(aColumnName, aJsonKey), aInterval);
};

export const isRollup = (aRollups: any, aTableName: string, aInterval: number, aColumnName: string, aJsonKey?: string) => {
    return !!getRollupMatch(aRollups, aTableName, aInterval, aColumnName, aJsonKey);
};
export const isRollupExt = (aRollups: any, aTableName: string, aInterval: any, aColumnName = 'VALUE', aJsonKey?: string) => {
    return getRollupMatch(aRollups, aTableName, aInterval, aColumnName, aJsonKey)?.extType ?? 0;
};
