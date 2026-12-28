import { checkPkgHealth, shouldBlockUninstall } from '@/components/side/AppStore/pkgLifecycle/steps/pkgHealth';
import { runUninstall } from '@/components/side/AppStore/pkgLifecycle/uninstallFlow';
import { activateRelease } from '@/components/side/AppStore/pkgLifecycle/releaseFlow';
import { installDependencies } from '@/components/side/AppStore/pkgLifecycle/releaseSource';
import type { LifecycleContext, PkgManifest } from '@/components/side/AppStore/pkgLifecycle/types';
import { PROBE } from '@/components/side/AppStore/pkgLifecycle/fsProbe';
import { INSPECT_JOB, type DiscoveredJob } from './discovery';
import { CHECK_UPDATE_ASSETS, REMOVE_ASSETS, RESUME_PUBLICATION } from './assetWriter';
import { HOOK_RECEIPT } from './hookReceipt';
import { packageSession } from './packageSession';
import { ASSET_SNAPSHOT, canContinueUpdate, INSTALL_EXTENSION_STATE, jobRequest, newJobId, runOwnedJob, type JobRecord } from './jobs';
import { notifyRegistryChange } from './registryChanges';

export type RecoveryAction = 'recheck' | 'reset' | 'complete-uninstall' | 'continue-update';

export const FAILED_JOB_PREFIX = 'Job failed: ';

type UninstallOutcome = Pick<JobRecord, 'outcome' | 'reason'>;
const CONFIRMED_UNINSTALL = 'if (done.stage !== "uninstall-confirmed") throw Error("Unexpected uninstall completion");';
function uninstallMessage(final: UninstallOutcome, onRemoved?: () => void): string {
    // Even a failed uninstall hook can be followed by verified removal of all files.
    onRemoved?.();
    if (final.outcome === 'failed') throw Error(final.reason || 'Uninstall failed.');
    return 'Uninstall completed.';
}

