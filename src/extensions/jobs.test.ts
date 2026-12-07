import { publishAssets } from './assetWriter';
import { packageSession } from './packageSession';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { listenForRegistryChanges } from './registryChanges';
import { jobRequest, UnverifiedJob } from './jobs';
import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';

jest.mock('@/components/side/AppStore/pkgLifecycle/script', () => ({ runScript: jest.fn() }));
const id = { installName: 'constructor', jobId: '01234567-89ab-4cde-8012-345678901234', generation: '01234567-89ab-4cde-8012-345678901235', owner: '01234567-89ab-4cde-8012-345678901236' };
const marker = { marker: 'neo.job.v1', jobId: id.jobId, generation: id.generation, operation: 'publish', result: { ok: true, value: 5 } };
test.each(['', 'partial log', ...[{ jobId: 'stale' }, { generation: 'stale' }, { operation: 'delete' }, { marker: '' }].map(change => JSON.stringify({ ...marker, ...change }))])(
    'partial and stale responses leave completion unverified %#', async log => {
        (runScript as jest.Mock).mockResolvedValue({ ok: true, log });
        await expect(jobRequest(id, 'publish', '')).rejects.toThrow(UnverifiedJob);
    },
);
test('owns the job and accepts the terminal matching record', async () => {
    (runScript as jest.Mock).mockResolvedValue({ ok: true, log: 'trace\n' + JSON.stringify(marker) });
    await expect(jobRequest(id, 'publish', '')).resolves.toBe(5);
});

test('a login change between the final job response and publication cannot notify the next account', async () => {
    const listener = jest.fn();
    const remove = listenForRegistryChanges(listener);
    try {
        (runScript as jest.Mock).mockResolvedValueOnce({ ok: true, log: JSON.stringify({ ...marker, result: { ok: true } }) });
        const pending = publishAssets({ appName: id.installName, fullName: '', logs: [], job: { ...id, session: packageSession() } }, []);
        // The response passed jobRequest's session check. Its caller resumes in the next microtask.
        await Promise.resolve();
        invalidateRequestSession();
        await expect(pending).rejects.toThrow(/session changed/i);
        expect(listener).not.toHaveBeenCalled();
    } finally { remove(); }
});
