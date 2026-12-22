
import { render, screen } from '@testing-library/react';
import { useDialogFocus } from './useDialogFocus';

const Dialog = () => {
    useDialogFocus('focus-dialog');
    return <div data-testid="focus-dialog"><button data-modal-close aria-label="대화상자 닫기">×</button><button>First action</button></div>;
};

it('focuses the first action instead of the translated close button', () => {
    const visible = jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{ } as DOMRect] as unknown as DOMRectList);
    try {
        render(<Dialog />);
        expect(screen.getByRole('button', { name: 'First action' })).toHaveFocus();
    } finally { visible.mockRestore(); }
});