export async function recoverJob(record: DiscoveredJob, action: RecoveryAction, confirmed = false, onRemoved?: () => void): Promise<string> {
    const session = record.session ?? packageSession();
    if ('corrupt' in record) {
        if (action === 'complete-uninstall' || action === 'continue-update') throw Error('Unknown job action.');
        if (action === 'reset' && !confirmed) throw Error('Confirm that the previous executor has stopped.');
        const temporaryId = { installName: record.installName, jobId: newJobId(), generation: newJobId(), owner: newJobId(), session };
        const result = await jobRequest<string>(temporaryId, 'inspect-corrupt', INSPECT_JOB + `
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
        if (action === 'reset') notifyRegistryChange('reset');
        return result;
    }
    const id = { ...record, session };
    if (action === 'recheck') {
        const result = await jobRequest<string | Pick<JobRecord, 'stage' | 'outcome' | 'reason'>>(id, 'recheck', PROBE + RESUME_PUBLICATION + ASSET_SNAPSHOT + HOOK_RECEIPT + `
            if (job.action === "uninstall" && ["assets-removed", "uninstall-confirmed"].includes(job.stage)) return completeJob(job);
            const paths = (job.action === "uninstall" ? [registry, destination, assetDir, hubInstallPath(installName)] : [registry, destination, assetDir]).map(probe);
            if (job.action === "uninstall" && job.removalPlan === "ordinary" && ["running-uninstall", "completed-uninstall"].includes(job.stage)) {
                const receipt = uninstallReceipt(job);
                if (receipt.dirAbsent && Number.isInteger(receipt.exitCode) && !statPath(registry) && !statPath(hubInstallPath(installName))) {
                    job.hookExitCode = receipt.exitCode;
                    job.stage = "package-removed"; saveJob(job);
                }
            }
            const hook = stagedHook(job);
            let exitCode = null;
            if (job.stage === "registry-committed" || job.stage === "publishing") {
                resumePublication();
                return completeJob(job);
            }
            if (["install", "update"].includes(job.action) && ["pending-asset-cleanup", "registration-removed"].includes(job.stage)) {
                ${CHECK_UPDATE_ASSETS}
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
            if (pendingMergedUpdate(job) || (job.outcome !== "succeeded" && job.outcome !== "failed"))
                return "Pending verification: " + job.stage + " (" + paths.map(p => p.status).join(", ") + ")";
            if (job.action === "uninstall") {
                return "Uninstall needs manual completion: " + job.stage;
            }
            return completeJob(job, hook, exitCode);
        `, {}, { completed: 'return done;', inspectPending: PROBE + `
            const paths = (job.action === "uninstall" ? [registry, destination, assetDir, hubInstallPath(installName)] : [registry, destination, assetDir]).map(probe);
            return "Pending verification: " + job.stage + " (" + paths.map(p => p.status).join(", ") + ")";
        `, observe: `
            if (job.stage !== "uninstall-confirmed" || !["succeeded", "failed"].includes(job.outcome)) return "Pending verification: " + job.stage;
            return removalResult(job);
        ` });
        if (typeof result === 'string') return result;
        if (result.stage === 'uninstall-confirmed') onRemoved?.();
        if (result.stage === 'published') notifyRegistryChange('publish', record.installName);
        if (result.stage === 'assets-removed' || result.stage === 'uninstall-confirmed') notifyRegistryChange('delete', record.installName);
        return result.outcome === 'succeeded' ? 'Job completed.' : FAILED_JOB_PREFIX + (result.reason || result.stage);
    }
    if (!confirmed) throw Error('Confirm that the previous executor and child processes have stopped.');
    const nextOwner = newJobId();
    if (action === 'reset') {
        await jobRequest(id, 'reset', HOOK_RECEIPT + `
            ensureHubCommit(job);
            function interruptedInstall() {
                if (!["install", "update"].includes(job.action)) return null;
                // Older ZIP jobs used a source-specific field.
                const copied = job.stage === "merging" && (job.copiedReleaseVersion || job.copiedArchiveVersion);
                if (!copied && stagedHook(job) !== "install") return null;
                let exit;
                try { exit = hookReceipt("install", job.hookOwner || owner); } catch { return null; }
                if (exit !== null) {
                    retireInstallRetry(job, exit);
                    return null;
                }
                // A reset is still possible if the package was moved or replaced.
                try {
                    if (statPath(registry)) return null;
                    // Older install hooks may have no package name. Preserve that
                    // distinction so removing a name cannot authorize a retry.
                    const unnamed = !copied && fileJson(destination + "/package.json").name === undefined;
                    const version = regularInstallVersion(unnamed ? undefined : installName);
                    const expected = copied || job.installVersion;
                    if (!version || (expected !== undefined && expected !== version)) return null;
                    return { installName, version, jobId, generation, unnamed };
                } catch { return null; }
            }
            const retry = interruptedInstall();
            if (retry) {
                retryRecord(installName); // Never overwrite an unrelated file.
                atomicWrite(retryPath(installName), jobDir + "/.retry.tmp", JSON.stringify(retry));
            }
            transferOwner(job, String($.params.nextOwner));
            clearJob(true);
        `, { nextOwner }, { completed: 'return;' });
        // Publication or removal may have succeeded without its response reaching the initiating tab.
        if (record.action !== 'start' && record.action !== 'stop') notifyRegistryChange('reset');
        return 'Job cleared. Package files and registration have been preserved.';
    }
    if (action === 'continue-update') {
        if (!canContinueUpdate(record)) throw Error('Expected a copied update.');
        const resumed = await jobRequest<{
            job: JobRecord;
            previous: { hadStop: boolean; extension: boolean };
            manifest: PkgManifest;
            repo: string;
            targets: string[];
        }>(id, 'continue-update', INSTALL_EXTENSION_STATE + HOOK_RECEIPT + `
            if (!pendingMergedUpdate(job)) throw Error("Update has moved on.");
            checkedExtensionState(job);
            ensureHubCommit(job, true);
            const manifest = fileJson(destination + "/package.json");
            transferOwner(job, String($.params.nextOwner));
            return { job, previous: job.merge.previous, manifest, repo: job.merge.expectedHub.repo, targets: job.dependencyTargets };
        `, { nextOwner });
        const ctx: LifecycleContext = { appName: record.installName, fullName: resumed.repo, source: 'hub', releaseManifest: resumed.manifest,
            job: { ...resumed.job, session }, session, logs: [] };
        const result = await runOwnedJob(ctx, async owned => {
            const dependencies = await installDependencies(owned, resumed.targets, resumed.job.completedDependencyTargets);
            return dependencies.ok ? activateRelease(owned, resumed.previous) : dependencies;
        });
        if (!result.ok) throw Error(result.reason);
        return 'Update completed.';
    }
    if (record.action !== 'uninstall') throw new Error('Expected an uninstall job.');
    const running = shouldBlockUninstall(await checkPkgHealth(record.installName));
    const claimed = await jobRequest<JobRecord | { completed: UninstallOutcome }>(id, 'claim-recovery', HOOK_RECEIPT + `
        if (job.action !== "uninstall") throw Error("Expected uninstall job");
        if (String($.params.running) === "1") throw Error("Stop running services first.");
        ensureHubCommit(job);
        // Legacy receipts are checked against their original owner before a
        // transfer. Never fill in, normalize or erase the journal's exit.
        if (!job.removalPlan || job.removalPlan === "ordinary") uninstallReceipt(job);
        if (job.stage === "uninstall-confirmed" || job.stage === "assets-removed") {
            return { completed: completeJob(job) };
        }
        transferOwner(job, String($.params.nextOwner));
        return job;
    `, { nextOwner, running: running ? '1' : '' }, { completed: CONFIRMED_UNINSTALL + 'return { completed: done };' });
    if ('completed' in claimed) {
        notifyRegistryChange('delete', record.installName);
        return uninstallMessage(claimed.completed, onRemoved);
    }
    claimed.session = session;
    const ctx: LifecycleContext = { appName: claimed.installName, fullName: '', job: claimed, logs: [] };
    const result = await runUninstall(ctx, claimed.stage);
    if (!result.ok && result.reason === 'services_running') throw new Error('Stop running services first.');
    const final = await jobRequest<UninstallOutcome>(claimed, 'finish-uninstall', `
        if (job.stage !== "uninstall-confirmed") throw Error("Uninstall needs verification");
        return completeJob(job);
    `, {}, { completed: CONFIRMED_UNINSTALL + 'return done;' });
    // Starting at admission already notifies through deleteRegistration. On resume,
    // the original response may have been lost after the registry file was removed.
    if (claimed.stage !== 'admitted') notifyRegistryChange('delete', record.installName);
    return uninstallMessage(final, onRemoved);
}
