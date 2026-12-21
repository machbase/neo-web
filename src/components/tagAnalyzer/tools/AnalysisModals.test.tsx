import i18n from '@/i18n';
import { SeriesSchemaError } from '../api/seriesSchemaError';
import { TableMetadataLocalError } from '../api/tableMetadataApi';
import { Toast } from '@/design-system/components';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FftChartRequestError, fftApi, type FftChartData } from '../api/fftApi';
import type { ChartSeriesData } from '../chart/chartData';
import type { PanelSeriesDefinition } from '../seriesModel';
import { SelectionSummaryPopover } from './AnalysisModals';
import {
    buildSelectionSummaryPayload,
    type FFTSelectionPayload,
} from './analysisModel';

jest.mock('../api/fftApi', () => ({
    FftChartRequestError: jest.requireActual('../api/fftApi').FftChartRequestError,
    fftApi: {
        fetchFftChartData: jest.fn(),
    },
}));

jest.mock('@/components/tql/ShowVisualization', () => ({
    ShowVisualization: () => <div data-testid="fft-chart" />,
}));

const SERIES = {
    key: 'series-1',
    sourceTagName: 'temperature',
} as PanelSeriesDefinition;

const SELECTION: FFTSelectionPayload = {
    start: 10,
    end: 20,
    seriesSummaries: [{
        series: SERIES,
        min: '1.00000',
        max: '2.00000',
        avg: '1.50000',
        sampleTimestamps: [10, 20],
    }],
};

const DENSE_SELECTION: FFTSelectionPayload = {
    ...SELECTION,
    start: 0,
    end: 7_500,
    seriesSummaries: [{
        ...SELECTION.seriesSummaries[0],
        sampleTimestamps: Array.from(
            { length: 16 },
            (_, index) => index * 500,
        ),
    }],
};

function chartData(data: ChartSeriesData['data']): ChartSeriesData {
    return {
        name: 'temperature',
        echartsName: 'temperature',
        data,
        yAxis: 0,
        color: undefined,
    };
}

test('builds selection statistics from values inside the selected range', () => {
    expect(
        buildSelectionSummaryPayload(
            { start: 10, end: 20 },
            [chartData([[5, 100], [10, 2], [15, null], [20, 4], [25, 200]])],
            [SERIES],
        ),
    ).toEqual({
        start: 10,
        end: 20,
        seriesSummaries: [{
            series: SERIES,
            min: '2.00000',
            max: '4.00000',
            avg: '3.00000',
            sampleTimestamps: [10, 20],
        }],
    });
});

test('returns no payload when the selection contains no values', () => {
    expect(
        buildSelectionSummaryPayload(
            { start: 10, end: 20 },
            [chartData([[5, 1], [15, null]])],
            [SERIES],
        ),
    ).toBeUndefined();
});

test('summarizes the remaining series when one series failed to load', () => {
    const second = { key: 'series-2', sourceTagName: 'pressure' } as PanelSeriesDefinition;
    expect(
        buildSelectionSummaryPayload(
            { start: 10, end: 20 },
            [{ ...chartData([]), isUnavailable: true }, chartData([[10, 3], [20, 5]])],
            [SERIES, second],
        )?.seriesSummaries,
    ).toEqual([expect.objectContaining({ series: second, min: '3.00000', max: '5.00000' })]);
});

test('rejects mismatched chart and panel series', () => {
    expect(() =>
        buildSelectionSummaryPayload(
            { start: 10, end: 20 },
            [],
            [SERIES],
        ),
    ).toThrow('Brush selection series mismatch');
});

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((complete) => {
        resolve = complete;
    });
    return { promise, resolve };
}

