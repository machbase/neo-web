import { act, fireEvent, render, screen } from '@testing-library/react';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { DatePicker } from './index';

test('an open date validation toast follows the language without applying a value', async () => {
    const apply = jest.fn();
    const error = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    try {
        render(<DatePicker pSetApply={apply} />);
        fireEvent.click(screen.getByRole('button', { name: 'Open date picker' }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        const [message, options] = error.mock.calls[0];
        const notice = render(<div>{options?.content ?? message}</div>);
        expect(notice.container).toHaveTextContent('Please select date.');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(notice.container).toHaveTextContent('날짜를 선택하세요.');
        expect(apply).not.toHaveBeenCalled();
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
