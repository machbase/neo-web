import { NoAnswerError, readRows, StatementError } from '@/api/repository/sysTable';
import { accountKey } from '@/components/newBoard/layout/newTabStorage';
import { STATZ_TABLE } from '@/components/newBoard/serverMetrics';
import { useRead } from '../catalog/useRead';

export type MetricsAccess = 'checking' | 'yes' | 'no' | 'unanswered';

/** Each account's answer, kept as long as the page. SYS is never refused: the reading itself tells what goes wrong. */
const sAnswers = new Map<string, 'yes' | 'no'>([['SYS', 'yes']]);

/** Whether this account can read the server's metrics. Unlike the New tab's check (newBoard/widgetAccess), no answer is not a no: `askAgain` asks again. */
export const useMetricsAccess = (): { access: MetricsAccess; askAgain: () => void } => {
    const sAccount = accountKey();
    const { loading, reload } = useRead(sAnswers.has(sAccount) ? null : sAccount, async () => {
        try {
            await readRows(`SELECT NAME FROM ${STATZ_TABLE} LIMIT 1`);
            sAnswers.set(sAccount, 'yes');
        } catch (aError) {
            if (!(aError instanceof StatementError) || aError instanceof NoAnswerError) throw aError;
            sAnswers.set(sAccount, 'no');
        }
    });
    return { access: sAnswers.get(sAccount) ?? (loading ? 'checking' : 'unanswered'), askAgain: reload };
};
