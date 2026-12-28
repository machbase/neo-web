import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { getTqlChart } from '@/api/repository/machiot';
import Chart, { type ChartRun } from './index';

let mockOption: any;
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('./EChart', () => ({
    EChart: ({ option }: any) => {
        mockOption = option;
        return null;
    },
}));

const ask = getTqlChart as jest.Mock;
const at = (aMinute: number) => `2026-12-23 10:${String(aMinute).padStart(2, '0')}:00 +09:00`;
const ROWS = [
    ['a', at(0), 1, 10],
    ['b', at(0), 2, 20],
    ['a', at(1), 3, 30],
];
const run = (aChange: Partial<ChartRun> = {}): ChartRun => ({
    statement: { text: 'select * from T', env: { use: 'DB1' } } as ChartRun['statement'],
    timeZone: 'Asia/Seoul',
    columns: ['NAME', 'TIME', 'VALUE', 'N'],
    types: ['string', 'datetime', 'double', 'int32'],
    rows: ROWS,
    ...aChange,
});
const answer = (rows: unknown[][]) => ({ data: { success: true, data: { rows } } });
const draw = (aRun: ChartRun | undefined, aIsShown = true) => <Chart run={aRun} isRunning={false} isShown={aIsShown} />;
const names = () => mockOption.series.map(({ name }: { name: string }) => name);
const pick = (aId: string, aName: string) => {
    fireEvent.click(screen.getByTestId(`sql-chart-${aId}`));
    fireEvent.click(within(screen.getByTestId(`sql-chart-${aId}-menu`)).getByText(aName));
};

beforeEach(() => {
    ask.mockReset().mockResolvedValue(answer(ROWS));
    mockOption = undefined;
});

test("asks once, when it is first looked at, in the run's own database and zone", async () => {
    const sRun = run();
    const { rerender } = render(draw(sRun, false));
    expect(ask).not.toHaveBeenCalled();
    rerender(draw(sRun));
    expect((await screen.findAllByText('3 rows · Asia/Seoul')).length).toBeGreaterThan(0);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toMatch(/^SQL\(use\('DB1'\),`select \* from T`\)\nTAKE\(5001\)\n.*tz\('Asia\/Seoul'\)\)$/);
    rerender(draw(sRun, false));
    rerender(draw(sRun));
    expect(ask).toHaveBeenCalledTimes(1);
    rerender(draw(run()));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
});

test('picks are drawn from the rows already here', async () => {
    render(draw(run()));
    await screen.findAllByText('3 rows · Asia/Seoul');
    expect(names()).toEqual(['a', 'b']);
    pick('y', 'N');
    expect(screen.getByTestId('sql-chart-y-menu')).toBeInTheDocument();
    expect(names()).toEqual(['a · VALUE', 'a · N', 'b · VALUE', 'b · N']);
    fireEvent.keyDown(document, { key: 'Escape' });
    pick('split', 'None');
    expect(names()).toEqual(['VALUE', 'N']);
    fireEvent.click(screen.getByTestId('sql-chart-dot'));
    expect(mockOption.series[0].type).toBe('scatter');
    pick('x', 'NAME');
    expect(screen.queryByTestId('sql-chart-split')).not.toBeInTheDocument();
    expect(mockOption.xAxis.data).toEqual(['a', 'b', 'a']);
    expect(ask).toHaveBeenCalledTimes(1);
});

test('a name in the legend hides its line, the last one stays, and the colours are kept', async () => {
    render(draw(run()));
    const sLegend = await screen.findByRole('group', { name: /Legend/ });
    const colorOf = () => mockOption.series.map(({ lineStyle }: any) => lineStyle.color);
    const sSecond = colorOf()[1];
    fireEvent.click(within(sLegend).getByText('a'));
    expect(names()).toEqual(['b']);
    expect(colorOf()).toEqual([sSecond]);
    fireEvent.click(within(sLegend).getByText('b'));
    expect(names()).toEqual(['b']);
});

test('more than 5,000 rows are cut there, and it says so', async () => {
    ask.mockResolvedValue(answer(Array.from({ length: 5001 }, (_, i) => ['a', at(i % 60), i, i])));
    render(draw(run()));
    expect((await screen.findAllByText('First 5,000 rows only · Asia/Seoul')).length).toBeGreaterThan(0);
    expect(mockOption.series[0].data).toHaveLength(5000);
});

test('a failed read tells why and is asked again by the button, with the choices still there', async () => {
    ask.mockResolvedValueOnce({ status: 200, headers: {}, data: { success: false, reason: 'no such table' } });
    render(draw(run()));
    expect(await screen.findByText('no such table')).toBeInTheDocument();
    expect(screen.getByTestId('sql-chart-x')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sql-chart-retry'));
    expect((await screen.findAllByText('3 rows · Asia/Seoul')).length).toBeGreaterThan(0);
    expect(ask).toHaveBeenCalledTimes(2);
});

test("a cut connection is told in the screen's words, not the browser's", async () => {
    ask.mockResolvedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' }));
    render(draw(run()));
    expect(await screen.findByTestId('sql-chart-retry')).toBeInTheDocument();
    expect(screen.queryByText('Network Error')).toBeNull();
    expect(screen.getByText(/server did not respond|not respond|did not answer/i)).toBeInTheDocument();
});

test('with nothing to draw it asks for nothing: an INSERT is not run again', () => {
    const { rerender } = render(draw(run({ columns: ['MESSAGE'], types: ['string'], rows: [['a row inserted.']] })));
    expect(screen.getByText('There is no number column to draw')).toBeInTheDocument();
    rerender(draw(run({ rows: [] })));
    expect(screen.getByText('There is nothing to draw')).toBeInTheDocument();
    rerender(draw(undefined));
    expect(screen.getByText('There is no result yet')).toBeInTheDocument();
    expect(ask).not.toHaveBeenCalled();
});

test('changes its words with the language without asking again', async () => {
    render(draw(run()));
    await screen.findAllByText('3 rows · Asia/Seoul');
    try {
        await act(async () => void (await i18n.changeLanguage('ko')));
        expect(screen.getByText('X축')).toBeInTheDocument();
        expect(screen.getByText('나누는 기준')).toBeInTheDocument();
        expect(screen.getByTestId('sql-chart-x')).toHaveTextContent('TIME');
        expect(ask).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => void (await i18n.changeLanguage('en')));
    }
});
