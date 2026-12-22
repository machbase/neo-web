import { getRequestSession } from '@/api/core/requestSession';
import { keepSqlError, getSqlErrors, MAX_SQL_ERRORS, onSqlErrors } from './sqlErrors';

jest.mock('@/api/core/requestSession', () => ({ ...jest.requireActual('@/api/core/requestSession'), getRequestSession: jest.fn(() => 'first') }));
const signIn = (aSession: string) => (getRequestSession as jest.Mock).mockReturnValue(aSession);

const fail = (sql: string) => keepSqlError({ status: 'failed', at: 1, sql, error: 'no' });

describe('failed SQL of this sign-in', () => {
    beforeEach(() => {
        signIn(`login-${Math.random()}`);
    });

    it('keeps the newest ones first, and no more than the limit', () => {
        for (let i = 0; i < MAX_SQL_ERRORS + 3; i += 1) fail(`SELECT ${i}`);
        expect(getSqlErrors()).toHaveLength(MAX_SQL_ERRORS);
        expect(getSqlErrors()[0].sql).toBe(`SELECT ${MAX_SQL_ERRORS + 2}`);
        expect(getSqlErrors()).toBe(getSqlErrors());
    });

    it('leaves out the runs that did not fail', () => {
        keepSqlError({ status: 'completed', at: 1, sql: 'SELECT 1' });
        keepSqlError({ status: 'cancelled', at: 1, sql: 'SELECT 1' });
        expect(getSqlErrors()).toHaveLength(0);
    });

    it('keeps neither the text nor the error of SQL that holds a password', () => {
        fail("CREATE USER amy IDENTIFIED BY 'secret'");
        expect(getSqlErrors()[0]).toMatchObject({ sql: '', error: '' });
    });

    it('is empty after another sign-in, and tells its listeners', () => {
        const sListener = jest.fn();
        const stop = onSqlErrors(sListener);
        fail('SELECT 1');
        expect(sListener).toHaveBeenCalledTimes(1);
        stop();
        signIn('someone else');
        expect(getSqlErrors()).toHaveLength(0);
    });
});
