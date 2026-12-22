import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import LegacyBrowserNotice from './index';

jest.mock('./featureDetection', () => ({ needsLegacyBrowserNotice: () => true }));

it('translates the notice and retains the collapse and expand preference', async () => {
    localStorage.removeItem('legacy-browser-notice-collapsed');
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const view = render(<LegacyBrowserNotice />);
        expect(screen.getByRole('alert')).toHaveTextContent('브라우저가 완전히 지원되지 않습니다');
        fireEvent.click(screen.getByRole('button', { name: '안내 접기' }));
        expect(localStorage.getItem('legacy-browser-notice-collapsed')).toBe('1');
        view.unmount();
        render(<LegacyBrowserNotice />);
        fireEvent.click(screen.getByRole('button', { name: '브라우저 호환성 안내 보기' }));
        expect(localStorage.getItem('legacy-browser-notice-collapsed')).toBe('0');
        expect(screen.getByRole('alert')).toBeInTheDocument();
    } finally {
        localStorage.removeItem('legacy-browser-notice-collapsed');
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