describe('FFT interactions', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    async function open3dFft(selection: FFTSelectionPayload): Promise<void> {
        jest.mocked(fftApi.fetchFftChartData).mockResolvedValue({
            chartID: 'fft-chart',
        });
        render(
            <SelectionSummaryPopover
                selection={selection}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw
                onClose={jest.fn()}
            />,
        );
        fireEvent.click(screen.getByRole('button', {
            name: 'Open FFT chart',
        }));
        const show3d = await screen.findByRole('button', {
            name: 'Show 3D FFT chart',
        });
        await waitFor(() => expect(show3d).toBeEnabled());
        fireEvent.click(show3d);
    }

    test.each([
        [new SeriesSchemaError('schema', { key: 'not-array' }), 'The selected value column is no longer an ARRAY.', '선택한 값 열이 더 이상 ARRAY가 아닙니다.'],
        [new TableMetadataLocalError('metadata', 'columns-failed'), 'Table columns request failed.', '테이블 열을 불러오지 못했습니다.'],
        [new Error('Table columns request failed.'), 'Table columns request failed.', 'Table columns request failed.'],
    ] as const)('updates FFT error details without querying again %s', async (failure, en, ko) => {
        const toast = jest.spyOn(Toast, 'error').mockImplementation(() => undefined);
        jest.mocked(fftApi.fetchFftChartData).mockRejectedValueOnce(failure);
        render(<SelectionSummaryPopover selection={SELECTION} position={{ x: 0, y: 0 }} isNumericXAxis={false} isRaw onClose={jest.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Open FFT chart' }));
        const error = await screen.findByTestId('tag-analyzer-fft-error');
        expect(error).toHaveTextContent(en);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(error).toHaveTextContent(ko);
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
            expect(toast).toHaveBeenCalledTimes(1);
        } finally {
            toast.mockRestore();
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('shows the generic FFT error once in the current language without retrying', async () => {
        jest.mocked(fftApi.fetchFftChartData).mockRejectedValueOnce(new FftChartRequestError());
        render(<SelectionSummaryPopover selection={SELECTION} position={{ x: 0, y: 0 }} isNumericXAxis={false} isRaw onClose={jest.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Open FFT chart' }));
        const error = await screen.findByTestId('tag-analyzer-fft-error');
        expect(within(error).getByText('Failed to load FFT chart.')).toBeInTheDocument();
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(within(error).getByText('FFT 차트를 불러오지 못했습니다.')).toBeInTheDocument();
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    test('keeps the server reason of a rejected FFT request in the chart area', async () => {
        jest.mocked(fftApi.fetchFftChartData).mockRejectedValue(
            new Error('MACHCLI-ERR-2025, Table T does not exist.'),
        );
        render(
            <SelectionSummaryPopover
                selection={SELECTION}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw
                onClose={jest.fn()}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Open FFT chart' }));

        expect(await screen.findByTestId('tag-analyzer-fft-error')).toHaveTextContent(
            'Failed to load FFT chart. MACHCLI-ERR-2025, Table T does not exist.',
        );
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByTestId('tag-analyzer-fft-error')).toHaveTextContent(
                'FFT 차트를 불러오지 못했습니다. MACHCLI-ERR-2025, Table T does not exist.',
            );
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    test('keeps FFT disabled and nonfunctional outside Raw mode', () => {
        render(
            <SelectionSummaryPopover
                selection={SELECTION}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw={false}
                onClose={jest.fn()}
            />,
        );

        const openFftButton = screen.getByRole('button', {
            name: 'Open FFT chart',
        });
        expect(openFftButton).toBeDisabled();
        expect(screen.getByTitle(
            'FFT is only allowed during raw mode',
        )).toBeInTheDocument();

        fireEvent.click(openFftButton);

        expect(fftApi.fetchFftChartData).not.toHaveBeenCalled();
        expect(screen.queryByText('FFT')).not.toBeInTheDocument();
    });

    test('rejects duplicate loads while pending and unlocks after success', async () => {
        const pendingRequest = deferred<FftChartData>();
        jest.mocked(fftApi.fetchFftChartData)
            .mockResolvedValueOnce({ chartID: 'initial-chart' })
            .mockReturnValueOnce(pendingRequest.promise)
            .mockResolvedValueOnce({ chartID: 'retry-chart' });
        render(
            <SelectionSummaryPopover
                selection={SELECTION}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw
                onClose={jest.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', {
            name: 'Open FFT chart',
        }));
        const applyButton = await screen.findByRole('button', {
            name: 'Apply values',
        });
        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
            expect(applyButton).toBeEnabled();
        });

        act(() => {
            applyButton.click();
            applyButton.click();
        });

        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(2);
        });
        expect(applyButton).toBeDisabled();

        await act(async () => {
            pendingRequest.resolve({ chartID: 'applied-chart' });
            await pendingRequest.promise;
        });
        await waitFor(() => expect(applyButton).toBeEnabled());

        fireEvent.click(applyButton);

        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(3);
            expect(applyButton).toBeEnabled();
        });
    });

    test('keeps the interval warning live without repeating a chart request', async () => {
        await open3dFft(DENSE_SELECTION);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByTestId('tag-analyzer-fft-warning')).toHaveTextContent('모든 3D FFT 간격의 표본이 16개보다 적습니다.');
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    test('warns instead of requesting a 3D FFT with too few samples', async () => {
        await open3dFft(DENSE_SELECTION);

        expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('tag-analyzer-fft-warning')).toHaveTextContent(
            'Every 3D FFT interval contains fewer than 16 samples. Increase the interval and apply again.',
        );

        fireEvent.change(screen.getByLabelText('Interval'), {
            target: { value: '8' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'ms' }));
        fireEvent.click(screen.getByRole('option', { name: 's' }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply values' }));

        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(2);
        });
        expect(fftApi.fetchFftChartData).toHaveBeenLastCalledWith(
            SERIES,
            { start: 0, end: 7_500 },
            0,
            0,
            8_000,
            expect.any(AbortSignal),
        );
        expect(screen.queryByTestId('tag-analyzer-fft-warning')).toBeNull();
    });

    test('warns when the selection has fewer than sixteen samples', async () => {
        await open3dFft(SELECTION);

        expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('tag-analyzer-fft-warning')).toHaveTextContent(
            '3D FFT requires at least 16 samples in the selected range.',
        );

        fireEvent.change(screen.getByLabelText('Interval'), {
            target: { value: '1000000' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Apply values' }));

        expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
    });

    test('keeps the selection summary open during console scrolling after FFT closes', async () => {
        jest.mocked(fftApi.fetchFftChartData).mockResolvedValue({ chartID: 'fft-chart' });

        function SelectionOwner() {
            const [isOpen, setOpen] = useState(true);
            return (
                <>
                    <div data-testid="console" />
                    {isOpen && (
                        <SelectionSummaryPopover
                            selection={SELECTION}
                            position={{ x: 0, y: 0 }}
                            isNumericXAxis={false}
                            isRaw
                            onClose={() => setOpen(false)}
                        />
                    )}
                </>
            );
        }

        render(<SelectionOwner />);
        fireEvent.click(screen.getByTestId('tag-analyzer-selection-open-fft'));
        await waitFor(() => expect(screen.getByTestId('tag-analyzer-fft-chart')).toHaveAttribute('aria-busy', 'false'));
        fireEvent.click(screen.getByTestId('tag-analyzer-fft-close'));
        expect(screen.getByTestId('tag-analyzer-selection-summary')).toBeVisible();

        fireEvent.scroll(screen.getByTestId('console'));
        fireEvent.scroll(window);
        expect(screen.getByTestId('tag-analyzer-selection-summary')).toBeVisible();

        fireEvent.click(screen.getByTestId('close'));
        expect(screen.queryByTestId('tag-analyzer-selection-summary')).not.toBeInTheDocument();
    });

    test('keeps reopening disabled until a closed FFT request finishes', async () => {
        const pendingRequest = deferred<FftChartData>();
        jest.mocked(fftApi.fetchFftChartData)
            .mockResolvedValueOnce({ chartID: 'initial-chart' })
            .mockReturnValueOnce(pendingRequest.promise)
            .mockResolvedValueOnce({ chartID: 'reopened-chart' });
        render(
            <SelectionSummaryPopover
                selection={SELECTION}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw
                onClose={jest.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', {
            name: 'Open FFT chart',
        }));
        const applyButton = await screen.findByRole('button', {
            name: 'Apply values',
        });
        await waitFor(() => expect(applyButton).toBeEnabled());
        fireEvent.click(applyButton);
        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(2);
        });
        const pendingSignal = jest.mocked(fftApi.fetchFftChartData).mock.calls[1][5];

        fireEvent.click(screen.getByRole('button', { name: 'Close' }));

        const reopenButton = screen.getByRole('button', {
            name: 'Open FFT chart',
        });
        expect(reopenButton).toBeDisabled();
        expect(
            screen.getByTitle('Wait for the current FFT request to finish.'),
        ).toBeInTheDocument();
        expect(pendingSignal?.aborted).toBe(false);

        fireEvent.click(reopenButton);
        expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(2);

        await act(async () => {
            pendingRequest.resolve({ chartID: 'applied-chart' });
            await pendingRequest.promise;
        });
        await waitFor(() => expect(reopenButton).toBeEnabled());

        fireEvent.click(reopenButton);

        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(3);
        });
    });

    test('aborts the active FFT request when its selection owner unmounts', async () => {
        const pendingRequest = deferred<FftChartData>();
        jest.mocked(fftApi.fetchFftChartData).mockReturnValueOnce(
            pendingRequest.promise,
        );
        const { unmount } = render(
            <SelectionSummaryPopover
                selection={SELECTION}
                position={{ x: 0, y: 0 }}
                isNumericXAxis={false}
                isRaw
                onClose={jest.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', {
            name: 'Open FFT chart',
        }));
        await waitFor(() => {
            expect(fftApi.fetchFftChartData).toHaveBeenCalledTimes(1);
        });
        const requestSignal = jest.mocked(fftApi.fetchFftChartData).mock.calls[0][5];
        expect(requestSignal?.aborted).toBe(false);

        unmount();

        expect(requestSignal?.aborted).toBe(true);
    });
});

