import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { ServerPulse } from './ServerPulse';
import { fetchServerPulse } from './serverMetrics';

jest.mock('./serverMetrics', () => ({
    fetchServerPulse: jest.fn(),
    PULSE_METRICS: [{ name: 'ps:cpu_percent', label: 'CPU', unit: '%', decimals: 1, color: '#fff' }, { name: 'sys:append:data:success', label: 'Rows appended', unit: '/ min', decimals: 0, color: '#fff' }],
}));

test('translates server metric controls without changing the readings or refetching', async () => {
    (fetchServerPulse as jest.Mock).mockResolvedValue({ series: { 'ps:cpu_percent': [{ time: 1000, value: 42.5 }], 'sys:append:data:success': [{ time: 1000, value: 123 }] }, metricCount: 7 });
    render(<ServerPulse pIsActive pOnOpenDashboard={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('pulse-recorded')).toHaveTextContent('7'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('최근 10분간 기록된 지표')).toBeInTheDocument();
        expect(screen.getByTestId('pulse-recorded')).toHaveTextContent('7개');
        expect(screen.getByTestId('pulse-ps%3Acpu_percent')).toHaveTextContent('42.5');
        expect(screen.getByText('ps:cpu_percent')).toBeInTheDocument();
        expect(screen.getByTestId('pulse-sys%3Aappend%3Adata%3Asuccess')).toHaveTextContent('123/ 분');
        expect(fetchServerPulse).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
