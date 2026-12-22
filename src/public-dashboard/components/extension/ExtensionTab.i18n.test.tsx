
import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ExtensionTab } from './ExtensionTab';
import { ClipboardCopy } from '../../utils/ClipboardCopy';

jest.mock('../../utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));

it('translates the copy button and copies the original SQL text', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<ExtensionTab.CopyButton pContent="SELECT * FROM TAG" />);
        fireEvent.click(screen.getByText('복사'));
        expect(ClipboardCopy).toHaveBeenCalledWith('SELECT * FROM TAG');
        expect(screen.getByText('복사됨!')).toBeInTheDocument();
        fireEvent.mouseOut(screen.getByText('복사됨!'));
        expect(screen.getByText('복사')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
