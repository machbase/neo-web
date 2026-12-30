import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { getTqlChart } from '@/api/repository/machiot';
import { Transform } from './index';
import { parseVariableCsv, VARIABLE_CSV_HEADER } from '../../variable/variableCsv';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

test.each([
    ['D * A-B-C', 'value(0) * 7', [3]],
    ['D * A-1', 'value(0) * 3', [3]],
    ['D * L-FACTOR.x', 'value(0) * 2', [3]],
    ['D * 2025-Q1', 'value(0) * 7', [3]],
    ['D * (strHasPrefix(`{{`, "{") ? {{factor}} : 1)', 'value(0) * (strHasPrefix(`{{`, "{") ? 7 : 1)', [3]],
    ['D * (strHasPrefix(`<<TXT\nx `B`\nTXT`, "x") ? {{factor}} : 1)', 'value(0) * (strHasPrefix(`<<TXT\nx `B`\nTXT`, "x") ? 7 : 1)', [3]],
    ['D * (`root\\{{dir}}` == `root\\logs` ? 2025-Q1 : 1)', 'value(0) * (`root\\logs` == `root\\logs` ? 7 : 1)', [3]],
    ['D * (strHasPrefix(`root\\logs`, `root\\`) ? 2025-Q1 : 1)', 'value(0) * (strHasPrefix(`root\\logs`, `root\\`) ? 7 : 1)', [3]],
    ['D * A--B', 'value(0) * 7', [3]],
    ['A-B', 'value(0)-value(1)', [0, 1]],
    ['A - B', 'value(0) - value(1)', [0, 1]],
    ['B', null, [3]],
    ['A * RATE-FACTOR', 'value(0) * 4'],
    ['A * RATE.K', 'value(0) * 4'],
    ["A * ('{{mode}}' == 'Y' ? 2 : 1) + 'A' + value(0)", "value(0) * ('Y' == 'Y' ? 2 : 1) + 'A' + value(0)"],
    ["A + 'A", null],
    ["A + B", null],
    ["A + '{{missing}}'", null],
] as [string, string | null, number[]?][])('FAKE validation checks the original Transform formula %s', async (value, expected, selectedBlockIdxList = [0]) => {
    const toast = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    const save = jest.fn();
    const item = { id: 'tr', alias: 'result', value, isVisible: true, selectedBlockIdxList };
    const option = { type: 'Line', blockList: ['a', 'b', 'c', 'd'].map(alias => ({ alias })), transformBlockList: [item] };
    const { variables } = parseVariableCsv([VARIABLE_CSV_HEADER,
        ['mode', '{{mode}}', 'Y'], ['value', 'value', '17'], ['rate', 'RATE', '3'], ['factor', 'FACTOR', '1'],
        ['hyphen', 'RATE-FACTOR', '4'], ['dot', 'RATE.K', '4'],
        ['abc', 'A-B-C', '7'], ['a1', 'A-1', '3'], ['lf', 'L-FACTOR.x', '2'],
        ['quarter', '2025-Q1', '7'], ['suffix', 'Q1', '1'], ['double', 'A--B', '7'],
        ['directory', '{{dir}}', 'logs'], ['multiplier', '{{factor}}', '7'],
    ]);
    jest.mocked(getTqlChart).mockReset().mockResolvedValue({ status: 200, data: { success: true, data: { rows: [[1]] } } } as any);
    try {
        render(<Transform pPanelOption={option} pVariables={variables} pSetPanelOption={save} pBlockCount={{ addable: true }} />);
        await act(async () => { fireEvent.blur(screen.getByTestId('formula')); });
        if (expected) {
            expect(getTqlChart).toHaveBeenCalledTimes(1);
            expect(jest.mocked(getTqlChart).mock.calls[0][0]).toContain('MAPVALUE(1, ' + expected + ')');
        } else expect(getTqlChart).not.toHaveBeenCalled();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ transformBlockList: [{ ...item, valid: !!expected }] }));
    } finally {
        toast.mockRestore();
        jest.mocked(getTqlChart).mockReset();
    }
});

