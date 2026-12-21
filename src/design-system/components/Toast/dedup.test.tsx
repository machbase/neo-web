// The dedup key. Without it, a double-clicked Save or a retried delete stacks two identical toasts,
// because react-hot-toast generates a fresh id per call. Passing a stable `id` makes it replace the
// visible toast instead. This asserts the option actually reaches react-hot-toast — the wrapper
// building its own options object is exactly where it would get dropped.

import { act, render, screen } from '@testing-library/react';
import toast from 'react-hot-toast';
import i18n from '@/i18n';
import { LiveText } from '@/i18n/LiveText';
import { Toast } from './index';

jest.mock('react-hot-toast', () => ({ __esModule: true, default: jest.fn() }));

const optionsOf = (aCallIndex = 0) => (toast as unknown as jest.Mock).mock.calls[aCallIndex][1];

describe('Toast dedup id', () => {
    beforeEach(() => jest.clearAllMocks());

    it('forwards the id so repeat calls replace rather than stack', () => {
        Toast.error('boom', { id: 'timer-delete' });
        expect(optionsOf().id).toBe('timer-delete');
    });

    it('shares one id across the success and error of the same action', () => {
        Toast.error('boom', { id: 'timer-delete' });
        Toast.success('gone', { id: 'timer-delete' });
        expect(optionsOf(0).id).toBe(optionsOf(1).id);
    });

    it('leaves id undefined when the caller sets none, keeping one-toast-per-call', () => {
        Toast.info('hello');
        expect(optionsOf().id).toBeUndefined();
    });

    it('still applies the design-system defaults alongside an id', () => {
        Toast.warning('careful', { id: 'shell-create' });
        expect(optionsOf()).toEqual(expect.objectContaining({ id: 'shell-create', duration: 3000, position: 'top-right' }));
    });

    it('drops blank messages before they ever reach react-hot-toast', () => {
        Toast.success('   ', { id: 'noop' });
        expect(toast).not.toHaveBeenCalled();
    });

    it('re-renders visible reactive toast text when UI language changes while keeping the same id', async () => {
        Toast.error(i18n.t('file-explorer-errors.tree-failed.error'), {
            id: 'file-explorer-refresh',
            testId: 'live-toast',
            content: <LiveText render={(t) => t('file-explorer-errors.tree-failed.error')} />,
        });
        expect(optionsOf().id).toBe('file-explorer-refresh');
        const renderer = (toast as unknown as jest.Mock).mock.calls[0][0];
        render(renderer({ id: 'file-explorer-refresh' }));
        try {
            expect(screen.getByTestId('live-toast')).toHaveTextContent('Failed to load the file tree.');
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByTestId('live-toast')).toHaveTextContent('파일 목록을 불러오지 못했습니다.');
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });
});
