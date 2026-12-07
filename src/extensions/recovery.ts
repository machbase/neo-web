import { checkPkgHealth, shouldBlockUninstall } from '@/components/side/AppStore/pkgLifecycle/steps/pkgHealth';
import { CHECK_REMOVED, runUninstall } from '@/components/side/AppStore/pkgLifecycle/uninstallFlow';
import type { LifecycleContext } from '@/components/side/AppStore/pkgLifecycle/types';
import { PROBE } from '@/components/side/AppStore/pkgLifecycle/fsProbe';
import { INSPECT_JOB, type DiscoveredJob } from './discovery';
import { REMOVE_ASSETS, RESUME_PUBLICATION } from './assetWriter';
import { HOOK_RECEIPT } from './hookReceipt';
import { packageSession } from './packageSession';
import { jobRequest, newJobId, type JobRecord } from './jobs';
import { notifyRegistryChange } from './registryChanges';

export type RecoveryAction = 'recheck' | 'reset' | 'complete-uninstall';

type UninstallOutcome = Pick<JobRecord, 'outcome' | 'reason'>;
const CONFIRMED_UNINSTALL = 'if (done.stage !== "uninstall-confirmed") throw Error("Unexpected uninstall completion");';
function uninstallMessage(final: UninstallOutcome): string {
    if (final.outcome === 'failed') throw Error(final.reason || 'Uninstall failed.');
    return 'Uninstall completed.';
}

export async function recoverJob(record: DiscoveredJob, action: RecoveryAction, confirmed = false): Promise<string> {
    const session = record.session ?? packageSession();
    if ('corrupt' in record) {
        if (action === 'complete-uninstall') throw Error('Unknown job action.');
        if (action === 'reset' && !confirmed) throw Error('Confirm that the previous executor has stopped.');
        const temporaryId = { installName: record.installName, jobId: newJobId(), generation: newJobId(), owner: newJobId(), session };
        return jobRequest<string>(temporaryId, 'inspect-corrupt', INSPECT_JOB + `
            if (!statPath(jobPath, true)) return "Job has already been cleared.";
            const current = inspectJob(installName, jobPath);
            if (current.blocked) {
                if (String($.params.action) === "reset") throw Error(current.reason);
                return current.reason;
            }
            if (!current.corrupt || current.fingerprint !== String($.params.fingerprint)) throw Error("Job changed. Refresh and inspect it again.");
            if (String($.params.action) === "reset") {
                removePath(jobPath, false);
                return "Corrupt job cleared. Package files and registration have been preserved.";
            }
            return "Corrupt job at " + jobPath + ": " + current.reason;
        `, { action, fingerprint: record.fingerprint ?? '' }, 'admit');
    }
    const id = { ...record, session };
    if (action === 'recheck') {
        const result = await jobRequest<string | Pick<JobRecord, 'stage' | 'outcome' | 'reason'>>(id, 'recheck', PROBE + RESUME_PUBLICATION + HOOK_RECEIPT + `
            const paths = [registry, destination, assetDir].map(probe);
            const hook = stagedHook(job);
            let exitCode = null;
            if (job.stage === "registry-committed" || job.stage === "publishing") {
                resumePublication();
                return completeJob(job);
            }
            if (job.action === "update" && ["pending-asset-cleanup", "registration-removed"].includes(job.stage)) {
                const registration = statPath(registry);
                if (registration) {
                    if (!registration.isFile() || !job.withdrawnHash ||
                        sha256(new Uint8Array(fs.readFileSync(registry, "buffer"))) !== job.withdrawnHash) throw Error("Registration changed");
                    removePath(registry, false);
                }
                ${REMOVE_ASSETS}
                return completeJob(job);
            }
            if (hook) {
                exitCode = verifiedHookExit(job, hook);
                if (exitCode !== null && exitCode !== 0) {
                    job.outcome = "failed"; job.reason = hook + " exited with " + exitCode;
                } else if (exitCode === 0 && (hook === "start" || hook === "stop") && job.action === hook) job.outcome = "succeeded";
            }
            if (job.outcome !== "succeeded" && job.outcome !== "failed") return "Pending verification: " + job.stage + " (" + paths.map(p => p.status).join(", ") + ")";
            if (job.action === "uninstall" && (job.stage !== "uninstall-confirmed" || !paths.every(p => p.status === "missing"))) {
                return "Uninstall needs manual completion: " + job.stage;
            }
            return completeJob(job, hook, exitCode);
        `, {}, { completed: 'return done;', observe: `
            if (job.stage !== "uninstall-confirmed" || !["succeeded", "failed"].includes(job.outcome)) return "Pending verification: " + job.stage;
            ${CHECK_REMOVED}
            checkHookResult(job.outcome, job.hookExitCode);
            return job;
        ` });
        if (typeof result === 'string') return result;
        if (result.stage === 'published') notifyRegistryChange('publish');
        if (result.stage === 'assets-removed' || result.stage === 'uninstall-confirmed') notifyRegistryChange('delete');
        return result.outcome === 'succeeded' ? 'Job completed.' : 'Job failed: ' + (result.reason || result.stage);
    }
    if (!confirmed) throw Error('Confirm that the previous executor and child processes have stopped.');
    const nextOwner = newJobId();
    if (action === 'reset') {
        await jobRequest(id, 'reset', 'transferOwner(job, String($.params.nextOwner)); clearJob(true);', { nextOwner }, { completed: 'return;' });
        return 'Job cleared. Package files and registration have been preserved.';
    }
    if (record.action !== 'uninstall') throw new Error('Expected an uninstall job.');
    const running = shouldBlockUninstall(await checkPkgHealth(record.installName));
    const claimed = await jobRequest<JobRecord | { completed: UninstallOutcome }>(id, 'claim-recovery', HOOK_RECEIPT + `
        if (job.action !== "uninstall") throw Error("Expected uninstall job");
        if (String($.params.running) === "1") throw Error("Stop running services first.");
        const exit = uninstallExit(job);
        if (exit !== null) job.hookExitCode = exit;
        transferOwner(job, String($.params.nextOwner));
        return job;
    `, { nextOwner, running: running ? '1' : '' }, { completed: CONFIRMED_UNINSTALL + 'return { completed: done };' });
    if ('completed' in claimed) return uninstallMessage(claimed.completed);
    claimed.session = session;
    const ctx: LifecycleContext = { appName: claimed.installName, fullName: '', job: claimed, logs: [] };
    const result = await runUninstall(ctx, claimed.stage);
    if (!result.ok && result.reason === 'services_running') throw new Error('Stop running services first.');
    const final = await jobRequest<UninstallOutcome>(claimed, 'finish-uninstall', CHECK_REMOVED + `
        if (job.stage !== "uninstall-confirmed") throw Error("Uninstall needs verification");
        return completeJob(job);
    `, {}, { completed: CONFIRMED_UNINSTALL + 'return done;' });
    return uninstallMessage(final);
}
