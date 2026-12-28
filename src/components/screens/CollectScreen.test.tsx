import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { readTagHour, readTagStats, readTagTables, readUsualInterval } from '@/api/repository/collectHealth';
import { readMetrics } from '@/api/repository/systemStatus';
import { gCatalogTarget, type CatalogTarget } from '@/recoil/catalog';
import { gStudioSources } from '@/recoil/stages';
import { CLOSED, ERRORS, OPENED, ROLLUP, ROWS } from './collect/metricNames';
import { CollectScreen } from './CollectScreen';

const mockOpen = { example: jest.fn(), screen: jest.fn() };
jest.mock('@/api/repository/systemStatus', () => ({ RECORDED: 'ps:cpu_percent', readMetrics: jest.fn() }));
jest.mock('@/api/repository/collectHealth', () => ({
    GAP_FACTOR: 5,
    HOUR_MS: 3_600_000,
    HOUR_STEP_SECONDS: 15,
    readTagHour: jest.fn(),
    readTagStats: jest.fn(),
    readTagTables: jest.fn(),
    readUsualInterval: jest.fn(),
}));
jest.mock('@/features/tabs/runtime', () => ({ useActiveTabKind: () => 'collect' }));
jest.mock('./home/useHomeOpen', () => ({ useHomeOpen: () => mockOpen }));
jest.mock('@/components/chart/EChart', () => ({ __esModule: true, default: () => null }));
// it draws nothing without a height, which jsdom does not have
jest.mock('react-virtuoso', () => ({
    TableVirtuoso: ({ data, context, components: { Table, TableRow }, itemContent, computeItemKey }: any) => (
        <Table>
            <tbody>
                {data.map((aItem: any, i: number) => (
                    <TableRow key={computeItemKey(i, aItem)} item={aItem} context={context}>
                        {itemContent(i, aItem)}
                    </TableRow>
                ))}
            </tbody>
        </Table>
    ),
}));

const mockTables = readTagTables as jest.Mock;
const mockStats = readTagStats as jest.Mock;
const mockHour = readTagHour as jest.Mock;
const NOW = Date.now();
const stat = (tag: string, aAge: number) => ({ tag, rows: 10, first: 0, newest: NOW - aAge, written: NOW - aAge });
const TABLE = { database: 'MACHBASEDB', user: 'SYS', table: 'VIBRATION', id: 5, databaseId: -1 };

let sTarget: CatalogTarget | null;
let sSources: unknown;
const Target = () => {
    sTarget = useRecoilValue(gCatalogTarget);
    sSources = useRecoilValue(gStudioSources);
    return null;
};
const showTags = async () => {
    render(
        <RecoilRoot>
            <CollectScreen />
            <Target />
        </RecoilRoot>,
    );
    await act(async () => void fireEvent.click(screen.getByTestId('collect-tab-tags')));
};
const tags = () => screen.queryAllByTestId('collect-tag').map((aRow) => aRow.children[1].textContent);

