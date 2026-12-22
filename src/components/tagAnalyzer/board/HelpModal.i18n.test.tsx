import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { HelpModal } from './HelpModal';

test('switches help descriptions and keeps the close action', async () => {
    const close = jest.fn();
    render(<HelpModal onClose={close} />);
    expect(screen.getByText('Board Header')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('보드 상단')).toBeInTheDocument();
        expect(screen.getByText('선택한 패널을 겹쳐 비교할 수 있습니다.')).toBeInTheDocument();
        expect(screen.getAllByText('RAW')).toHaveLength(2);
        expect(screen.getByTestId('tag-analyzer-help-dialog').querySelectorAll('.taz-help-modal__item')).toHaveLength(22);
        expect(screen.getByTestId('tag-analyzer-help-dialog')).not.toHaveTextContent('tag-help.sections');
        fireEvent.click(screen.getByTestId('tag-analyzer-help-close-button'));
        expect(close).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
