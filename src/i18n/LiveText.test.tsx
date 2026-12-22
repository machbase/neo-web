import { act, render, screen } from '@testing-library/react';
import type { ToastOptions } from '@/design-system/components/Toast';
import i18n from './index';
import { showTranslatedToast } from './LiveText';

it('updates an open notification in both directions without reissuing it or modifying server text', async () => {
    const raw = 'Network error: SQL {{name}} / Already first.';
    const show = jest.fn((_message: string, _options?: ToastOptions) => 'existing');
    const id = showTranslatedToast(show, t => t('line-chart.network-error.error', { reason: raw }), {
        id: 'action', testId: 'action-result', duration: 2000,
    });
    expect(id).toBe('existing');
    const [initial, options] = show.mock.calls[0];
    expect(initial).toBe('Network error: ' + raw);
    expect(options).toMatchObject({ id: 'action', testId: 'action-result', duration: 2000 });
    render(<div data-testid="live">{options?.content}</div>);
    const message = screen.getByTestId('live');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(message.textContent).toBe('네트워크 오류: ' + raw);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(message.textContent).toBe(initial);
        expect(show).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
