import i18n from '@/i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import Sql from './index';

let mockEditor: any;
let mockChart: any;
let mockTargetDb: string | null = null;
jest.mock('@/components/monaco/MonacoEditor', () => ({
    MonacoEditor: (props: any) => {
        mockEditor = props;
        return null;
    },
}));
jest.mock('@/components/chart', () => (props: any) => {
    mockChart = props;
    return null;
});
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: mockTargetDb }),
}));
jest.mock('@/components/database/targetDatabase', () => ({ ...jest.requireActual('@/components/database/targetDatabase'), isKnownDatabase: () => false }));
jest.mock('@/api/repository/api', () => ({ postSplitter: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

let mockMounts = 0;
jest.mock('react-virtuoso', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        TableVirtuoso: ({ data, endReached }: any) => {
            useEffect(() => {
                mockMounts += 1;
            }, []);
            return (
                <>
                    <pre data-testid="rows">{JSON.stringify(data)}</pre>
                    <button onClick={() => endReached(data.length - 1)}>Scroll to end</button>
                </>
            );
        },
    };
});

const split = postSplitter as jest.Mock;
const fetchTql = getTqlChart as jest.Mock;

const CODE = '-- note\nselect a\n\nselect b\nselect bad\n';
const statements = [
    { beginLine: 1, endLine: 1, isComment: true, env: {}, text: '-- note' },
    { beginLine: 2, endLine: 2, isComment: false, env: { error: 'unknown env: foo' }, text: 'select a' },
    { beginLine: 4, endLine: 4, isComment: false, env: {}, text: 'select b' },
    { beginLine: 5, endLine: 5, isComment: false, env: {}, text: 'select bad' },
];
const COMMENT = 'Nothing was run: the cursor is on a comment.';
const WARNING = 'env directive ignored: unknown env: foo';

const location = (start: number, end = start, endColumn = 1) => ({
    position: { lineNumber: end, column: endColumn },
    selection: {
        startLineNumber: start,
        startColumn: 1,
        endLineNumber: end,
        endColumn,
        positionLineNumber: end,
        positionColumn: endColumn,
        selectionStartLineNumber: start,
        selectionStartColumn: 1,
    },
});
const runAt = async (start: number, end?: number, endColumn?: number) => {
    act(() => mockEditor.onSelectLine(location(start, end, endColumn)));
    await act(async () => {
        fireEvent.click(screen.getByTestId('sql-run'));
    });
};
const rows = () => JSON.parse(screen.getByTestId('rows').textContent!);
const notice = () => screen.queryByTestId('sql-notice')?.textContent ?? null;
let view: { element: () => JSX.Element; rerender: (element: JSX.Element) => void };
const splitOk = async () => ({ success: true, data: { statements } });

beforeEach(() => {
    mockTargetDb = null;
    mockMounts = 0;
    split.mockReset().mockImplementation(splitOk);
    fetchTql.mockReset().mockImplementation(async (script: string) => {
        if (script.includes('select bad')) return { data: { success: false, reason: 'bad table' }, status: 500 };
        const [, skip, take] = /DROP\((\d+)\)\nTAKE\((\d+)\)/.exec(script)!;
        const name = script.includes('select a') ? 'a' : 'b';
        const all = Array.from({ length: 250 }, (_, i) => [`${name}${i}`, i]);
        const data = { success: true, data: { columns: ['N', 'I'], types: ['string', 'int'], rows: all.slice(+skip, +skip + +take) } };
        return { data, request: { response: JSON.stringify(data) } };
    });
    const board = { id: 'sql', type: 'sql', name: 'q', path: '', code: CODE, savedCode: CODE, panels: [], range_bgn: '', range_end: '' };
    const element = () => (
        <TabsTestRoot initialBoards={[board as any]} initialSelectedTab="sql">
            <Sql pInfo={board as any} pIsActiveTab pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} pSetDragStat={jest.fn()} />
        </TabsTestRoot>
    );
    view = { element, rerender: render(element()).rerender };
});