test('shows Korean analysis controls and sends unchanged series and range to FFT', async () => {
    const i18n = (await import('@/i18n')).default;
    jest.mocked(fftApi.fetchFftChartData).mockResolvedValue({ chartID: 'fft-chart' });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<SelectionSummaryPopover selection={SELECTION} position={{ x: 0, y: 0 }} isNumericXAxis={false} isRaw onClose={jest.fn()} />);
        expect(screen.getByText('선택 영역 요약')).toBeInTheDocument();
        expect(screen.getByText('temperature')).toBeInTheDocument();
        expect(screen.getByText('1.00000')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'FFT 차트 열기' }));
        await waitFor(() => expect(fftApi.fetchFftChartData).toHaveBeenCalledWith(SERIES, { start: 10, end: 20 }, 0, 0, undefined, expect.any(AbortSignal)));
        expect(screen.getByText('차트 차원')).toBeInTheDocument();
        expect(screen.getByText('선택 범위')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('translates selected time duration while preserving the range and series', async () => {
    jest.mocked(fftApi.fetchFftChartData).mockClear();
    const i18n = (await import('@/i18n')).default;
    render(<SelectionSummaryPopover selection={DENSE_SELECTION} position={{ x: 0, y: 0 }} isNumericXAxis={false} isRaw onClose={jest.fn()} />);
    try {
        expect(screen.getByText('( 7s 500ms )')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('( 7초 500밀리초 )')).toBeInTheDocument();
        expect(screen.getByText('temperature')).toBeInTheDocument();
        expect(DENSE_SELECTION.end).toBe(7_500);
        expect(DENSE_SELECTION.seriesSummaries[0].sampleTimestamps).toHaveLength(16);
        expect(fftApi.fetchFftChartData).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
