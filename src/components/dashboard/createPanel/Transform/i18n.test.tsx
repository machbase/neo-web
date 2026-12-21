import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { getTqlChart } from '@/api/repository/machiot';
import { Transform } from './index';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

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
