import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { getTqlChart } from '@/api/repository/machiot';
import Chart from './index';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn().mockResolvedValue({ data: { chartID: 'chart', jsAssets: [], jsCodeAssets: [] } }) }));
jest.mock('@/plugin/echartsRuntime', () => ({ loadChartAssets: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/sqlFormatter', () => ({ sqlBasicChartFormatter: jest.fn(() => 'SQL chart request') }));

test('translates axis labels without changing selected column names or running another query', async () => {
    render(<Chart pQueryList={[{ text: 'SELECT TIME, VALUE FROM T' } as never]} pChartAixsList={['TIME', 'VALUE']} pDisplay="" pSqlQueryTxt={() => 'SELECT TIME, VALUE FROM T'} />);
    await screen.findByText('X Axis');
    const count = (getTqlChart as jest.Mock).mock.calls.length;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('X축')).toBeInTheDocument();
        expect(screen.getByText('Y축')).toBeInTheDocument();
        expect(screen.getByText('TIME')).toBeInTheDocument();
        expect(screen.getByText('VALUE')).toBeInTheDocument();
        expect(getTqlChart).toHaveBeenCalledTimes(count);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
