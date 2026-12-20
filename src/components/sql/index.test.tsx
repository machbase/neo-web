import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import Sql from './index';

jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: () => null }));
jest.mock('@/components/chart', () => () => null);
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: null }),
}));
jest.mock('@/api/repository/api', () => ({
    postSplitter: async (text: string) => ({
        success: true,
        data: { statements: [{ beginLine: 1, endLine: 1, isComment: false, env: {}, text }] },
    }),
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

const runPlan = async (count: number) => {
    const rows = Array.from({ length: count }, (_, i) => [`plan line ${i + 1}`]);
    fetchTql.mockReset().mockImplementation(async (script: string) => {
        const [, skip, take] = /DROP\((\d+)\)\nTAKE\((\d+)\)/.exec(script)!;
        const page = rows.slice(Number(skip), Number(skip) + Number(take));
        const data = { success: true, data: { columns: ['PLAN'], types: ['string'], rows: page } };
        return { data, request: { response: JSON.stringify(data) } };
    });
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
    await screen.findByTestId('plan-rows');
    expect(fetchTql.mock.calls[0][0]).toContain('SQL(`' + query + '`)\nDROP(0)\nTAKE(200)\n');
    return rows;
};

const displayedRows = () => JSON.parse(screen.getByTestId('plan-rows').textContent!);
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
});
