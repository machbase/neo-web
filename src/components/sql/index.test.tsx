import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import i18n from '@/i18n';
import Sql from './index';

jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: () => null }));
jest.mock('@/api/repository/currentDatabase', () => ({
    ...jest.requireActual('@/api/repository/currentDatabase'),
    getDatabases: () => [{ name: 'ACTIVE' }],
    findDatabaseByName: (name: string) => name === 'ACTIVE' ? { name } : undefined,
}));
jest.mock('@/components/chart', () => () => null);
let mockTargetDatabase: string | null = null;
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: mockTargetDatabase }),
}));
jest.mock('@/api/repository/api', () => ({
    postSplitter: jest.fn(async (text: string) => ({
        success: true,
        data: { statements: [{ beginLine: 1, endLine: 1, isComment: false, env: {}, text }] },
    })),
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

// jsdom has no viewport. Drive the same endReached callback that scrolling the grid fires.
jest.mock('react-virtuoso', () => ({
    TableVirtuoso: ({ data, endReached }: { data: string[][]; endReached: (index: number) => void }) => (
        <>
            <pre data-testid="plan-rows">{JSON.stringify(data)}</pre>
            <button onClick={() => endReached(data.length - 1)}>Scroll to end</button>
        </>
    ),
}));

const query = 'EXPLAIN --full select * from example';
const fetchTql = getTqlChart as jest.Mock;

const runQuery = () => {
    render(
        <TabsTestRoot>
            <Sql
                pInfo={{ id: 'sql', type: 'sql', name: 'plan', path: '', code: query, savedCode: query, panels: [], range_bgn: '', range_end: '' }}
                pIsActiveTab
                pHandleSaveModalOpen={jest.fn()}
                setIsSaveModal={jest.fn()}
                pSetDragStat={jest.fn()}
            />
        </TabsTestRoot>
    );
    fireEvent.click(screen.getByTestId('sql-run'));
};

const runPlan = async (count: number) => {
    const rows = Array.from({ length: count }, (_, i) => [`plan line ${i + 1}`]);
    fetchTql.mockReset().mockImplementation(async (script: string) => {
        const [, skip, take] = /DROP\((\d+)\)\nTAKE\((\d+)\)/.exec(script)!;
        const page = rows.slice(Number(skip), Number(skip) + Number(take));
        const data = { success: true, data: { columns: ['PLAN'], types: ['string'], rows: page } };
        return { data, request: { response: JSON.stringify(data) } };
    });
    runQuery();
    await screen.findByTestId('plan-rows');
    expect(fetchTql.mock.calls[0][0]).toContain('SQL(`' + query + '`)\nDROP(0)\nTAKE(200)\n');
    return rows;
};

const displayedRows = () => JSON.parse(screen.getByTestId('plan-rows').textContent!);

test('translates the warning around the original diagnostic without rerunning SQL or losing rows', async () => {
    const error = 'unknown env: use {{reason}} $t(common.ok.label) <db>';
    const statement = { beginLine: 1, endLine: 1, isComment: false, env: { error }, text: query };
    const split = jest.mocked(postSplitter).mockClear().mockResolvedValueOnce({ success: true, reason: 'success', elapse: '', data: { statements: [statement] } });
    try {
        const rows = await runPlan(199);
        expect(screen.getByText('env directive ignored: ' + error)).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('환경 지시문이 무시되었습니다: ' + error)).toBeInTheDocument();
        expect(displayedRows()).toEqual(rows);
        expect(split).toHaveBeenCalledTimes(1);
        expect(fetchTql).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([true, false])('translates only the local SQL error when fallbackUsed is %s', async fallbackUsed => {
    const split = jest.mocked(postSplitter).mockClear().mockResolvedValueOnce({
        success: false, reason: 'Request failed.', fallbackUsed, elapse: '', data: { statements: undefined },
    });
    fetchTql.mockReset();
    try {
        runQuery();
        expect(await screen.findByText('Request failed.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('sql-error')).toHaveTextContent(fallbackUsed ? '요청에 실패했습니다.' : 'Request failed.');
        expect(split).toHaveBeenCalledTimes(1);
        expect(fetchTql).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

const scrollToEnd = async () => {
    await act(async () => {
        fireEvent.click(screen.getByText('Scroll to end'));
    });
};

describe('SQL editor result pagination', () => {
    test('199 rows finish the first page', async () => {
        const rows = await runPlan(199);
        expect(displayedRows()).toEqual(rows);
        await scrollToEnd();
        expect(fetchTql).toHaveBeenCalledTimes(1);
    });

    test('exactly 200 rows allow one more request and an empty page preserves the result', async () => {
        const rows = await runPlan(200);
        await scrollToEnd();
        expect(fetchTql.mock.calls[1][0]).toContain('\nDROP(200)\nTAKE(200)\n');
        expect(displayedRows()).toEqual(rows);
        await scrollToEnd();
        expect(fetchTql).toHaveBeenCalledTimes(2);
    });

    test('appends full pages in order and stops after 199 more rows', async () => {
        const rows = await runPlan(599);
        expect(displayedRows()).toEqual(rows.slice(0, 200));
        await scrollToEnd();
        expect(displayedRows()).toEqual(rows.slice(0, 400));
        await scrollToEnd();
        expect(fetchTql.mock.calls[2][0]).toContain('\nDROP(400)\nTAKE(200)\n');
        expect(displayedRows()).toEqual(rows);
        await scrollToEnd();
        expect(fetchTql).toHaveBeenCalledTimes(3);
    });

    test.each([
        ['the connection is lost', () => Promise.reject(new Error('Network Error'))],
        ['the client has no answer', () => Promise.resolve(undefined)],
        ['the server refuses', () => Promise.resolve({ status: 500, data: { success: false, reason: 'boom' }, request: { response: '{"success":false,"reason":"boom"}' } })],
    ])('says when the next rows could not be read and asks again with a button: %s', async (_, fail) => {
        const rows = await runPlan(399);
        fetchTql.mockImplementationOnce(fail);
        await scrollToEnd();
        expect(displayedRows()).toEqual(rows.slice(0, 200));
        expect(screen.getByTestId('sql-more-failed')).toHaveTextContent('Could not load more rows.');
        await act(async () => { fireEvent.click(screen.getByTestId('sql-more-retry')); });
        expect(fetchTql.mock.calls[2][0]).toContain('\nDROP(200)\nTAKE(200)\n');
        expect(displayedRows()).toEqual(rows);
        expect(screen.queryByTestId('sql-more-failed')).toBeNull();
    });
});

test.each(['local', 'server'])('keeps the database name and translates only local errors (%s)', async origin => {
    const message = 'MACHCLI-ERR-2839, Database (GONE) does not exist.';
    const split = jest.mocked(postSplitter).mockClear();
    fetchTql.mockClear();
    if (origin === 'local') mockTargetDatabase = 'GONE';
    else split.mockResolvedValueOnce({ success: false, reason: message, elapse: '', data: { statements: undefined } });
    try {
        runQuery();
        expect(await screen.findByText(message)).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        const expected = origin === 'local' ? 'MACHCLI-ERR-2839, 데이터베이스(GONE)가 존재하지 않습니다.' : message;
        expect(screen.getByTestId('sql-error').textContent).toBe(expected);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByTestId('sql-error').textContent).toBe(message);
        expect(split).toHaveBeenCalledTimes(origin === 'local' ? 0 : 1);
        expect(fetchTql).not.toHaveBeenCalled();
    } finally {
        mockTargetDatabase = null;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
