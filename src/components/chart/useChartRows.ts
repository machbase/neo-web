import { useCallback, useEffect, useRef, useState } from 'react';
import { getTqlChart } from '@/api/repository/machiot';
import { getChartRequestFailureDetails, getFileRequestFailure } from '@/utils/fileRequestResult';
import { sqlChartRowsFormatter } from '@/utils/sqlFormatter';
import { CHART_ROWS, type ChartRun } from './sqlChart';

/** The request did not get to the server, or its answer did not come back: what the browser calls that is not a reason. */
const isUnanswered = (aAnswer: unknown) => !!getFileRequestFailure(aAnswer)?.transport;

export type ChartRows = { status: 'loading' } | { status: 'failed'; /** The server's own words; none when it did not answer. */ reason?: string } | { status: 'ready'; rows: ChartRun['rows'] };

/** The run's rows, asked for once: when the chart is first looked at, and again by `retry`. */
export const useChartRows = (aRun: ChartRun | undefined, aIsShown: boolean) => {
    const [sState, setState] = useState<{ run?: ChartRun; rows: ChartRows }>({ rows: { status: 'loading' } });
    const sAsked = useRef<{ run: ChartRun; abort: AbortController }>();

    const read = useCallback(async (run: ChartRun) => {
        sAsked.current?.abort.abort();
        const abort = new AbortController();
        sAsked.current = { run, abort };
        setState({ run, rows: { status: 'loading' } });
        let rows: ChartRows;
        try {
            const { text, env } = run.statement;
            const sAnswer: any = await getTqlChart(sqlChartRowsFormatter(text, run.timeZone, CHART_ROWS + 1, env), undefined, abort.signal);
            const sFailure = sAnswer?.data?.success && sAnswer.data.data?.rows ? undefined : getChartRequestFailureDetails(sAnswer);
            rows =
                sFailure === undefined
                    ? { status: 'ready', rows: sAnswer.data.data.rows }
                    : { status: 'failed', reason: sFailure && !sFailure.fallbackUsed && !isUnanswered(sAnswer) ? sFailure.reason : undefined };
        } catch {
            rows = { status: 'failed' };
        }
        if (!abort.signal.aborted) setState({ run, rows });
    }, []);

    useEffect(() => {
        if (aRun && aIsShown && sAsked.current?.run !== aRun) void read(aRun);
    }, [aRun, aIsShown, read]);
    // the run was replaced, or the editor closed
    useEffect(
        () => () => {
            sAsked.current?.abort.abort();
            sAsked.current = undefined;
        },
        [aRun]
    );

    const rows: ChartRows = sState.run === aRun ? sState.rows : { status: 'loading' };
    return { rows, retry: () => aRun && void read(aRun) };
};
