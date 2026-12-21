import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Modal } from '@/design-system/components/Modal';
import { Modal as PublicModal } from '@/public-dashboard/components/modal/Modal';
import { Modal as LegacyModal } from '@/components/modal/Modal';

const Bomb = () => {
    throw new Error('boom');
};

// #1547: a dialog that fails to render keeps the failure inside the dialog, and can still be closed.
describe('Modal error boundary', () => {
    let sConsoleError: jest.SpyInstance;

    beforeEach(() => {
        sConsoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        sConsoleError.mockRestore();
    });

    it('shows the card inside the dialog and leaves the page rendered', () => {
        const onClose = jest.fn();
        render(
            <>
                <div>page</div>
                <Modal.Root isOpen onClose={onClose} data-testid="time-range-dialog">
                    <Modal.Body>
                        <Bomb />
                    </Modal.Body>
                </Modal.Root>
            </>,
        );

        expect(screen.getByText('page')).toBeInTheDocument();
        const sCard = screen.getByTestId('error-boundary-dialog%3Atime-range-dialog');
        expect(screen.getByTestId('time-range-dialog')).toContainElement(sCard);

        fireEvent.click(screen.getByTestId('close-dialog'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does the same for the legacy modal', () => {
        const onClose = jest.fn();
        render(
            <>
                <div>page</div>
                <LegacyModal className="value-detail" onOutSideClose={onClose}>
                    <Bomb />
                </LegacyModal>
            </>,
        );

        expect(screen.getByText('page')).toBeInTheDocument();
        expect(screen.getByTestId('error-boundary-dialog%3Avalue-detail')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('close-dialog'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

it('translates the legacy error close action and still closes the dialog', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onClose = jest.fn();
        render(<LegacyModal onOutSideClose={onClose}><Bomb /></LegacyModal>);
        fireEvent.click(screen.getByRole('button', { name: '닫기' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
        consoleError.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates the public dashboard error close action and closes it', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onClose = jest.fn();
        render(<PublicModal onOutSideClose={onClose}><Bomb /></PublicModal>);
        fireEvent.click(screen.getByRole('button', { name: '닫기' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
        consoleError.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
