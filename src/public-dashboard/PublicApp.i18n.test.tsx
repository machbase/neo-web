import { act, render, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import PublicApp from './PublicApp';
import { fetchRollupVersion, getRollupTableList } from './api/repository/machiot';

jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => true }));
jest.mock('./api/repository/machiot', () => ({ fetchRollupVersion: jest.fn(), getRollupTableList: jest.fn() }));
jest.mock('./PublicRoutes', () => ({ PublicRoutes: () => <div>public view</div> }));

test('updates the public tab title without fetching data again and restores the original title', async () => {
    (fetchRollupVersion as jest.Mock).mockResolvedValue({ svrState: true });
    (getRollupTableList as jest.Mock).mockResolvedValue([]);
    document.title = 'Machbase Neo';
    const view = render(<PublicApp />);
    try {
        await waitFor(() => expect(getRollupTableList).toHaveBeenCalledTimes(1));
        expect(document.title).toBe('Machbase Neo - Public View');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(document.title).toBe('Machbase Neo - 공개 화면');
        expect(fetchRollupVersion).toHaveBeenCalledTimes(1);
        expect(getRollupTableList).toHaveBeenCalledTimes(1);
        view.unmount();
        expect(document.title).toBe('Machbase Neo');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
