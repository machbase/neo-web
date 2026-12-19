import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { getTqlChart } from '@/api/repository/machiot';
import Sql from './index';

jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: () => null }));
jest.mock('@/components/chart', () => () => null);
jest.mock('@/components/database/targetDatabase', () => ({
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
        <RecoilRoot>
            <Sql
                pInfo={{
                    id: 'sql',
                    type: 'sql',
                    name: 'plan',
                    path: '',
                    code: query,
                    savedCode: query,
                    panels: [],
                    range_bgn: '',
                    range_end: '',
                }}
                pIsActiveTab
                pHandleSaveModalOpen={jest.fn()}
                setIsSaveModal={jest.fn()}
                pSetDragStat={jest.fn()}
            />
        </RecoilRoot>,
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

    test('a full preview stays fixed until the user explicitly requests a larger observation', async () => {
        const rows = await runPlan(200);
        await scrollToEnd();
        expect(fetchTql).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByText('Rerun for 400 rows'));
        await screen.findByText('Result 2');
        expect(fetchTql.mock.calls[1][0]).toContain('\nDROP(0)\nTAKE(400)\n');
        expect(displayedRows()).toEqual(rows);
        await scrollToEnd();
        expect(fetchTql).toHaveBeenCalledTimes(2);
        expect(screen.queryByText(/Rerun for/)).not.toBeInTheDocument();
    });

    test('each preview comes from one execution and the earlier result is still available', async () => {
        const rows = await runPlan(599);
        expect(displayedRows()).toEqual(rows.slice(0, 200));
        fireEvent.click(screen.getByText('Rerun for 400 rows'));
        await screen.findByText('Result 2');
        expect(displayedRows()).toEqual(rows.slice(0, 400));
        fireEvent.click(screen.getByText('Rerun for 600 rows'));
        await screen.findByText('Result 3');
        expect(fetchTql.mock.calls[2][0]).toContain('\nDROP(0)\nTAKE(600)\n');
        expect(displayedRows()).toEqual(rows);
        await scrollToEnd();
        fireEvent.click(screen.getByText('Result 1'));
        expect(displayedRows()).toEqual(rows.slice(0, 200));
        expect(fetchTql).toHaveBeenCalledTimes(3);
    });
});