describe('SQL editor: a run with nothing to run (#1606)', () => {
    test.each([
        ['on a comment line', [1], COMMENT],
        ['on a blank line', [3], 'Nothing was run: no SQL at the cursor.'],
        ['with only a comment selected', [1, 1, 8], 'Nothing was run: no SQL in the selection.'],
    ])('%s: the result stays, the reason is shown and no query is sent', async (_name, where, text) => {
        await runAt(2);
        expect(rows()).toHaveLength(200);
        await runAt(...(where as [number, number?, number?]));
        expect(notice()).toBe(text);
        expect(rows()[0][0]).toBe('a0');
        // The grid was never taken down, so it keeps its scroll position.
        expect(mockMounts).toBe(1);
        // The warning that belongs to the kept result stays with it.
        expect(screen.getByText(WARNING)).toBeTruthy();
        expect(fetchTql).toHaveBeenCalledTimes(1);
    });

    test('translates an existing notice without running the query or clearing its result', async () => {
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(notice()).toBe('커서가 주석에 있어 실행하지 않았습니다.');
            expect(rows()[0][0]).toBe('a0');
            expect(fetchTql).toHaveBeenCalledTimes(1);
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('the first run shows only the reason', async () => {
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        expect(screen.queryByText('Processing...')).toBeNull();
        expect(fetchTql).not.toHaveBeenCalled();
    });

    test('the next run removes the notice and shows its own result', async () => {
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        await runAt(4);
        expect(notice()).toBeNull();
        expect(rows()[0][0]).toBe('b0');
        expect(screen.queryByText(WARNING)).toBeNull();
    });

    test('more rows still come from the statement whose result was kept', async () => {
        await runAt(2);
        await runAt(1);
        await act(async () => {
            fireEvent.click(screen.getByText('Scroll to end'));
        });
        expect(fetchTql.mock.calls[1][0]).toContain('select a');
        expect(fetchTql.mock.calls[1][0]).toContain('DROP(200)');
        expect(rows()).toHaveLength(250);
    });

    test('an error on screen stays', async () => {
        await runAt(5);
        await runAt(1);
        expect(screen.getByTestId('sql-error').textContent).toBe('bad table');
        expect(notice()).toBe(COMMENT);
    });

    test('a failed split shows its error only', async () => {
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        split.mockResolvedValueOnce({ success: false, reason: 'Network Error', data: { statements: undefined } });
        await runAt(1);
        expect(screen.getByTestId('sql-error').textContent).toBe('Network Error');
        expect(notice()).toBeNull();
        expect(screen.queryByText(WARNING)).toBeNull();
        expect(mockChart.pQueryList).toEqual([]);
        expect(screen.queryByText('Processing...')).toBeNull();
    });

    test('Stop during the split leaves everything as it was', async () => {
        await runAt(2);
        split.mockImplementationOnce(
            (_text: string, signal: AbortSignal) =>
                new Promise((resolve) => signal.addEventListener('abort', () => resolve({ success: false, reason: 'canceled', data: { statements: undefined } })))
        );
        await runAt(4);
        expect(rows()[0][0]).toBe('a0');
        await act(async () => {
            fireEvent.click(screen.getByTestId('sql-run'));
        });
        expect(rows()[0][0]).toBe('a0');
        expect(notice()).toBeNull();
        expect(screen.queryByTestId('sql-error')).toBeNull();
        await runAt(4);
        expect(rows()[0][0]).toBe('b0');
    });

    test('Stop during the split takes away the notice of the run before', async () => {
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        split.mockImplementationOnce(
            (_text: string, signal: AbortSignal) =>
                new Promise((resolve) => signal.addEventListener('abort', () => resolve({ success: false, reason: 'canceled', data: { statements: undefined } })))
        );
        await runAt(4);
        await act(async () => {
            fireEvent.click(screen.getByTestId('sql-run'));
        });
        expect(notice()).toBeNull();
        expect(rows()[0][0]).toBe('a0');
    });

    test('a cursor moved while the split is pending is where the next run happens', async () => {
        let answer!: () => void;
        split.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ success: true, data: { statements } }))));
        await runAt(2);
        act(() => mockEditor.onSelectLine(location(4)));
        await act(async () => answer());
        expect(rows()[0][0]).toBe('a0');
        await act(async () => {
            fireEvent.click(screen.getByTestId('sql-run'));
        });
        expect(rows()[0][0]).toBe('b0');
    });

    test('more rows that arrive after the next run replaced the result are dropped', async () => {
        await runAt(2);
        const respond = fetchTql.getMockImplementation()!;
        let answer!: () => Promise<void>;
        fetchTql.mockImplementationOnce((script: string) => new Promise((resolve) => (answer = async () => resolve(await respond(script)))));
        await act(async () => {
            fireEvent.click(screen.getByText('Scroll to end'));
        });
        await runAt(4);
        await act(async () => answer());
        expect(rows()).toHaveLength(200);
        expect(rows()[0][0]).toBe('b0');
    });

    test('Stop during the query still says Cancelled.', async () => {
        await runAt(2);
        fetchTql.mockImplementationOnce(
            (_script: string, _x: unknown, signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' })))
        );
        await runAt(4);
        expect(screen.getByText('Processing...')).toBeTruthy();
        await act(async () => {
            fireEvent.click(screen.getByTestId('sql-run'));
        });
        await waitFor(() => expect(screen.getByText('Cancelled.')).toBeTruthy());
    });

    test('from the CHART tab it moves to RESULT and keeps what the chart draws from', async () => {
        await runAt(2);
        const before = mockChart.pQueryList;
        fireEvent.click(screen.getByText('CHART'));
        expect(screen.queryByTestId('sql-result')).toBeNull();
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        expect(rows()[0][0]).toBe('a0');
        expect(mockChart.pQueryList).toBe(before);
        expect(mockChart.pChartAixsList).toEqual(['N', 'I']);
    });

    test('a database that is gone replaces the notice with its error', async () => {
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        mockTargetDb = 'GONE';
        view.rerender(view.element());
        await runAt(1);
        expect(screen.getByTestId('sql-error').textContent).toContain('Database (GONE) does not exist.');
        expect(notice()).toBeNull();
    });
});
