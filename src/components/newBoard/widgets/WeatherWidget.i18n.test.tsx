import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { WeatherWidget } from './WeatherWidget';

test('translates the weather description without changing the selected place or readings', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ current: { temperature_2m: 21, weather_code: 0, wind_speed_10m: 5, relative_humidity_2m: 40, is_day: 1 }, daily: { temperature_2m_max: [23], temperature_2m_min: [12] }, hourly: { time: [] } }) });
    try {
        render(<WeatherWidget pSettings={{ place: { name: 'Seoul Factory', country: 'KR', latitude: 37.5, longitude: 127 }, unit: 'c' }} pActive pOnConfigure={jest.fn()} />);
        await waitFor(() => expect(screen.getByText('Clear')).toBeInTheDocument());
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('맑음')).toBeInTheDocument();
        expect(screen.getByText('Seoul Factory')).toBeInTheDocument();
        expect(screen.getByText('40%')).toBeInTheDocument();
        expect(global.fetch).toHaveBeenCalledTimes(1);
    } finally {
        global.fetch = originalFetch;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