describe('CollectScreen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (readMetrics as jest.Mock).mockResolvedValue({ status: 'missing' });
        mockTables.mockResolvedValue([TABLE]);
        (readUsualInterval as jest.Mock).mockResolvedValue(undefined);
        mockStats.mockResolvedValue({ now: NOW, tags: [stat('motor_01', 100), stat('motor_02', 3000), stat('motor_03', 60_000)] });
    });

    const bucket = (aAt: number, sum: number) => ({ at: aAt, sum, min: sum, max: sum, count: 1 });
    const showFlow = async (aBuckets: object) => {
        const sFrom = Math.floor(NOW / 60_000) * 60_000 - 120_000;
        const sTimes = [sFrom, sFrom + 60_000, sFrom + 120_000];
        (readMetrics as jest.Mock).mockResolvedValue({
            status: 'ok',
            window: { from: sFrom, to: sTimes[2], stepMinutes: 1 },
            buckets: {
                'ps:cpu_percent': sTimes.map((aAt) => bucket(aAt, 1)),
                [ROWS]: sTimes.map((aAt) => bucket(aAt, 2000)),
                [ERRORS]: [bucket(sTimes[1], 3)],
                [ROLLUP]: [],
                [OPENED]: [bucket(sTimes[0], 5)],
                [CLOSED]: [bucket(sTimes[2], 4)],
                ...aBuckets,
            },
            recent: {},
            recordedAt: NOW,
        });
        render(
            <RecoilRoot>
                <CollectScreen />
            </RecoilRoot>,
        );
        await act(async () => {});
    };

    it('tells the append traffic over its charts, and what went wrong under them', async () => {
        await showFlow({ [ROLLUP]: [bucket(NOW, 700)] });
        expect(screen.getByTestId('collect-chart-rows')).toHaveTextContent('Rows from Appendrows per minute · Average 2K/min · Total in the period 6K rows · Not counting data import and SQL INSERT');
        expect(screen.getByTestId('collect-chart-errors')).toHaveTextContent(/^Append errorsTotal in the period · Last at .+3$/);
        expect(screen.getByTestId('collect-chart-rollup')).toHaveTextContent('Waiting for rolluprows · Highest 700');
        expect(screen.getByTestId('collect-chart-connections')).toHaveTextContent('Append connectionsTotal in the period5Opened4Closed');
        expect(screen.getByTestId('collect-events')).toHaveTextContent('3 append errors');
    });

    it('leaves the rollup out when the server does not record it', async () => {
        await showFlow({});
        expect(screen.queryByTestId('collect-chart-rollup')).toBeNull();
        expect(screen.getByTestId('collect-chart-connections')).toBeInTheDocument();
    });

    it('tells the time of a late tag in its row, and that of one on time at the pointer', async () => {
        await showTags();
        const [sStopped, , sOk] = screen.getAllByTestId('collect-tag').map((aRow) => aRow.children[2]);
        expect(sStopped.textContent).toMatch(/\d\d:\d\d:\d\d 1 min ago$/);
        expect(sOk.textContent).toBe('just now');
        expect(sOk).toHaveAttribute('title', expect.stringMatching(/\d\d:\d\d:\d\d$/));
    });

    it('lists the tags with the worst first, by the expected interval', async () => {
        await showTags();
        expect(tags()).toEqual(['motor_03', 'motor_02', 'motor_01']);
        expect(screen.getByTestId('collect-status-stopped')).toHaveTextContent('1');
        fireEvent.change(screen.getByTestId('collect-interval'), { target: { value: '20' } });
        expect(screen.getByTestId('collect-status-stopped')).toHaveTextContent('0');
        expect(screen.getByTestId('collect-status-late')).toHaveTextContent('1');
    });

    it.each([
        [10_000, '10', '1000', 2],
        [90_000, '1.5', '60000', 3],
        [7_200_000, '2', '3600000', 3],
        [undefined, '1', '1000', 1],
    ])('starts from the usual interval of the table: %s ms', async (aUsual, aInterval, aUnit, aOnTime) => {
        (readUsualInterval as jest.Mock).mockResolvedValue(aUsual);
        await showTags();
        expect(screen.getByTestId('collect-interval')).toHaveValue(Number(aInterval));
        expect(screen.getByTestId('collect-interval-unit')).toHaveTextContent({ 1000: 'seconds', 60000: 'minutes', 3600000: 'hours' }[aUnit]!);
        expect(screen.getByTestId('collect-status-ok')).toHaveTextContent(String(aOnTime));
        // one that cannot be used goes back to it
        fireEvent.change(screen.getByTestId('collect-interval'), { target: { value: '0' } });
        fireEvent.blur(screen.getByTestId('collect-interval'));
        expect(screen.getByTestId('collect-interval')).toHaveValue(Number(aInterval));
    });

    it('starts from a second when the usual interval cannot be read', async () => {
        (readUsualInterval as jest.Mock).mockRejectedValue(new Error('no'));
        await showTags();
        expect(screen.getByTestId('collect-interval')).toHaveValue(1);
        expect(tags()).toHaveLength(3);
    });

    it('filters by status and name, and goes back', async () => {
        await showTags();
        fireEvent.click(screen.getByTestId('collect-status-ok'));
        expect(tags()).toEqual(['motor_01']);
        fireEvent.change(screen.getByTestId('collect-search'), { target: { value: '02' } });
        expect(screen.getByText('No tags match')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('collect-clear-filters'));
        expect(tags()).toHaveLength(3);
    });

    it('reads the last hour of a tag only when it is opened, and takes it to the data explorer', async () => {
        await showTags();
        expect(mockHour).not.toHaveBeenCalled();
        const sHour = { from: NOW - 3_600_000, to: NOW, column: 'VALUE', latest: 2.5, intervals: { usual: 1000, longest: 1000, gaps: 0 } };
        mockHour.mockResolvedValue({ ...sHour, buckets: [{ first: NOW - 70_000, last: NOW - 60_000, rows: 11, average: 2, min: 1, max: 3 }] });
        await act(async () => void fireEvent.click(screen.getAllByTestId('collect-tag-toggle')[0]));
        expect(mockHour).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('collect-tag-hour')).toHaveTextContent('Rows, last hour11');
        fireEvent.click(screen.getByTestId('collect-tag-explore'));
        expect(sTarget).toEqual({ database: 'MACHBASEDB', user: 'SYS', table: 'VIBRATION', tags: ['motor_03'], from: sHour.from, to: sHour.to });
        expect(mockOpen.screen).toHaveBeenCalledWith('catalog');
    });

    it.each([
        ['the latest value itself', 2.5, '2.5'],
        ['where the line ends, when the latest is not a number', undefined, '2'],
    ])('tells over the chart of a tag %s', async (_, latest, aText) => {
        await showTags();
        mockHour.mockResolvedValue({
            from: NOW - 3_600_000,
            to: NOW,
            column: 'VALUE',
            latest,
            buckets: [{ first: NOW - 70_000, last: NOW - 60_000, rows: 11, average: 2, min: 1, max: 3 }],
        });
        await act(async () => void fireEvent.click(screen.getAllByTestId('collect-tag-toggle')[0]));
        const sHour = screen.getByTestId('collect-tag-hour');
        expect(sHour.querySelector('header b')).toHaveTextContent(new RegExp(`^${aText}$`));
        expect(sHour.querySelector('dl')?.textContent?.includes('Latest value')).toBe(latest !== undefined);
    });

    it('hands an opened tag to the analysis studio, with nothing in its last hour too', async () => {
        await showTags();
        mockHour.mockResolvedValue({ from: NOW - 3_600_000, to: NOW, column: 'VALUE', buckets: [] });
        await act(async () => void fireEvent.click(screen.getAllByTestId('collect-tag-toggle')[0]));
        expect(screen.getByText('No rows in the last hour.')).toBeInTheDocument();
        expect(screen.getByTestId('collect-tag-explore')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Add to Analysis studio' }));
        expect(sSources).toEqual([{ database: 'MACHBASEDB', user: 'SYS', table: 'VIBRATION', tag: 'motor_03' }]);
        expect(mockOpen.screen).toHaveBeenCalledWith('studio');
    });

    it('says when there is no tag table, and when the list could not be read', async () => {
        mockTables.mockRejectedValueOnce(new Error('connection refused')).mockResolvedValue([]);
        await showTags();
        expect(screen.getByText('connection refused')).toBeInTheDocument();
        await act(async () => void fireEvent.click(screen.getByTestId('collect-retry')));
        expect(screen.getByText('No tag tables')).toBeInTheDocument();
    });
});
