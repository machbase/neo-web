import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import TimeRangeModal from '@/components/dashboard/controls/TimeRangeModal';

it('keeps a reversed interval open and reports it in the current language', async () => {
    const save = jest.fn();
    const close = jest.fn();
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    render(
        <RecoilRoot>
            <TimeRangeModal pStartTime="2026-01-01 12:00:00" pEndTime="2026-01-01 06:00:00" pSetTime={save} pSetTimeRangeModal={close} />
        </RecoilRoot>
    );
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            const ko = language === 'ko';
            fireEvent.click(screen.getByRole('button', { name: ko ? '적용' : 'Apply' }));
            expect(error).toHaveBeenLastCalledWith(ko ? '시작 시각은 종료 시각보다 이전이어야 합니다.' : 'The start time must be earlier than the end time.',
                expect.objectContaining({ content: expect.anything() }));
            expect(save).not.toHaveBeenCalled();
            expect(close).not.toHaveBeenCalled();
        }
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
