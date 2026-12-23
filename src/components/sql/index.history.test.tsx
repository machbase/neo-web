import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import { recordQueryRun } from '@/api/repository/queryHistory';
import Sql from './index';

let mockStatements: { text: string; stmtType?: string; env?: object }[] = [];
jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: () => null }));
jest.mock('@/components/chart', () => () => null);
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: null, sessionDatabase: 'MACHBASEDB' }),
}));
jest.mock('@/api/repository/api', () => ({
    postSplitter: async () => ({ success: true, data: { statements: mockStatements.map((aItem) => ({ beginLine: 1, endLine: 1, isComment: false, env: {}, ...aItem })) } }),
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/api/repository/queryHistory', () => ({ PHASES: ['parse', 'execute', 'receive', 'render'], recordQueryRun: jest.fn() }));
jest.mock('react-virtuoso', () => ({
    TableVirtuoso: ({ data, endReached }: any) => (
        <>
            <i data-testid="cell-A" />
            <button onClick={() => endReached(data.length - 1)}>Scroll to end</button>
        </>
    ),
}));

const fetchTql = getTqlChart as jest.Mock;
const record = recordQueryRun as jest.Mock;

const answer = (aColumns: string[], aRows: unknown[][], aElapse = '1.5ms') => {
    const data = { success: true, elapse: aElapse, data: { columns: aColumns, types: aColumns.map(() => 'string'), rows: aRows } };
    return { data, request: { response: JSON.stringify(data) } };
};
const show = (aBoard: object = {}) => {
    const board: any = { id: 'sql', type: 'sql', name: 'trend.sql', path: '/work/', code: 'x', savedCode: 'x', panels: [], range_bgn: '', range_end: '', ...aBoard };
    return render(
        <TabsTestRoot initialBoards={[board]} initialSelectedTab="sql">
            <Sql pInfo={board} pIsActiveTab pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} pSetDragStat={jest.fn()} />
        </TabsTestRoot>
    );
};
const press = (aElement = screen.getByTestId('sql-run')) => act(async () => void fireEvent.click(aElement));
const sum = (aPhases: object) => Object.values(aPhases).reduce((aSum, aMs) => aSum + (aMs ?? 0), 0);
const measured = ({ phases }: any) => Object.keys(phases).filter((aPhase) => phases[aPhase] !== undefined).join(' ');
const recorded = () => record.mock.calls.map(([aRun]) => aRun);

beforeEach(() => {
    record.mockReset().mockResolvedValue(undefined);
    fetchTql.mockReset();
});

describe('SQL editor: what goes to the query history (#1610)', () => {
    test('each statement sent is a run, up to the one that failed', async () => {
        mockStatements = [{ text: 'insert into t values (1)', stmtType: 'insert' }, { text: 'select a from t', env: { use: 'DB2', tz: 'UTC', timeformat: 'ns' } }, { text: 'select x' }, { text: 'select never' }];
        fetchTql
            .mockResolvedValueOnce(answer(['MESSAGE'], [['a row inserted.']], '984.25µs'))
            .mockResolvedValueOnce(answer(['A'], [], '1m2.5s'))
            .mockResolvedValueOnce({ data: { success: false, reason: 'no column', elapse: '2ms' } });
        show();
        await press();
        expect(recorded()).toEqual([
            expect.objectContaining({ sql: 'insert into t values (1)', stmtType: 'insert', status: 'completed', rows: undefined, file: 'work/trend.sql', database: 'MACHBASEDB', zone: 'LOCAL' }),
            expect.objectContaining({ sql: 'select a from t', status: 'completed', rows: 0, partial: false, database: 'DB2', zone: 'UTC', timeFormat: 'ns' }),
            expect.objectContaining({ sql: 'select x', status: 'failed', error: 'no column' }),
        ]);
        // the script is cut into statements once, and one that failed got no further than running
        expect(recorded().map(measured)).toEqual(['parse execute receive render', 'execute receive render', 'execute']);
        recorded().forEach(({ elapsedMs, phases }) => expect(elapsedMs).toBeCloseTo(sum(phases)));
        expect(recorded()[2]).not.toHaveProperty('rows');
    });

    test('the next page is not another run, and an unsaved tab has no file', async () => {
        mockStatements = [{ text: 'select a from t' }];
        fetchTql.mockResolvedValue(answer(['A'], Array.from({ length: 200 }, () => ['a'])));
        show({ path: '', name: 'SQL' });
        await press();
        await waitFor(() => expect(record).toHaveBeenCalled());
        expect(recorded()).toEqual([expect.objectContaining({ rows: 200, partial: true, file: '' })]);
        await press(screen.getByText('Scroll to end'));
        expect(fetchTql).toHaveBeenCalledTimes(2);
        expect(record).toHaveBeenCalledTimes(1);
    });

    test('a stopped statement is cancelled', async () => {
        mockStatements = [{ text: 'select a from t', env: { bridge: 'pg' } }];
        fetchTql.mockImplementation(
            (_tql, _type, signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' })))
        );
        show();
        await press();
        expect(record).not.toHaveBeenCalled();
        await press();
        expect(recorded()).toEqual([expect.objectContaining({ status: 'cancelled', database: 'Bridge' })]);
        expect(measured(recorded()[0])).toBe('parse execute');
    });

    test('one stopped while its response was arriving says so', async () => {
        mockStatements = [{ text: 'select a from t' }];
        fetchTql.mockImplementation((_tql, _type, signal: AbortSignal, _params, times) => {
            times.begun = performance.now();
            return new Promise((_, reject) => signal.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' })));
        });
        show();
        await press();
        await press();
        expect(measured(recorded()[0])).toBe('parse execute receive');
    });

    test('the last one is recorded when its rows are painted, with the time that took', async () => {
        mockStatements = [{ text: 'select a from t' }];
        fetchTql.mockImplementation(async (_tql, _type, _signal, _params, times) => {
            times.begun = times.done = performance.now();
            return answer(['A'], [['a']]);
        });
        show();
        await press();
        await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
        expect(measured(recorded()[0])).toBe('parse execute receive render');
        expect(recorded()[0].phases.receive).toBe(0);
        expect(recorded()[0].elapsedMs).toBeCloseTo(sum(recorded()[0].phases));
    });

    test('a tab closed, or another run, before the rows are painted leaves out that time only', async () => {
        const sFrame = jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
        try {
            mockStatements = [{ text: 'select a from t' }];
            fetchTql.mockResolvedValue(answer(['A'], [['a']]));
            const { unmount } = show();
            await press();
            expect(record).not.toHaveBeenCalled();
            await press();
            expect(recorded().map(measured)).toEqual(['parse execute receive']);
            unmount();
            expect(recorded().map(measured)).toEqual(['parse execute receive', 'parse execute receive']);
        } finally {
            sFrame.mockRestore();
        }
    });
});
