import { act, fireEvent, render, screen } from '@testing-library/react';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import CreatePanelFooter from './CreatePanelFooter';
import { DistanceRangeBlock } from './DistanceRangeBlock';

jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn() }));
jest.mock('./Block', () => ({ Block: () => null }));
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));

const read = jest.mocked(fetchBlockTimeMinMax);
const tag = { column: 'NAME', operator: '=', value: 'A', useFilter: true };
const panel = (filter: object[]) => ({
    type: 'Line', transformBlockList: [],
    blockList: [{ id: 'source', type: 'tag', table: 'SYS.SENSOR', name: 'NAME', useCustom: true, time: 'OD',
        tableInfo: [['NAME', 5], ['OD', 20, 0, 1, 0x01000000], ['VALUE', 5], ['READING', 20]], filter,
        values: [{ value: 'READING', aggregator: 'value' }] }],
});
const variables = [{ key: '{{limit}}', use: { value: '5' } }, { key: '{{kind}}', use: { value: 'idle' } }];

afterEach(() => read.mockReset());

test.each([
    { useTyping: true, typingValue: 'VALUE > {{limit}}' },
    { useTyping: true, typingValue: "VALUE = '{{kind}}'" },
    { useTyping: true, typingValue: 'VALUE = "{{kind}}"' },
    { useTyping: true, typingValue: 'VALUE IN ("{{kind}}")' },
    { useTyping: true, useFilter: false, typingValue: '' },
    { useTyping: true, useFilter: false, typingValue: '   ' },
    { ...tag, column: 'VALUE', value: '{{kind}}' },
])('the editor passes board selections to the slider and quick windows (%#)', async row => {
    const option = panel([tag, row]);
    const original = structuredClone(option);
    read.mockResolvedValue([[7, 92]]);
    render(<CreatePanelFooter pTableList={[[1]]} pVariables={variables} pPanelOption={option} pSetPanelOption={jest.fn()} />);
    await act(async () => { fireEvent.click(screen.getByTestId('tab-range')); });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD' }), 'A');
    expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('7–92');
    expect(screen.getByTestId('distance-range-slider')).toBeInTheDocument();
    expect(screen.getByTestId('distance-quick')).toBeInTheDocument();
    expect(option).toEqual(original);
});

test('a changed filter supersedes an outstanding measurement and clears unavailable bounds', async () => {
    let resolve!: (rows: number[][]) => void;
    read.mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValueOnce([[1, 20]]);
    const scene = (value: string) => <DistanceRangeBlock pPanelOption={panel([{ ...tag, value }])} pSetPanelOption={jest.fn()} />;
    const view = render(scene('A'));
    expect(read).toHaveBeenCalledWith(expect.anything(), 'A');
    await act(async () => { view.rerender(scene('B')); });
    expect(read).toHaveBeenLastCalledWith(expect.anything(), 'B');
    expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('1–20');
    await act(async () => { resolve([[7, 92]]); });
    expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('1–20');
    await act(async () => { view.rerender(scene('{{unresolved}}')); });
    expect(screen.queryByTestId('distance-range-slider')).toBeNull();
    expect(screen.queryByTestId('distance-quick')).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
});

test('the editor chooses the distance tab from the resolved axis without modifying the saved selection', async () => {
    const draft = panel([tag]);
    draft.blockList[0].time = '{{axis}}';
    read.mockResolvedValue([[7, 92]]);
    render(<CreatePanelFooter pTableList={[[1]]} pVariables={[{ key: '{{axis}}', use: { value: 'OD' } }]}
        pPanelOption={draft} pSetPanelOption={jest.fn()} />);
    await act(async () => { fireEvent.click(screen.getByTestId('tab-range')); });
    expect(screen.getByTestId('distance-quick')).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD' }), 'A');
    expect(draft.blockList[0].time).toBe('{{axis}}');
});

test('a new variable selection remeasures the same draft and drops stale controls on failure', async () => {
    const draft = panel([tag, { useTyping: true, typingValue: 'READING > {{limit}}' }]);
    const scene = (value: string) => <DistanceRangeBlock pPanelOption={draft} pSetPanelOption={jest.fn()}
        pVariables={[{ key: '{{limit}}', use: { value } }]} />;
    read.mockResolvedValueOnce([[7, 92]]).mockRejectedValueOnce(new Error('offline'));
    const view = render(scene('5'));
    expect(await screen.findByTestId('distance-quick')).toBeInTheDocument();
    await act(async () => { view.rerender(scene('7')); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0].filter[1].typingValue).toBe('READING > 7');
    expect(screen.queryByTestId('distance-quick')).toBeNull();
    expect(screen.getByTestId('from-input')).toBeInTheDocument();
});
