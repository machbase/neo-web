import { ROLLUP_EXT_TYPE_BY_COLUMN } from '@/utils/rollupColumnCandidates';
import type { CurrentDatabase } from '@/utils/currentDatabaseState';
import type { RollupSnapshot } from './boardStartup';

export function rollupSql(sRollupVersion: string, logical: boolean) {
    // v8.7 gave v$rollup a DATABASE_NAME column. The old shape reached into
    // V$STORAGE_MOUNT_DATABASES, which names only mounted backups — on v8.7 that join matches
    // nothing for an ordinary table and every root_table came back NULL.
    let sUrl = logical
        ? `select t1.user_name as user_name,
  t1.database_name || '.' || t1.root_table as root_table,
  t1.interval_time as interval_time, t1.column_name as column_name, t1.ext_type as ext_type
from (
  select v.database_name, u.name as user_name, root_table, interval_time, column_name, ext_type
  from v$rollup as v, m$sys_users as u
  where v.user_id = u.user_id
  group by v.database_name, root_table, interval_time, user_name, column_name, ext_type
) as t1
order by user_name, root_table asc, interval_time desc`
        : `select t1.user_name as user_name,
  case when t1.database_id = -1 then 'MACHBASEDB' else t2.MOUNTDB end || '.' || t1.root_table as root_table,
  t1.interval_time as interval_time, t1.column_name as column_name, t1.ext_type as ext_type
from (
  select v.database_id, u.name as user_name, root_table, interval_time, column_name, ext_type
  from v$rollup as v, m$sys_users as u
  where v.user_id = u.user_id
  group by v.database_id, root_table, interval_time, user_name, column_name, ext_type
) as t1 LEFT OUTER JOIN V$STORAGE_MOUNT_DATABASES as t2 ON (t1.database_id = t2.BACKUP_TBSID)
order by user_name, root_table asc, interval_time desc`;

    if (sRollupVersion === 'OLD')
        sUrl = `select u.name as user_name, root_table, interval_time, column_name, ext_type
from v$rollup as v, m$sys_users as u
where v.user_id = u.user_id
group by root_table, interval_time, user_name, column_name, ext_type
order by user_name, root_table asc, interval_time desc`;

    return sUrl;
}

export function readRollupSnapshot(response: any, version: string, database: CurrentDatabase): RollupSnapshot {
    const rows = response?.data?.rows;
    if (response?.status >= 400 || response?.success !== true || response?.svrState === false || response?.error || response instanceof Error || !Array.isArray(rows)) {
        throw new Error(response?.data?.reason ?? response?.reason ?? response?.message ?? response?.error ?? 'V$ROLLUP query failed');
    }
    // Preserve the legacy arrays with named properties. JSON drops those properties.
    const tables = Object.create(null);
    for (const [user, table, value, column, ext] of rows) {
        const series = (tables[user] ??= Object.create(null));
        const entry = (series[table] ??= []);
        const byColumn = (entry[ROLLUP_EXT_TYPE_BY_COLUMN] ??= Object.create(null));
        (entry.EXT_TYPE ??= []).push(ext);
        (byColumn[column] ??= []).push(ext);
        (entry[column] ??= []).push(value);
    }
    return Object.freeze({ tables: freeze(rows.length ? tables : []), version, db: database.name });
}

function freeze(value: any): any {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}
