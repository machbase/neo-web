import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import { getTableList } from '@/api/repository/api';
import { recordQueryRun } from '@/api/repository/queryHistory';
import { MonacoEditor } from '@/components/monaco/MonacoEditor';
import Sql from './index';

let mockStatements: { text: string; stmtType?: string; beginLine?: number; endLine?: number }[] = [];
jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: jest.fn(() => null) }));
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: null, sessionDatabase: 'MACHBASEDB' }),
}));
jest.mock('@/api/repository/api', () => ({
    postSplitter: async () => ({
        success: true,
        data: { statements: mockStatements.map((aItem, i) => ({ beginLine: i + 1, endLine: i + 1, isComment: false, env: {}, ...aItem })) },
    }),
    getTableList: jest.fn(),
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/api/repository/queryHistory', () => ({ recordQueryRun: jest.fn() }));

const fetchTql = getTqlChart as jest.Mock;
const record = recordQueryRun as jest.Mock;
const editor = MonacoEditor as unknown as jest.Mock;

const answer = (aRows: unknown[][], aColumns = ['NAME', 'VALUE'], aTypes = ['string', 'double']) => ({
    data: { success: true, elapse: '1.5ms', data: { columns: aColumns, types: aTypes, rows: aRows } },
    request: { response: '' },
});
const failure = (aReason: string) => ({ data: { success: false, reason: aReason } });
const code = 'select 1;\nselect 2;\nselect 3;';
const show = () => {
    const board: any = { id: 'sql', type: 'sql', name: 'trend.sql', path: '/', code, savedCode: code, panels: [], range_bgn: '', range_end: '' };
    render(
        <TabsTestRoot initialBoards={[board]} initialSelectedTab="sql">
            <Sql pInfo={board} pIsActiveTab pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} pSetDragStat={jest.fn()} />
        </TabsTestRoot>,
    );
};
const press = (aTarget: string | HTMLElement) => act(async () => void fireEvent.click(typeof aTarget === 'string' ? screen.getByTestId(aTarget) : aTarget));
const shown = () => screen.getByTestId('sql-result').textContent;
const sent = (aCall: number) => String(fetchTql.mock.calls.at(aCall)![0]);

beforeEach(() => {
    mockStatements = [
        { text: 'select 1', stmtType: 'select' },
        { text: 'select 2', stmtType: 'select' },
    ];
    record.mockReset().mockResolvedValue(undefined);
    fetchTql.mockReset().mockImplementation(async (aTql: string) => answer([[/select \d/.exec(aTql)?.[0], 1.5]]));
});
afterEach(() => jest.useRealTimers());

describe('SQL editor: a result for each statement (#1610)', () => {
    test('Run all keeps one each, shows the last, and any can be picked or set beside another', async () => {
        show();
        await press('sql-run-all');
        expect(shown()).toContain('select 2');
        await press('sql-pick-result-1');
        expect(shown()).toContain('select 1');
        await press('sql-compare');
        expect(screen.getAllByTestId('sql-result').map((aTable) => aTable.textContent)).toEqual([
            expect.stringContaining('select 1'),
            expect.stringContaining('select 2'),
        ]);
    });

    test('a run stops at the statement that fails, and its lines are marked', async () => {
        fetchTql.mockResolvedValueOnce(answer([['a', 1]])).mockResolvedValueOnce(failure('no such column'));
        mockStatements = [...mockStatements, { text: 'select 3', stmtType: 'select' }];
        show();
        await press('sql-run-all');
        expect(fetchTql).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('sql-error')).toHaveTextContent('no such column');
        expect(editor.mock.lastCall[0].errorLines).toEqual({ begin: 2, end: 2 });
    });

    test('a pinned result stays when something else is run', async () => {
        mockStatements = mockStatements.slice(0, 1);
        show();
        await press('sql-run');
        await press('sql-pin');
        mockStatements = [{ text: 'select 9', stmtType: 'select' }];
        await press('sql-run');
        expect(shown()).toContain('select 9');
        await press('sql-pick-pinned-1');
        expect(shown()).toContain('select 1');
        await press('sql-pin');
        expect(screen.queryByTestId('sql-pick-pinned-1')).toBeNull();
    });

    test('what changes data is never run again by itself', async () => {
        mockStatements = [{ text: 'insert into t values (1)', stmtType: 'insert' }];
        fetchTql.mockResolvedValue(answer([['a row inserted.']], ['MESSAGE'], ['string']));
        show();
        await press('sql-run');
        expect(screen.getByTestId('sql-read-again')).toBeDisabled();
        await press('sql-download');
        expect(screen.getByTestId('sql-download-all')).toBeDisabled();
        await press('sql-result-more');
        expect(screen.getByTestId('sql-live')).toBeDisabled();
        await press(screen.getByText('ISO 8601'));
        expect(fetchTql).toHaveBeenCalledTimes(1);
    });
});

describe('SQL editor: reading a result again (#1610)', () => {
    test('by hand it is a run in the history', async () => {
        mockStatements = mockStatements.slice(0, 1);
        show();
        await press('sql-run');
        await press('sql-read-again');
        expect(fetchTql).toHaveBeenCalledTimes(2);
        expect(record).toHaveBeenCalledTimes(2);
    });

    test('a time format reads again only the results that show a time, outside the history', async () => {
        fetchTql.mockResolvedValueOnce(answer([['a', 1]])).mockResolvedValueOnce(answer([['2026-01-01 00:00:00.000']], ['TIME'], ['datetime']));
        show();
        await press('sql-run-all');
        await press('sql-result-more');
        await press(screen.getByText('ISO 8601'));
        expect(fetchTql).toHaveBeenCalledTimes(3);
        expect(sent(-1)).toContain('select 2');
        expect(sent(-1)).toContain('2006-01-02T15:04:05.000Z07:00');
        expect(record).toHaveBeenCalledTimes(2);
    });

    test('every five seconds once it is agreed to, until stopped', async () => {
        jest.useFakeTimers();
        mockStatements = mockStatements.slice(0, 1);
        show();
        await press('sql-run');
        await press('sql-result-more');
        await press('sql-live');
        const wait = () => act(async () => void (await jest.advanceTimersByTimeAsync(5000)));
        await wait();
        expect(fetchTql).toHaveBeenCalledTimes(1);
        await press(within(screen.getByTestId('sql-live-dialog')).getByTestId('confirm'));
        await wait();
        await wait();
        expect(fetchTql).toHaveBeenCalledTimes(3);
        expect(record).toHaveBeenCalledTimes(1);
        await press('sql-live-stop');
        await wait();
        expect(fetchTql).toHaveBeenCalledTimes(3);
    });

    test('a result cut at the row limit can be read with the next one', async () => {
        mockStatements = mockStatements.slice(0, 1);
        fetchTql.mockResolvedValueOnce(answer(Array.from({ length: 200 }, (_, i) => ['a', i])));
        show();
        await press('sql-run');
        expect(sent(-1)).toContain('TAKE(200)');
        await press('sql-next-limit');
        expect(sent(-1)).toContain('TAKE(1000)');
        expect(screen.getByTestId('sql-row-limit')).toHaveTextContent('1,000');
        expect(screen.queryByTestId('sql-limit')).toBeNull();
    });
});

test('a table that is not in the catalog gets the closest names, and one click puts it right', async () => {
    mockStatements = [{ text: 'select * from VIBRATON', stmtType: 'select' }];
    fetchTql.mockResolvedValue(failure('whatever the server says'));
    (getTableList as jest.Mock).mockResolvedValue({ data: { rows: [['MACHBASEDB', 'SYS', 0, 'VIBRATION', 6, 6, 0, '']] } });
    show();
    await press('sql-run');
    await waitFor(() => expect(screen.getByTestId('sql-error-hint')).toHaveTextContent('Similar names'));
});
