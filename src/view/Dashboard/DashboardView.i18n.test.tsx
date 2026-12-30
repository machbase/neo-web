import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getFiles } from '@/api/repository/fileTree';
import i18n from '@/i18n';
import PublicDashboard from '@/public-dashboard/components/Dashboard/DashboardView';
import Dashboard from './DashboardView';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ executeQuery: jest.fn().mockResolvedValue({ success: false }) }));
jest.mock('@/components/dashboard/panels/StandalonePanel', () => () => null);
jest.mock('@/public-dashboard/components/panels/Panel', () => () => null);

it.each([Dashboard, PublicDashboard])('keeps a damaged board distinct from a missing file across language changes', async (View) => {
    const originalFetch = global.fetch;
    const damaged = '{"dashboard":';
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => damaged });
    (getFiles as jest.Mock).mockResolvedValue(damaged);
    try {
        render(
            <MemoryRouter initialEntries={['/broken.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Routes><Route path="/*" element={<View />} /></Routes>
            </MemoryRouter>
        );
        const notice = await screen.findByTestId('dashboard-unreadable');
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(notice).toHaveTextContent(language === 'ko'
                ? '대시보드 파일을 읽을 수 없습니다. 파일이 손상되었을 수 있습니다.'
                : 'Cannot read this dashboard file. The file may be damaged.');
            expect(screen.queryByTestId('dashboard-not-found')).toBeNull();
        }
        expect(View === Dashboard ? getFiles : global.fetch).toHaveBeenCalledTimes(1);
    } finally {
        global.fetch = originalFetch;
        jest.clearAllMocks();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
