import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { ShareButton } from './ShareButton';

jest.mock('react-tooltip', () => ({ Tooltip: ({ content }: { content: string }) => <span data-testid="tooltip">{content}</span> }));
jest.mock('../modal/ShareModal', () => ({ __esModule: true, default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => isOpen ? <button onClick={onClose}>Close modal</button> : null }));

test('changes the share tooltip with the language and keeps the modal working', async () => {
    await act(async () => { await i18n.changeLanguage('en'); });
    try {
        const { container } = render(<ShareButton />);
        expect(screen.getByTestId('tooltip')).toHaveTextContent('Share');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('tooltip')).toHaveTextContent('공유');
        fireEvent.click(container.querySelector('.icon-btn-wrapper')!);
        expect(screen.getByText('Close modal')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Close modal'));
        expect(screen.queryByText('Close modal')).not.toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
