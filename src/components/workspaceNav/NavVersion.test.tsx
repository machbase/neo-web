import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NavVersion } from './NavVersion';

// The server's version under the menu's logo (it was the side panel's top line, Side.Root).

const originalOpen = window.open;
beforeEach(() => {
    window.open = jest.fn();
});
afterEach(() => {
    window.open = originalOpen;
});

test('shows the version alone when there is no word on updates', () => {
    render(<NavVersion pVersion="v8.5.2" pMini={false} pTooltipId="tip" />);
    const sButton = screen.getByRole('button', { name: 'Machbase-neo v8.5.2, open release page' });
    expect(sButton).toHaveTextContent(/^v8\.5\.2$/);
    expect(screen.queryByText('latest')).not.toBeInTheDocument();
});

test('says latest', async () => {
    render(<NavVersion pVersion="v8.5.6" pStatus={{ state: 'latest', currentVersion: 'v8.5.6', latestVersion: 'v8.5.6' }} pMini={false} pTooltipId="tip" />);
    expect(screen.getByText('latest')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Machbase-neo v8.5.6, latest version, open release page');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('최신 버전')).toBeInTheDocument();
        expect(screen.getByText('v8.5.6')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('shows the new version when one is out', () => {
    render(<NavVersion pVersion="v8.5.2" pStatus={{ state: 'update-available', currentVersion: 'v8.5.2', latestVersion: 'v8.5.6' }} pMini={false} pTooltipId="tip" />);
    expect(screen.getByText('v8.5.6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Machbase-neo v8.5.2, new version v8.5.6 available, open release page' })).toBeInTheDocument();
});

test('opens the release notes, from the icon too', () => {
    const { unmount } = render(<NavVersion pVersion="v8.5.2" pMini={false} pTooltipId="tip" />);
    fireEvent.click(screen.getByRole('button', { name: /Machbase-neo v8.5.2/ }));
    unmount();
    render(<NavVersion pVersion="v8.5.2" pStatus={{ state: 'update-available', currentVersion: 'v8.5.2', latestVersion: 'v8.5.6' }} pMini pTooltipId="tip" />);
    const sIcon = screen.getByRole('button', { name: 'Machbase-neo v8.5.2, new version v8.5.6 available, open release page' });
    expect(sIcon).toHaveAttribute('data-tooltip-content', 'Machbase-neo v8.5.2, new version v8.5.6 available, open release page');
    expect(sIcon).toHaveTextContent('');
    fireEvent.click(sIcon);
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(window.open).toHaveBeenCalledWith('https://docs.machbase.com/neo/releases/', '_blank', 'noopener,noreferrer');
});
