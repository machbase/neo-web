import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { Modal } from './index';

it('translates default modal actions and still closes the dialog', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const onClose = jest.fn();
    render(<Modal.Root isOpen onClose={onClose}><Modal.Close /><Modal.Confirm /><Modal.Cancel /></Modal.Root>);
    expect(screen.getByRole('button', { name: '확인' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '대화상자 닫기' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { await i18n.changeLanguage('en'); });
});
