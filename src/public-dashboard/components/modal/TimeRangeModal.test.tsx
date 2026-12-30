import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import TimeRangeModal from '@/components/dashboard/controls/TimeRangeModal';

describe('public TimeRangeModal', () => {
    it('has no Recoil imports', () => {
        const source = readFileSync(join(__dirname, '../../../components/dashboard/controls/TimeRangeModal.tsx'), 'utf8');
        expect(source).not.toMatch(/['"](?:@\/recoil\/recoil|recoil)['"]/);
    });

    it('applies both time inputs and the refresh interval, then closes without a Recoil root', () => {
        const setTime = jest.fn();
        const save = jest.fn();
        const Host = () => {
            const [open, setOpen] = useState(true);
            return open ? (
                <TimeRangeModal
                    pStartTime="now-1h"
                    pEndTime="now"
                    pRefresh="Off"
                    pShowRefresh
                    pSetTime={setTime}
                    pSaveCallback={save}
                    pSetTimeRangeModal={setOpen}
                />
            ) : null;
        };
        render(<Host />);

        fireEvent.change(screen.getByDisplayValue('now-1h'), { target: { value: 'now-30m' } });
        fireEvent.change(screen.getByDisplayValue('now'), { target: { value: 'now-5m' } });
        fireEvent.click(screen.getByRole('button', { name: 'Off' }));
        fireEvent.click(screen.getByRole('option', { name: '5 seconds' }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        const previous = {
            id: 'board',
            dashboard: { title: 'Sensors', panels: [{ id: 'panel' }], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } },
        };
        expect(setTime).toHaveBeenCalledTimes(1);
        expect(setTime.mock.calls[0][0](previous)).toEqual({
            ...previous,
            dashboard: { ...previous.dashboard, timeRange: { start: 'now-30m', end: 'now-5m', refresh: '5 seconds' } },
        });
        expect(previous.dashboard.timeRange).toEqual({ start: 'now-1h', end: 'now', refresh: 'Off' });
        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith('now-30m', 'now-5m');
        expect(screen.queryByText('Time Range')).not.toBeInTheDocument();
    });

    it('keeps the hidden refresh interval when applying absolute timestamps', () => {
        const setTime = jest.fn();
        const save = jest.fn();
        render(
            <TimeRangeModal pStartTime={1700000000000} pEndTime={1700003600000} pRefresh="1 minute" pSetTime={setTime} pSaveCallback={save} pSetTimeRangeModal={jest.fn()} />
        );

        expect(screen.queryByText('Refresh')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(save).toHaveBeenCalledWith(1700000000000, 1700003600000);
        expect(setTime.mock.calls[0][0]({ dashboard: {} }).dashboard.timeRange.refresh).toBe('1 minute');
    });

    it('rejects a reversed range and lets the user cancel without changing the board', () => {
        const setTime = jest.fn();
        const save = jest.fn();
        const setOpen = jest.fn();
        render(<TimeRangeModal pStartTime="now" pEndTime="now-1h" pSetTime={setTime} pSaveCallback={save} pSetTimeRangeModal={setOpen} />);

        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(setOpen).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(setOpen).toHaveBeenCalledWith(false);
        expect(setTime).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });
});

describe('public-dashboard TimeRangeModal millisecond preservation', () => {
    test('preserves a same-second sub-second range on untouched Apply', () => {
        const start = Date.parse('2026-12-04T12:00:01.163Z');
        const end = Date.parse('2026-12-04T12:00:01.839Z');
        const setTime = jest.fn();
        const save = jest.fn();
        render(

                <TimeRangeModal
                    pStartTime={start}
                    pEndTime={end}
                    pSetTime={setTime}
                    pSetTimeRangeModal={() => undefined}
                    pSaveCallback={save}
                />
            ,
        );
        fireEvent.click(screen.getByText('Apply'));
        expect(save).toHaveBeenCalledWith(start, end);
    });

    test('preserves edited ISO milliseconds while keeping untouched start', () => {
        const start = Date.parse('2026-12-04T12:00:01.163Z');
        const end = Date.parse('2026-12-04T12:00:02.839Z');
        const editedEnd = '2026-12-04T12:00:02.456Z';
        const save = jest.fn();
        render(

                <TimeRangeModal
                    pStartTime={start}
                    pEndTime={end}
                    pSetTime={() => undefined}
                    pSetTimeRangeModal={() => undefined}
                    pSaveCallback={save}
                />
            ,
        );
        fireEvent.change(screen.getByTestId('to-input'), { target: { value: editedEnd } });
        fireEvent.click(screen.getByText('Apply'));
        expect(save).toHaveBeenCalledWith(start, Date.parse(editedEnd));
    });

    test('preserves untouched ms-suffixed board timestamps on Apply', () => {
        const save = jest.fn();
        const setTime = jest.fn();
        const start = '1789992001163ms';
        const end = '1789992001839ms';
        render(<TimeRangeModal pStartTime={start} pEndTime={end} pSetTime={setTime} pSetTimeRangeModal={jest.fn()} pSaveCallback={save} />);
        fireEvent.click(screen.getByText('Apply'));
        expect(save).toHaveBeenCalledWith(start, end);
        expect(setTime.mock.calls[0][0]({ dashboard: {} }).dashboard.timeRange).toMatchObject({ start, end });
    });
});
