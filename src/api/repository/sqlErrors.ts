import { getRequestSession } from '@/api/core/requestSession';
import { sqlHistoryText } from '@/utils/sqlHistoryText';
import type { EditorRun } from './queryHistory';

// The SQL that failed since this browser signed in (#1610). In memory only: gone with the login, and with the page.

export interface SqlError {
    id: number;
    at: number;
    /** As it was run. It and the error are empty when it may hold a password or a key: that is not kept, not even here. */
    sql: string;
    error: string;
}

export const MAX_SQL_ERRORS = 20;

const NONE: readonly SqlError[] = [];
let sErrors = NONE;
let sLogin = getRequestSession();
let sLastId = 0;
const sListeners = new Set<() => void>();

/** Newest first. */
export const getSqlErrors = (): readonly SqlError[] => {
    if (sLogin !== getRequestSession()) {
        sLogin = getRequestSession();
        sErrors = NONE;
    }
    return sErrors;
};

export const onSqlErrors = (aListener: () => void) => {
    sListeners.add(aListener);
    return () => void sListeners.delete(aListener);
};

export const keepSqlError = ({ status, at, sql, error = '' }: Pick<EditorRun, 'status' | 'at' | 'sql' | 'error'>) => {
    if (status !== 'failed') return;
    const sKept = sqlHistoryText(sql).text ? { sql, error } : { sql: '', error: '' };
    sErrors = [{ id: ++sLastId, at, ...sKept }, ...getSqlErrors()].slice(0, MAX_SQL_ERRORS);
    sListeners.forEach((aListener) => aListener());
};
