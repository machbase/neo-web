import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gServerVersion } from '@/recoil/appStore';
import { AppStoreSide } from './index';
import { buildCatalog } from './catalog';
import { checkPkgHealth } from './pkgLifecycle';
import { Toast } from '@/design-system/components';
import { JobRecovery } from './JobRecovery';
import { recoverJob } from '@/extensions/recovery';
import { invalidateRequestSession } from '@/api/core/requestSession';
import type { JobRecord } from '@/extensions/jobs';

const mockCommand = jest.fn();
jest.mock('@/api/repository/fileTree', () => ({ ...jest.requireActual('@/api/repository/fileTree'), getFiles: jest.fn(async () => ({ data: { isDir: true, children: [] } })) }));
jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgCommand: () => mockCommand, useRecoveredUninstall: jest.requireActual('./pkgLifecycle/usePkgCommand').useRecoveredUninstall, usePkgPlanRunner: () => jest.fn() }));
jest.mock('./pkgLifecycle', () => ({ ...jest.requireActual('./pkgLifecycle'), checkPkgHealth: jest.fn() }));
jest.mock('./catalog', () => ({ ...jest.requireActual('./catalog'), buildCatalog: jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: () => true }));
jest.mock('@/extensions/recovery', () => ({ ...jest.requireActual('@/extensions/recovery'), recoverJob: jest.fn() }));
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
    expect((recoverJob as jest.Mock).mock.calls).toEqual([[job, 'recheck', false, expect.any(Function)], [job, 'complete-uninstall', true, expect.any(Function)]]);
});

test('an unreadable journal displays its own recovery controls and diagnostic', async () => {
    const corrupt = { installName: 'legacy.demo', corrupt: true as const, reason: 'Invalid JSON', fingerprint: 'digest' };
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    render(<JobRecovery job={corrupt} />);
    expect(screen.getByRole('status')).toHaveTextContent('legacy.demo.json · Invalid JSON');
    expect(screen.queryByText('Complete uninstall')).toBeNull();
    fireEvent.click(screen.getByText('Reset job'));
    await waitFor(() => expect(recoverJob).toHaveBeenCalledWith(corrupt, 'reset', true, expect.any(Function)));
});

test('a directory in the job slot displays its path and only offers inspection', () => {
    const reason = 'Expected regular job file: /work/.neo-extensions-jobs/blocked.json (directory)';
    render(<JobRecovery job={{ installName: 'blocked', corrupt: true, blocked: true, reason }} />);
    expect(screen.getByRole('status')).toHaveTextContent(reason);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Re-check status' })).toBeVisible();
});

test.each(['Re-check status', 'Complete uninstall'])('%s requests removal cleanup only after the server confirms it', async label => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const refresh = jest.fn();
    jest.mocked(recoverJob).mockResolvedValueOnce('Pending verification').mockImplementationOnce(async (_, _action, _confirmed, removed) => {
        removed?.();
        return 'Done';
    });
    render(<JobRecovery job={job} refresh={refresh} />);
    fireEvent.click(screen.getByText(label));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith(undefined));
    fireEvent.click(screen.getByText(label));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith(job.installName));
});

test.each(['start', 'stop'] as const)('after rechecking %s the switch uses the completed service state', async action => {
    const name = 'neo-pkg-test';
    const app = {
        name, github: { organization: 'machbase', description: 'Test' }, latest_version: '1.0.0',
        versions: [{ version: '1.0.0', minServer: '', origin: { from: 'hub', ref: '1.0.0' } }], installed_frontend: true, installed_version: '1.0.0',
    };
    const pendingJob = { ...job, installName: name, action, stage: 'running-' + action };
    let running = action === 'stop';
    const catalog = (pending: boolean) => {
        const cards = [pending ? { ...app, pendingJob } : app];
        return { all: cards, pkgs: cards, mode: 'online', scanWarnings: [] };
    };
    (buildCatalog as jest.Mock).mockResolvedValueOnce(catalog(true)).mockResolvedValue(catalog(false));
    jest.mocked(checkPkgHealth).mockImplementation(async () => ({ reachable: true, running }));
    jest.mocked(recoverJob).mockResolvedValue('Job completed.');
    render(<TabsTestRoot initializeState={({ set }) => set(gServerVersion, '8.9.0')}><AppStoreSide /></TabsTestRoot>);
    const check = await screen.findByText('Re-check status', {}, { timeout: 3000 });
    running = !running;
    await act(async () => { fireEvent.click(check); });
    const control = await screen.findByTitle(running ? 'Stop' : 'Start');
    expect(control).toHaveAttribute('aria-pressed', String(running));
    fireEvent.click(control);
    expect(mockCommand.mock.calls[0][1]).toBe(running ? 'stop' : 'start');
});

