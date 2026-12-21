
import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { CopyBlock } from './index';

jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));

it('translates copy state while leaving the copied text unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<CopyBlock content="SQL SELECT * FROM TAG" />);
        fireEvent.click(screen.getByRole('button', { name: '복사' }));
        expect(ClipboardCopy).toHaveBeenCalledWith('SQL SELECT * FROM TAG');
        expect(screen.getByRole('button', { name: '복사됨!' })).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByRole('button', { name: 'Copied!' })).toBeInTheDocument();
        fireEvent.mouseOut(screen.getByRole('button', { name: 'Copied!' }));
        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
