
import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Shell from './Shell';

jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn().mockResolvedValue({ reason: 'no session' }) }));
jest.mock('@xterm/xterm', () => ({ Terminal: jest.fn() }));
jest.mock('@xterm/addon-fit', () => ({ FitAddon: jest.fn() }));
jest.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: jest.fn() }));
jest.mock('@xterm/addon-attach', () => ({ AttachAddon: jest.fn() }));
jest.mock('@xterm/addon-webgl', () => ({ WebglAddon: jest.fn() }));

it('translates theme names and keeps the chosen setting', async () => {
    const original = global.ResizeObserver;
    global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<Shell pId="shell1" pSelectedTab="shell1" pInfo={{ shell: { id: 'SQL', theme: 'dark' } }} />);
        fireEvent.click(screen.getByRole('button', { name: '어두운색' }));
        fireEvent.click(screen.getByRole('option', { name: '흰색' }));
        expect(screen.getByRole('button', { name: '흰색' })).toBeInTheDocument();
        expect(screen.getByText('연결 중')).toBeInTheDocument();
    } finally {
        global.ResizeObserver = original;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it.each([
    ['en', 'Dark', 'Default'],
    ['ko', '어두운색', '기본'],
])('shows a translated label for every shell theme in %s', async (language, dark, defaultLabel) => {
    await i18n.changeLanguage(language);
    const view = render(<Shell pId="shell1" pSelectedTab="shell1" pInfo={{ shell: { id: 'SQL', theme: 'dark' } }} />);
    try {
        fireEvent.click(screen.getByRole('button', { name: dark }));
        const labels = screen.getAllByRole('option').map(option => option.textContent);
        expect(labels).toContain(defaultLabel);
        const translations: Record<string, { label: string }> = i18n.getResource(language, 'translation', 'shell-theme');
        expect(labels.sort()).toEqual(Object.values(translations).map(theme => theme.label).sort());
    } finally {
        view.unmount();
        await i18n.changeLanguage('en');
    }
});