test('a rechecked failure survives the card refresh', async () => {
    const report = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    const message = 'Job failed: start exited with 7';
    jest.mocked(recoverJob).mockResolvedValueOnce(message);
    const pendingJob = { ...job, action: 'start', stage: 'running-start' };
    const card = { name: job.installName, github: { organization: 'machbase', description: 'Test' }, pendingJob };
    const fresh = { all: [], pkgs: [], mode: 'online', scanWarnings: [] };
    (buildCatalog as jest.Mock).mockResolvedValueOnce({ ...fresh, pkgs: [card], all: [card] }).mockResolvedValue(fresh);
    render(<TabsTestRoot initializeState={({ set }) => set(gServerVersion, '8.9.0')}><AppStoreSide /></TabsTestRoot>);
    const check = await screen.findByText('Re-check status', {}, { timeout: 3000 });
    await act(async () => { fireEvent.click(check); });
    expect(screen.queryByText('Re-check status')).toBeNull();
    expect(report).toHaveBeenCalledWith(expect.stringContaining('start exited with 7'));
});

test('slow Hub after a recovered uninstall cannot restore the cleared job', async () => {
    const card = { name: job.installName, github: { organization: 'machbase', description: 'Test' }, pendingJob: job };
    const pending = { all: [card], pkgs: [card], mode: 'online', scanWarnings: [] };
    let finish!: () => void;
    (buildCatalog as jest.Mock).mockImplementationOnce(({ onLocal }) => {
        onLocal(pending);
        return new Promise(resolve => { finish = () => resolve(pending); });
    }).mockResolvedValue({ ...pending, all: [], pkgs: [] });
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    jest.mocked(recoverJob).mockImplementationOnce(async (_, _action, _confirmed, removed) => {
        removed?.();
        return 'Uninstall completed.';
    });
    render(<TabsTestRoot initializeState={({ set }) => set(gServerVersion, '8.9.0')}><AppStoreSide /></TabsTestRoot>);
    const remove = await screen.findByText('Complete uninstall', {}, { timeout: 3000 });
    await act(async () => { fireEvent.click(remove); });
    await waitFor(() => expect(screen.queryByText('Complete uninstall')).toBeNull());
    expect(buildCatalog).toHaveBeenCalledTimes(2);
    await act(async () => { finish(); });
    expect(screen.queryByText('Complete uninstall')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
});

test('Continue Update is an explicit confirmed action on a copied alias', async () => {
    jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    jest.mocked(recoverJob).mockResolvedValue('Update completed.');
    const copy = { ...job, action: 'update' as const, stage: 'merge-copied' };
    render(<JobRecovery job={copy} />);
    const action = screen.getByRole('button', { name: 'Continue Update' });
    fireEvent.click(action);
    expect(recoverJob).not.toHaveBeenCalled();
    fireEvent.click(action);
    await waitFor(() => expect(recoverJob).toHaveBeenCalledWith(copy, 'continue-update', true, expect.any(Function)));
    expect(await screen.findByText('Update completed.')).toBeVisible();
});

test.each(['completed-dependencies', 'completed-cgi-dependencies'])('Continue Update after %s requires a merged update awaiting activation', stage => {
    const pending = { ...job, action: 'update' as const, outcome: 'active' as const, stage, hookExitCode: 0 };
    const merged = { ...pending, merge: { previous: { hadStop: true, extension: true } } };
    const { rerender } = render(<JobRecovery job={pending} />);
    expect(screen.queryByText('Continue Update')).toBeNull();
    rerender(<JobRecovery job={merged} />);
    expect(screen.getByRole('button', { name: 'Continue Update' })).toBeVisible();
    rerender(<JobRecovery job={{ ...merged, outcome: 'succeeded' }} />);
    expect(screen.queryByText('Continue Update')).toBeNull();
});

test.each([false, true])('Continue Update failure survives a card refresh only in the same session (changed %s)', async changed => {
    const report = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    jest.mocked(recoverJob).mockImplementationOnce(async () => {
        if (changed) invalidateRequestSession();
        throw Error('start exited with 7');
    });
    const copy = { ...job, action: 'update' as const, stage: 'merge-copied' };
    const refresh = jest.fn(() => view.unmount());
    const view = render(<JobRecovery job={copy} refresh={refresh} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue Update' })); });
    expect(refresh).toHaveBeenCalledTimes(changed ? 0 : 1);
    expect(report).toHaveBeenCalledTimes(changed ? 0 : 1);
    if (!changed) {
        expect(screen.queryByRole('status')).toBeNull();
        expect(report).toHaveBeenCalledWith('start exited with 7');
    }
});

test.each(['dependencies', 'cgi-dependencies'])('a running %s needs a recheck and refresh before Continue Update', async hook => {
    const pending = { ...job, action: 'update' as const, stage: 'running-' + hook, merge: { previous: { hadStop: true, extension: true } } };
    jest.mocked(recoverJob).mockResolvedValue('Pending verification');
    const refresh = jest.fn();
    const { rerender } = render(<JobRecovery job={pending} refresh={refresh} />);
    expect(screen.queryByText('Continue Update')).toBeNull();
    fireEvent.click(screen.getByText('Re-check status'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(recoverJob).toHaveBeenCalledWith(pending, 'recheck', false, expect.any(Function));
    expect(screen.queryByText('Continue Update')).toBeNull();
    rerender(<JobRecovery job={{ ...pending, stage: 'completed-' + hook }} />);
    expect(screen.queryByText('Continue Update')).toBeNull();
    rerender(<JobRecovery job={{ ...pending, stage: 'completed-' + hook, hookExitCode: 0 }} />);
    expect(screen.getByText('Continue Update')).toBeVisible();
});