it('translates formula controls while preserving formula and selected series', async () => {
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        const setOption = jest.fn();
        const item = { id: 't1', alias: 'SQL name', color: '#ffffff', value: 'value(0) * 2', valid: true, isVisible: true, selectedBlockIdxList: [0] };
        render(<Transform pPanelOption={{ type: 'Line', blockList: [], transformBlockList: [item] }} pVariables={[]} pSetPanelOption={setOption} pBlockCount={{ addable: true }} />);
        expect(screen.getByLabelText('별칭')).toHaveValue('SQL name');
        expect(screen.getByTestId('formula')).toHaveValue('value(0) * 2');
        fireEvent.change(screen.getByLabelText('별칭'), { target: { value: '새 이름' } });
        expect(setOption).toHaveBeenCalledWith(expect.objectContaining({ transformBlockList: [{ ...item, alias: '새 이름' }] }));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('opens the math documentation from the translated words in formula help', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const item = { id: 't1', alias: 'SQL name', color: '#ffffff', value: 'value(0)', valid: true, isVisible: true, selectedBlockIdxList: [0] };
    try {
        render(<Transform pPanelOption={{ type: 'Line', blockList: [], transformBlockList: [item] }} pVariables={[]} pSetPanelOption={jest.fn()} pBlockCount={{ addable: true }} />);
        fireEvent.click(screen.getByTestId('help'));
        for (const language of ['en', 'ko']) {
            await act(async () => { await i18n.changeLanguage(language); });
            const name = language === 'ko' ? '수학 함수' : 'mathematical functions';
            const link = screen.getByRole('link', { name });
            expect(link).toHaveTextContent(name);
            fireEvent.click(link);
            expect(open).toHaveBeenLastCalledWith('https://docs.machbase.com/neo/tql/utilities/#math', '_blank');
        }
        expect(open).toHaveBeenCalledTimes(2);
    } finally {
        open.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('changes only the generated custom series label, keeping the index and alias', async () => {
    const save = jest.fn();
    const option = {
        type: 'Line',
        blockList: [{ customFullTyping: { use: true }, color: '#ffffff' }],
        transformBlockList: [{ id: 't1', alias: 'custom(0)', color: '#ffffff', value: 'value(0)', valid: true, isVisible: true, selectedBlockIdxList: [0] }],
    };
    render(<Transform pPanelOption={option} pVariables={[]} pSetPanelOption={save} pBlockCount={{ addable: true }} />);
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(screen.getByTestId('series-select')).toHaveTextContent(language === 'ko' ? '직접 입력(0)' : 'custom(0)');
            expect(screen.getByDisplayValue('custom(0)')).toBeInTheDocument();
            expect(option.transformBlockList[0].selectedBlockIdxList).toEqual([0]);
        }
        expect(save).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates fallback chart load error on empty 500 formula check while preserving server reasons', async () => {
    const toastSpy = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    const option = {
        type: 'Line',
        blockList: [{ customFullTyping: { use: false }, alias: 'A', color: '#ffffff' }],
        transformBlockList: [{ id: 't1', alias: 'T', color: '#ffffff', value: 'value(0) + 1', valid: false, isVisible: true, selectedBlockIdxList: [0] }],
    };
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        jest.mocked(getTqlChart).mockResolvedValueOnce({ status: 500, statusText: '', headers: {}, data: { success: false } } as any);
        render(<Transform pPanelOption={option} pVariables={[]} pSetPanelOption={jest.fn()} pBlockCount={{ addable: true }} />);
        fireEvent.blur(screen.getByTestId('formula'));
        await waitFor(() => expect(toastSpy).toHaveBeenCalledWith('입력한 수식을 확인하세요. 차트를 불러오지 못했습니다.', { testId: 'dashboard-panel-editor-toast', content: expect.anything() }));

        toastSpy.mockClear();
        jest.mocked(getTqlChart).mockResolvedValueOnce({ status: 500, statusText: '', headers: {}, data: { success: false, reason: 'Failed to load the chart.' } } as any);
        fireEvent.blur(screen.getByTestId('formula'));
        await waitFor(() => expect(toastSpy).toHaveBeenCalledWith('입력한 수식을 확인하세요. Failed to load the chart.', { testId: 'dashboard-panel-editor-toast', content: expect.anything() }));
    } finally {
        toastSpy.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
