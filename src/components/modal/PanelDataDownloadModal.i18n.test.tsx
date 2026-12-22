import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { PanelDataDownloadModal } from './PanelDataDownloadModal';
import { sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';

jest.mock('@/utils/DashboardQueryParser', () => ({ DashboardQueryParser: jest.fn(() => [[{ sql: 'SELECT VALUE FROM SENSOR' }], [{ name: 'PlantA' }], []]), SqlResDataType: jest.fn() }));
jest.mock('@/utils/eChartHelper', () => ({ chartTypeConverter: jest.fn(() => 'line') }));
jest.mock('@/utils/sqlOriginDataDownloader', () => ({ sqlOriginDataDownloader: jest.fn(), DOWNLOADER_EXTENSION: { CSV: 'csv' } }));

test('translates download controls and preserves filename and SQL', async () => {
    render(<RecoilRoot><PanelDataDownloadModal setIsOpen={jest.fn()} pPanelInfo={{ blockList: [{ name: 'PlantA' }], type: 'line', w: 1 }} pDashboardTime={{ start: '1', end: '2' }} /></RecoilRoot>);
    await waitFor(() => expect(screen.getByDisplayValue('PlantA')).toBeInTheDocument());
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('패널 데이터 다운로드 (CSV)')).toBeInTheDocument();
        fireEvent.click(screen.getByText('다운로드'));
        await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(1));
        const [url, , filename] = (sqlOriginDataDownloader as jest.Mock).mock.calls[0];
        expect(decodeURIComponent(url)).toContain('SELECT VALUE FROM SENSOR');
        expect(filename).toBe('PlantA');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('distinguishes a block named 전체 from the batch download option', async () => {
    const { DashboardQueryParser } = await import('@/utils/DashboardQueryParser');
    (DashboardQueryParser as jest.Mock).mockReturnValue([
        [{ sql: 'SELECT 1' }, { sql: 'SELECT 2' }],
        [{ name: '전체' }, { name: '기온' }],
        [],
    ]);
    (sqlOriginDataDownloader as jest.Mock).mockClear();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        render(
            <RecoilRoot>
                <PanelDataDownloadModal
                    setIsOpen={jest.fn()}
                    pPanelInfo={{ blockList: [{ name: '전체' }, { name: '기온' }], type: 'line', w: 1 }}
                    pDashboardTime={{ start: '1', end: '2' }}
                />
            </RecoilRoot>,
        );
        await waitFor(() => expect(screen.getByDisplayValue('전체')).toBeInTheDocument());
        // Batch option shows total block count so it cannot be confused with the single block named '전체'.
        expect(screen.getByText('전체 (2개)')).toBeInTheDocument();
        fireEvent.click(screen.getByText('전체 (2개)'));
        expect(screen.getByDisplayValue('전체 (2개)')).toBeInTheDocument();
        fireEvent.click(screen.getByText('다운로드'));
        await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(2));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
