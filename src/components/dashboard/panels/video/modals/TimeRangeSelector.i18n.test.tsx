import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { getCameraDataGaps, getTimeRange } from '../utils/api';
import { TimeRangeSelector } from './TimeRangeSelector';

jest.mock('../utils/api', () => ({ getTimeRange: jest.fn(), getCameraDataGaps: jest.fn() }));

it('translates range controls without changing the selected dates', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const start = new Date('2025-01-01T00:00:00Z');
        const end = new Date('2025-01-01T01:00:00Z');
        const apply = jest.fn();
        render(<TimeRangeSelector isOpen onClose={jest.fn()} onApply={apply} cameraId={null} initialStartTime={start} initialEndTime={end} minTime={start} maxTime={end} />);
        expect(screen.getByText('시간 범위 선택')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '범위 적용' }));
        expect(apply).toHaveBeenCalledWith(start, end);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('changes just the outer date ticks without loading the camera again', async () => {
    const start = new Date(2025, 0, 1, 22);
    const end = new Date(2025, 0, 2, 2);
    jest.mocked(getTimeRange).mockResolvedValue({ start: start.toISOString(), end: end.toISOString() });
    jest.mocked(getCameraDataGaps).mockImplementation(async (camera_id, start_time, end_time, interval) => ({
        camera_id, start_time, end_time, interval, total_gaps: 0, missing_times: [],
    }));
    const ticks = () => Array.from(document.querySelectorAll('.timeline-ticks span'), (node) => node.textContent);
    try {
        render(<TimeRangeSelector isOpen onClose={jest.fn()} onApply={jest.fn()} cameraId="cam" baseUrl="/camera" initialStartTime={start} initialEndTime={end} minTime={start} maxTime={end} />);
        await screen.findByText('Jan 1');
        expect(ticks()).toEqual(['Jan 1', '23:00', '00:00', '01:00', 'Jan 2']);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(ticks()).toEqual(['1월 1일', '23:00', '00:00', '01:00', '1월 2일']);
        expect(getTimeRange).toHaveBeenCalledTimes(1);
        expect(getCameraDataGaps).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([false, true])('limits unknown recordings to one day until the camera answers (recovers: %s)', async (recovers) => {
    const end = new Date('2026-12-22T03:00:00Z');
    const start = new Date('2025-12-22T03:00:00Z');
    const yesterday = new Date('2026-12-21T03:00:00Z');
    const recordingStart = new Date('2026-12-19T03:00:00Z');
    const apply = jest.fn();
    jest.useFakeTimers();
    jest.setSystemTime(end);
    jest.mocked(getTimeRange).mockReset().mockResolvedValue(recovers ? { start: recordingStart.toISOString(), end: end.toISOString() } : null);
    jest.mocked(getCameraDataGaps).mockReset().mockImplementation(async (camera_id, start_time, end_time, interval) => ({
        camera_id, start_time, end_time, interval, total_gaps: 0, missing_times: [],
    }));
    try {
        render(<TimeRangeSelector isOpen onClose={jest.fn()} onApply={apply} cameraId="cam" baseUrl="/camera" initialStartTime={start} initialEndTime={end} minTime={null} maxTime={null} />);
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByRole('button', { name: '범위 적용' }));
        expect(getTimeRange).toHaveBeenCalledTimes(1);
        expect(getCameraDataGaps).toHaveBeenCalledTimes(recovers ? 2 : 1);
        expect(getCameraDataGaps).toHaveBeenNthCalledWith(1, 'cam', yesterday.toISOString(), end.toISOString(), 120, '/camera');
        if (recovers) expect(getCameraDataGaps).toHaveBeenLastCalledWith('cam', recordingStart.toISOString(), end.toISOString(), 300, '/camera');
        expect(apply).toHaveBeenCalledWith(recovers ? recordingStart : yesterday, end);
    } finally {
        jest.useRealTimers();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('recovers from an invalid initial minTime without throwing and reloads the valid range', async () => {
    const start = new Date(2025, 0, 1, 22);
    const end = new Date(2025, 0, 2, 2);
    jest.mocked(getTimeRange).mockReset().mockResolvedValue({ start: start.toISOString(), end: end.toISOString() });
    jest.mocked(getCameraDataGaps).mockReset().mockResolvedValue({ camera_id: 'cam', start_time: '', end_time: '', interval: 60, total_gaps: 0, missing_times: [] });
    const ticks = () => Array.from(document.querySelectorAll('.timeline-ticks span'), (node) => node.textContent);
    render(<TimeRangeSelector isOpen onClose={jest.fn()} onApply={jest.fn()} cameraId="cam" baseUrl="/camera" initialStartTime={start} initialEndTime={end} minTime={new Date('')} maxTime={end} />);
    await screen.findByText('Jan 1');
    expect(ticks()).toEqual(['Jan 1', '23:00', '00:00', '01:00', 'Jan 2']);
    expect(getTimeRange).toHaveBeenCalledTimes(1);
});

it('keeps historical ranges ordered when minTime is Invalid Date instead of anchoring to Date.now()', () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-12-20T00:00:00Z').getTime());
    try {
        const start = new Date('2025-01-01T11:00:00Z');
        const end = new Date('2025-01-01T12:00:00Z');
        const apply = jest.fn();
        render(
            <TimeRangeSelector
                isOpen
                onClose={jest.fn()}
                onApply={apply}
                cameraId={null}
                initialStartTime={start}
                initialEndTime={end}
                minTime={new Date('')}
                maxTime={end}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Apply Range' }));
        expect(apply).toHaveBeenCalledTimes(1);
        const [appliedStart, appliedEnd] = apply.mock.calls[0] as [Date, Date];
        expect(appliedStart.getTime()).toBeLessThanOrEqual(appliedEnd.getTime());
        expect(appliedStart.toISOString()).toBe(start.toISOString());
        expect(appliedEnd.toISOString()).toBe(end.toISOString());
    } finally {
        nowSpy.mockRestore();
    }
});

it('allows extending the end time up to now when getTimeRange returns null and maxTime is omitted', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2025, 0, 1, 12, 0, 0));
    jest.mocked(getTimeRange).mockReset().mockResolvedValue(null);
    jest.mocked(getCameraDataGaps).mockReset().mockResolvedValue({ camera_id: 'cam', start_time: '', end_time: '', interval: 60, total_gaps: 0, missing_times: [] });
    try {
        const start = new Date(2025, 0, 1, 8, 0, 0);
        const end = new Date(2025, 0, 1, 9, 0, 0);
        const apply = jest.fn();
        render(
            <TimeRangeSelector
                isOpen
                onClose={jest.fn()}
                onApply={apply}
                cameraId="cam"
                baseUrl="/camera"
                initialStartTime={start}
                initialEndTime={end}
                minTime={null}
                maxTime={null}
            />
        );
        await act(async () => { await Promise.resolve(); });
        const endHandle = document.querySelector('.handle.right') as HTMLElement;
        expect(endHandle).toBeTruthy();
        fireEvent.mouseDown(endHandle, { clientX: 100 });
        fireEvent.mouseUp(window);
        const hourInputs = Array.from(document.querySelectorAll('input')) as HTMLInputElement[];
        const hourInput = hourInputs.find((el) => el.value === '09' || el.value === '9');
        expect(hourInput).toBeTruthy();
        fireEvent.change(hourInput!, { target: { value: '11' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply Range' }));
        expect(apply).toHaveBeenCalledTimes(1);
        const [appliedStart, appliedEnd] = apply.mock.calls[0] as [Date, Date];
        expect(appliedStart.getHours()).toBe(8);
        expect(appliedEnd.getHours()).toBe(11);
    } finally {
        jest.useRealTimers();
    }
});

it('clamps both endpoints when the initial dashboard range precedes the recording start so Apply works immediately', async () => {
    const recStart = new Date('2026-06-03T10:00:00Z');
    const recEnd = new Date('2026-06-03T14:00:00Z');
    const dashStart = new Date('2026-06-02T11:00:00Z');
    const dashEnd = new Date('2026-06-02T12:00:00Z');
    jest.mocked(getTimeRange).mockReset().mockResolvedValue({ start: recStart.toISOString(), end: recEnd.toISOString() });
    jest.mocked(getCameraDataGaps).mockReset().mockResolvedValue({ camera_id: 'cam', start_time: '', end_time: '', interval: 60, total_gaps: 0, missing_times: [] });
    const apply = jest.fn();
    const close = jest.fn();
    render(
        <TimeRangeSelector
            isOpen
            onClose={close}
            onApply={apply}
            cameraId="cam"
            baseUrl="/camera"
            initialStartTime={dashStart}
            initialEndTime={dashEnd}
            minTime={recStart}
            maxTime={recEnd}
        />,
    );
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Range' }));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    const [appliedStart, appliedEnd] = apply.mock.calls[0] as [Date, Date];
    expect(appliedStart.getTime()).toBeGreaterThanOrEqual(recStart.getTime());
    expect(appliedEnd.getTime()).toBeLessThanOrEqual(recEnd.getTime());
    expect(appliedStart.getTime()).toBeLessThanOrEqual(appliedEnd.getTime());
});
