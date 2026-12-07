import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { JobRecovery } from './JobRecovery';
import { recoverJob } from '@/extensions/recovery';
import type { JobRecord } from '@/extensions/jobs';

jest.mock('@/extensions/recovery', () => ({ recoverJob: jest.fn() }));
const job: JobRecord = { installName: 'field-note', jobId: 'one', generation: 'generation', owner: 'owner',
    action: 'uninstall', stage: 'running-uninstall', outcome: 'pending_verification', startedAt: '', updatedAt: '' };

afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });
test('opening a pending uninstall only displays its state', () => {
    render(<JobRecovery job={job} />);
    expect(screen.getByRole('status')).toHaveTextContent('pending_verification');
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(recoverJob).not.toHaveBeenCalled();
});
test('re-check reads the selected job; destructive recovery needs an explicit confirmation', async () => {
    jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    (recoverJob as jest.Mock).mockResolvedValue('Verified');
    const refresh = jest.fn();
    render(<JobRecovery job={job} refresh={refresh} />);
    fireEvent.click(screen.getByText('Re-check status'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('Reset job'));
    expect(recoverJob).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Complete uninstall'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect((recoverJob as jest.Mock).mock.calls).toEqual([[job, 'recheck', false], [job, 'complete-uninstall', true]]);
});

test('an unreadable journal displays its own recovery controls and diagnostic', async () => {
    const corrupt = { installName: 'legacy.demo', corrupt: true as const, reason: 'Invalid JSON', fingerprint: 'digest' };
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    render(<JobRecovery job={corrupt} />);
    expect(screen.getByRole('status')).toHaveTextContent('legacy.demo.json · Invalid JSON');
    expect(screen.queryByText('Complete uninstall')).toBeNull();
    fireEvent.click(screen.getByText('Reset job'));
    await waitFor(() => expect(recoverJob).toHaveBeenCalledWith(corrupt, 'reset', true));
});

test('a directory in the job slot displays its path and only offers inspection', () => {
    const reason = 'Expected regular job file: /work/.neo-extensions-jobs/blocked.json (directory)';
    render(<JobRecovery job={{ installName: 'blocked', corrupt: true, blocked: true, reason }} />);
    expect(screen.getByRole('status')).toHaveTextContent(reason);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Re-check status' })).toBeVisible();
});
