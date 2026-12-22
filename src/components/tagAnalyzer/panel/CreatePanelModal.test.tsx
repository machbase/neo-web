import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { PanelSeriesCalculationMode } from '../seriesModel';
import { CreatePanelModal } from './CreatePanelModal';

const MOCK_SERIES = {
    key: 'series-1',
    table: 'TAG',
    sourceTagName: 'TAG_A',
    alias: 'Tag A',
    calculationMode: PanelSeriesCalculationMode.Average,
    useSecondaryAxis: false,
    id: undefined,
    useRollupTable: false,
    sourceColumns: {
        name: 'NAME',
        time: 'TIME',
        value: 'VALUE',
        timeBaseTime: false,
    },
};

jest.mock('./series/PanelSeriesEditor', () => ({
    PanelSeriesEditor: ({
        onSeriesListChange,
    }: {
        onSeriesListChange: (seriesList: typeof MOCK_SERIES[]) => void;
    }) => (
        <button
            type="button"
            onClick={() => onSeriesListChange([MOCK_SERIES])}
        >
            Select test series
        </button>
    ),
}));

describe('CreatePanelModal', () => {
    it('creates the configured panel and closes the modal', () => {
        const onClose = jest.fn();
        const onCreatePanel = jest.fn();

        render(
            <CreatePanelModal
                rollupTableList={{}}
                onClose={onClose}
                onCreatePanel={onCreatePanel}
            />,
        );

        const applyButton = screen.getByRole('button', { name: 'Apply' });
        expect(applyButton).toBeDisabled();

        fireEvent.change(screen.getByLabelText('Chart name'), {
            target: { value: 'Created panel' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Scatter' }));
        fireEvent.click(
            screen.getByRole('button', { name: 'Select test series' }),
        );
        expect(applyButton).toBeEnabled();
        fireEvent.click(applyButton);

        expect(onCreatePanel).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Created panel',
                query: expect.objectContaining({ tagSet: [MOCK_SERIES] }),
                display: expect.objectContaining({ chartType: 'Dot' }),
            }),
        );
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

it('keeps the editable default chart name verbatim across language changes', async () => {
    const onCreatePanel = jest.fn();
    render(<CreatePanelModal rollupTableList={{}} onClose={jest.fn()} onCreatePanel={onCreatePanel} />);
    try {
        expect(screen.getByLabelText('Chart name')).toHaveValue('New chart');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByLabelText('차트 이름')).toHaveValue('New chart');
        fireEvent.click(screen.getByRole('button', { name: 'Select test series' }));
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(onCreatePanel).toHaveBeenCalledWith(expect.objectContaining({ title: 'New chart' }));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps a user-entered name even if it matches the English default', async () => {
    render(<CreatePanelModal rollupTableList={{}} onClose={jest.fn()} onCreatePanel={jest.fn()} />);
    try {
        fireEvent.change(screen.getByLabelText('Chart name'), { target: { value: 'SQL chart' } });
        fireEvent.change(screen.getByLabelText('Chart name'), { target: { value: 'New chart' } });
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByLabelText('차트 이름')).toHaveValue('New chart');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('creates a chart with Korean controls without changing the stored chart type or user data', async () => {
    const { act } = await import('@testing-library/react');
    const i18n = (await import('@/i18n')).default;
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onCreatePanel = jest.fn();
        render(<CreatePanelModal rollupTableList={{}} onClose={jest.fn()} onCreatePanel={onCreatePanel} />);
        expect(screen.getByText('새 차트')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('차트 이름'), { target: { value: 'My SQL 차트' } });
        fireEvent.click(screen.getByRole('button', { name: '산점도' }));
        fireEvent.click(screen.getByRole('button', { name: 'Select test series' }));
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(onCreatePanel).toHaveBeenCalledWith(expect.objectContaining({
            title: 'My SQL 차트', query: expect.objectContaining({ tagSet: [MOCK_SERIES] }),
            display: expect.objectContaining({ chartType: 'Dot' }),
        }));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
