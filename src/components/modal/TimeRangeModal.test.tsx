import { Toast } from '@/design-system/components';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import TimeRangeModal from './TimeRangeModal';
import i18n from '@/i18n';

const renderModal = (allowNegative: boolean) => {
    const save = jest.fn();
    render(
        <RecoilRoot>
            <TimeRangeModal
                pStartTime={-1000}
                pEndTime={1000}
                pSetTime={() => undefined}
                pSetTimeRangeModal={() => undefined}
                pSaveCallback={save}
                pLockTab="time"
                pAllowNegativeTime={allowNegative}
            />
        </RecoilRoot>
    );
    return save;
};

describe('TimeRangeModal negative timestamp opt-in', () => {
    test('allows a pre-1970 timestamp only when the caller opts in', () => {
        const save = renderModal(true);

        fireEvent.click(screen.getByText('Apply'));

        expect(save).toHaveBeenCalledWith(-1000, 1000);
    });

    test('keeps the existing negative timestamp rejection by default', () => {
        const save = renderModal(false);

        fireEvent.click(screen.getByText('Apply'));

        expect(save).not.toHaveBeenCalled();
    });
});

// #1565: the order check #1561 added refused a single-point range in the Data Viewer, which reads it.
describe('TimeRangeModal point range opt-in', () => {
    const renderPoint = (aTab: 'time' | 'distance', aAllowPoint: boolean) => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal
                    pStartTime={aTab === 'time' ? 1767225600000 : 50}
                    pEndTime={aTab === 'time' ? 1767225600000 : 50}
                    pSetTime={() => undefined}
                    pSetTimeRangeModal={() => undefined}
                    pSaveCallback={save}
                    pLockTab={aTab}
                    pAllowPointRange={aAllowPoint}
                />
            </RecoilRoot>
        );
        return save;
    };

    test.each(['time', 'distance'] as const)('applies a %s range whose edges are the same point when the caller opts in', (aTab) => {
        const save = renderPoint(aTab, true);
        fireEvent.click(screen.getByText('Apply'));
        expect(save).toHaveBeenCalledWith(...(aTab === 'time' ? [1767225600000, 1767225600000] : [50, 50]));
    });

    test.each(['time', 'distance'] as const)('translates a rejected %s range without saving it', async tab => {
        const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
        const save = renderPoint(tab, false);
        try {
            for (const lang of ['en', 'ko', 'en']) {
                await act(async () => { await i18n.changeLanguage(lang); });
                fireEvent.click(screen.getByText(lang === 'ko' ? '적용' : 'Apply'));
                const expected = tab === 'time'
                    ? (lang === 'ko' ? '시작 시각은 종료 시각보다 이전이어야 합니다.' : 'The start time must be earlier than the end time.')
                    : (lang === 'ko' ? '거리 범위의 시작값과 끝값은 달라야 합니다.' : 'The start and end of the range must be different.');
                expect(error).toHaveBeenLastCalledWith(expected, expect.objectContaining({ id: 'time-range-error', testId: 'time-range-error-toast' }));
            }
            expect(save).not.toHaveBeenCalled();
        } finally { error.mockRestore(); await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    test.each(['time', 'distance'] as const)('keeps refusing a %s point range by default', (aTab) => {
        const save = renderPoint(aTab, false);
        fireEvent.click(screen.getByText('Apply'));
        expect(save).not.toHaveBeenCalled();
    });
});

test('Korean preset keeps its original time expression', async () => {
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        const save = renderModal(true);
        fireEvent.click(screen.getByText('최근 5초'));
        fireEvent.click(screen.getByText('적용'));
        expect(save).toHaveBeenCalledWith('now-5s', 'now');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('error toast updates its rendered text live when the language switches', async () => {
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    try {
        renderModal(false);
        fireEvent.click(screen.getByText('Apply'));
        const options = error.mock.calls.at(-1)?.[1];
        expect(options?.id).toBe('time-range-error');
        expect(options?.content).toBeDefined();
        const view = render(<>{options?.content}</>);
        expect(view.container).toHaveTextContent('Please check the entered time.');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(view.container).toHaveTextContent('입력한 시간을 확인하세요.');
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

describe('TimeRangeModal exact range validation', () => {
    test.each([
        ['1796342400001.15625ms', '1796342400001.015625ms', true],
        ['1000ms', '1000ms', true],
        ['-1e-7ms', '1e-7ms', false],
    ] as const)('refuses %s to %s with negative times allowed=%s', (start, end, allowNegative) => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal pStartTime={start} pEndTime={end} pAllowNegativeTime={allowNegative}
                    pSetTime={() => undefined} pSetTimeRangeModal={() => undefined} pSaveCallback={save} />
            </RecoilRoot>,
        );
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(save).not.toHaveBeenCalled();
    });

    test('typing a four-digit distance saves a numeric coordinate', () => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal pLockTab="distance" pStartTime={0} pEndTime={2000}
                    pSetTime={() => undefined} pSetTimeRangeModal={() => undefined} pSaveCallback={save} />
            </RecoilRoot>,
        );
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: '1000' } });
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(save).toHaveBeenCalledWith(1000, 2000);
    });

    test.each([
        [1796342400123, 1796342401456],
        [1796342400123, 1796342400456],
    ] as const)('preserves bare numeric millisecond range %i to %i when applied untouched', (start, end) => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal pStartTime={start} pEndTime={end} pAllowNegativeTime
                    pSetTime={() => undefined} pSetTimeRangeModal={() => undefined} pSaveCallback={save} />
            </RecoilRoot>,
        );
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(save).toHaveBeenCalledWith(start, end);
    });

    test.each([
        ['999.125ms', '2000ms', '1970-01-01T00:00:02.750Z', 2750],
        ['1125ms', '2000ms', '1970-01-01T00:00:01.750Z', 1750],
    ] as const)('preserves ISO milliseconds when editing only the end edge (%s -> %s)', (start, end, editedEnd, expectedEnd) => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal pStartTime={start} pEndTime={end} pAllowNegativeTime
                    pSetTime={() => undefined} pSetTimeRangeModal={() => undefined} pSaveCallback={save} />
            </RecoilRoot>,
        );
        fireEvent.change(screen.getByTestId('to-input'), { target: { value: editedEnd } });
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(save).toHaveBeenCalledWith(start, expectedEnd);
    });

    test.each([
        ['2026-12-04T12:00:01.163Z', '2026-12-04T12:00:02.839Z', Date.parse('2026-12-04T12:00:01.163Z'), Date.parse('2026-12-04T12:00:02.839Z')],
        ['2026-12-04T12:00:01.163Z', '2026-12-04T12:00:01.839Z', Date.parse('2026-12-04T12:00:01.163Z'), Date.parse('2026-12-04T12:00:01.839Z')],
    ] as const)('preserves ISO millisecond range %s to %s on Apply', (start, end, expectedStart, expectedEnd) => {
        const save = jest.fn();
        render(
            <RecoilRoot>
                <TimeRangeModal pStartTime={start} pEndTime={end} pAllowNegativeTime
                    pSetTime={() => undefined} pSetTimeRangeModal={() => undefined} pSaveCallback={save} />
            </RecoilRoot>,
        );
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(save).toHaveBeenCalledWith(expectedStart, expectedEnd);
    });
});
