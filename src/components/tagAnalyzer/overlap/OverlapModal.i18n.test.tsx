import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { PanelSeriesRequestError } from '../panel/series/panelSeriesRequest';
import type { OverlapLoadError, UseOverlapDataCallbacks } from './useOverlapData';
import OverlapModal from './OverlapModal';

const mockShift = jest.fn();
let mockLoadError: OverlapLoadError | undefined;
let lastCallbacks: UseOverlapDataCallbacks | undefined;
jest.mock('./useOverlapData', () => ({
    useOverlapData: (_panels: unknown, callbacks?: UseOverlapDataCallbacks) => {
        lastCallbacks = callbacks;
        return {
            seriesGroups: [{ panelKey: 'p1', name: 'Plant A', sourceRange: { start: 10, end: 20 }, alignedRange: { start: 0, end: 10 }, seriesData: [], shiftValue: 0 }],
            isLoading: false,
            loadError: mockLoadError,
            refreshOverlapData: jest.fn(),
            shiftPanelRange: mockShift,
        };
    },
}));
jest.mock('@/components/chart/EChart', () => ({ EChart: () => null }));

afterEach(() => {
    mockLoadError = undefined;
    lastCallbacks = undefined;
    jest.restoreAllMocks();
});

test('translates controls and keeps the panel name and numeric shift', async () => {
    render(<OverlapModal initialPanels={[]} isNumericXAxis includeZeroInYAxisRange={false} onClose={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('겹쳐 보기 차트')).toBeInTheDocument();
        expect(screen.getByText('Plant A')).toBeInTheDocument();
        fireEvent.change(screen.getByTestId('shift-amount'), { target: { value: '3' } });
        fireEvent.click(screen.getByTestId('shift-right'));
        expect(mockShift).toHaveBeenCalledWith('p1', 3);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('keeps time-unit values while translating the labels', async () => {
    mockShift.mockClear();
    render(<OverlapModal initialPanels={[]} isNumericXAxis={false} includeZeroInYAxisRange={false} onClose={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByTestId('shift-unit'));
        fireEvent.click(screen.getByTestId('tag-analyzer-overlap-shift-unit-hour'));
        expect(screen.getByTestId('shift-unit')).toHaveTextContent('시간');
        fireEvent.click(screen.getByTestId('shift-right'));
        expect(mockShift).toHaveBeenCalledWith('p1', 3600000);

        fireEvent.click(screen.getByTestId('shift-unit'));
        fireEvent.click(screen.getByTestId('tag-analyzer-overlap-shift-unit-day'));
        expect(screen.getByTestId('shift-unit')).toHaveTextContent('일');
        fireEvent.click(screen.getByTestId('shift-right'));
        expect(mockShift).toHaveBeenLastCalledWith('p1', 86400000);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translates structured load and series errors at the UI boundary using live language', async () => {
    const toastSpy = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    mockLoadError = { kind: 'request', error: new PanelSeriesRequestError('Raw panel sampling requires a positive sample count.', 'sample-count') };
    render(<OverlapModal initialPanels={[]} isNumericXAxis={false} includeZeroInYAxisRange={false} onClose={jest.fn()} />);
    try {
        expect(screen.getByText('Raw panel sampling requires a positive sample count.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('원본 패널의 샘플 수는 0보다 커야 합니다.')).toBeInTheDocument();
        lastCallbacks?.onLoadError?.(mockLoadError);
        expect(toastSpy).toHaveBeenLastCalledWith('원본 패널의 샘플 수는 0보다 커야 합니다.', { content: expect.anything() });
        lastCallbacks?.onSeriesErrors?.([{ kind: 'request-failed', message: 'raw server', local: { key: 'not-array' } }]);
        expect(toastSpy).toHaveBeenLastCalledWith('선택한 값 열이 더 이상 ARRAY가 아닙니다.', { content: expect.anything() });
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
