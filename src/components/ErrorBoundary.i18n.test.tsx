import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import ErrorBoundary from './ErrorBoundary';
import { ErrorCard } from '@/design-system/components/ErrorBoundary';

jest.mock('@/components/LegacyBrowserNotice/featureDetection', () => ({ needsLegacyBrowserNotice: () => false }));
const Broken = (): JSX.Element => { throw new Error('Engine: original diagnostic'); };

test('translates error controls while keeping diagnostics and custom action text', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
        render(<><ErrorBoundary><Broken /></ErrorBoundary><ErrorCard name="panel" variant="unit" message="Server: original message" onRetry={jest.fn()} actions={[{ label: 'Plant A', testId: 'custom', onClick: jest.fn() }]} /></>);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('예상하지 못한 오류가 발생했습니다')).toBeInTheDocument();
        expect(screen.getByText('표시하지 못했습니다.')).toBeInTheDocument();
        expect(screen.getByText('Engine: original diagnostic')).toBeInTheDocument();
        expect(screen.getByText('Server: original message')).toBeInTheDocument();
        expect(screen.getByText('Plant A')).toBeInTheDocument();
    } finally {
        log.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('keeps English recovery controls usable even if the translator throws', () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const brokenT = jest.spyOn(i18n, 't').mockImplementation(() => { throw new Error('broken translator'); });
    const redirect = jest.spyOn(ErrorBoundary.prototype, 'redirectToLogin').mockImplementation(() => undefined);
    try {
        render(<ErrorBoundary><Broken /></ErrorBoundary>);
        expect(screen.getByText('An unexpected error occurred')).toBeInTheDocument();
        expect(screen.getByText('Engine: original diagnostic')).toBeInTheDocument();
        screen.getByRole('button', { name: 'Go to Login' }).click();
        expect(redirect).toHaveBeenCalledTimes(1);
    } finally {
        redirect.mockRestore();
        brokenT.mockRestore();
        log.mockRestore();
    }
});
