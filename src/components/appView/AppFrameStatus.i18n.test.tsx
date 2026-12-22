import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { AppFrameStatus } from './AppFrameStatus';

it('translates failure controls while preserving resource URLs and reload', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const reload = jest.fn();
        const resources = Array.from({ length: 6 }, (_, i) => `/apps/SQL_App/file${i}.js`);
        render(<AppFrameStatus pAppName="SQL_App" pHealth={{ status: 'error', failure: 'resource', failedResources: resources, reload }} />);
        expect(screen.getByText('앱의 리소스를 불러오지 못했습니다')).toBeInTheDocument();
        expect(screen.getByText('/apps/SQL_App/file0.js')).toBeInTheDocument();
        expect(screen.queryByText('/apps/SQL_App/file5.js')).not.toBeInTheDocument();
        expect(screen.getByText('1개 더 있음')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(reload).toHaveBeenCalledTimes(1);
        expect(resources).toHaveLength(6);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates the delayed loading message without changing the app name', async () => {
    jest.useFakeTimers();
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<AppFrameStatus pAppName="SQL_App" pHealth={{ status: 'loading', failure: null, failedResources: [], reload: jest.fn() }} />);
        act(() => { jest.advanceTimersByTime(2500); });
        expect(screen.getByText('SQL_App 불러오는 중…')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        jest.useRealTimers();
    }
});
