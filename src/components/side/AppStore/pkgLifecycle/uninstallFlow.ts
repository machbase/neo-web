import { notifyExternalFolderChange } from '@/api/repository/fileWriteQueue';
import { stepReadManifest } from './steps/readManifest';
import { stepRmPkg } from './steps/rmPkg';
import { currentJob, jobRequest, REMOVE_UNINSTALL_DIRECTORY } from '@/extensions/jobs';
import { PACKAGE_IDENTITY } from '@/extensions/packageIdentity';
import { deleteAssets, deleteRegistration } from '@/extensions/assetWriter';
import { checkPkgHealth, shouldBlockUninstall } from './steps/pkgHealth';
import { HOOK_RECEIPT } from '@/extensions/pkgHook';
import { hasScript } from './manifest';
import { readPackageTarget } from './legacyHub';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, StepResult } from './types';

// Decide inside the same guard that performs the deletion. A hook that
// removed its whole directory leaves no target for a second recursive rm.
const DELETE_PACKAGE = PACKAGE_IDENTITY + HOOK_RECEIPT + REMOVE_UNINSTALL_DIRECTORY + `
function removalDecision(job, code, dirAbsent) {
    const record = removalHub(job);
    if (job.removalPlan === "hook") {
        const running = job.stage === "running-uninstall";
        if ((!running && job.stage !== "completed-uninstall") || job.markerConfirmed !== true || !record ||
            !Number.isInteger(code) || (job.hookExitCode !== code && !(running && !Object.prototype.hasOwnProperty.call(job, "hookExitCode"))))
            throw Error("Unverified uninstall completion");
        const dir = statPath(destination);
        if (!dir) return "recordAbsent";
        if (!dir.isDirectory() || !ownsRemovalMarker(job)) throw Error("Package directory changed during uninstall.");
        if (statPath(destination + "/package.json")) removalTarget(job);
        else if (code !== 0) throw Error("Missing Hub installation manifest.");
        return "deleteOwned";
    }
    if (job.removalPlan === "no-hook") {
        if (!record || job.hookExitCode !== undefined || !removalTarget(job)) throw Error("Unverified Hub removal.");
        return "deleteOwned";
    }
    if (record || job.removalNonce !== undefined) throw Error("Unverified Hub removal.");
    if (dirAbsent) return "recordAbsent";
    removalTarget(job);
    return "deleteOwned";
}
if (statPath(registry)) throw Error("Package is still registered");
if (!["package-removed", "removing-assets"].includes(job.stage)) {
    if (job.stage === "removing-package") {
        removeUninstallDirectory(job, destination, "package");
    } else {
        // Keep the original stage and exit evidence for both checks. Only the
        // paths may have changed while the removing-package journal synced.
        const plan = { ...job };
        const { exitCode: code, dirAbsent } = job.removalPlan === "hook" ? { exitCode: hookReceipt("uninstall", job.hookOwner || owner) }
            : job.removalPlan === "no-hook" ? {} : uninstallReceipt(job);
        const decision = removalDecision(plan, code, dirAbsent);
        if (Number.isInteger(code)) job.hookExitCode = code;
        if (decision === "deleteOwned") {
            removeUninstallDirectory(job, destination, "package", () => {
                if (removalDecision(plan, code, dirAbsent) !== decision) throw Error("Package directory changed during uninstall.");
            });
        } else { job.stage = "package-removed"; saveJob(job); }
    }
}
if (statPath(destination)) throw Error("Uninstall has remaining files");
const hubPath = hubInstallPath(installName);
if (job.stage === "removing-assets" || job.hubRemoved || job.removingHub) {
    if (statPath(hubPath)) throw Error("Hub installation changed during uninstall.");
} else if (removalHub(job)) {
    job.removingHub = true; saveJob(job);
    removalHub(job);
    removePath(hubPath, false);
    job.hubRemoved = true; delete job.removingHub; saveJob(job);
}
`;

export async function runUninstall(ctx: LifecycleContext, stage = 'admitted'): Promise<StepResult> {
    if (!ctx.job) return removeUnmanaged(ctx);
    const job = currentJob(ctx);
    if (shouldBlockUninstall(await checkPkgHealth(ctx.appName))) return { ok: false, log: '', reason: 'services_running' };
    // An administrator may resume before or after the hook was dispatched.
    // Uncertain hook outcomes always skip dispatch after confirmed manual cleanup.
    if (['admitted', 'plan-saved', 'removing-registration', 'registration-removed'].includes(stage)) {
        const result = await readPackageTarget(ctx);
        if (result.status === 'error') throw Error(result.reason);
        if (job.removalVersion && (result.status !== 'ok' || result.manifest.version !== job.removalVersion)) {
            throw Error('Installed package version changed.');
        }
        if (stage === 'admitted' || stage === 'plan-saved') await deleteRegistration(ctx);
        else await jobRequest(job, 'check-registration', 'if (statPath(registry)) throw Error("Registration changed");');
        if (result.status === 'ok' && hasScript(result.manifest, 'uninstall')) {
            await stepRunScript(ctx, 'uninstall');
        }
    }
    // A completed step no longer owns its path. A replacement belongs to somebody else.
    if (stage !== 'assets-removed' && stage !== 'uninstall-confirmed') {
        ctx.onProgress?.('rm pkg');
        await jobRequest(job, 'delete-package', DELETE_PACKAGE)
            .finally(() => notifyExternalFolderChange(`/public/${job.installName}`));
        await deleteAssets(ctx);
    }
    ctx.onProgress?.('verify rm');
    const reason = await jobRequest<string>(job, 'verify-removal', 'return confirmRemoval(job).reason;', {}, {
        completed: 'if (done.stage !== "uninstall-confirmed") throw Error("Unexpected uninstall completion"); return done.reason;',
    });
    const log = ctx.logs.join('\n');
    return reason ? { ok: false, reason, log, gone: true } : { ok: true, log };
}

// Uninstall sequence:
//   1. read package.json — not being able to is a failure: whether there is an uninstall
//      script is then unknown, and removing the files would lose it for good
//   2. if scripts.uninstall exists, run it (servicectl uninstall + pkg-specific cleanup)
//   3. ALWAYS rm -rf public/{appName} at the end — FE owns filesystem cleanup
//
// A script failure does not short-circuit the rm step: we still want the
// directory gone so the UI reflects "not installed". The first failure (script
// or rm) is surfaced as the overall result.
async function removeUnmanaged(ctx: LifecycleContext): Promise<StepResult> {
    const read = await stepReadManifest(ctx);
    if (!read.ok) return { ...read, log: ctx.logs.join('\n') };

    let firstFailure: StepResult | null = null;

    if (hasScript(ctx.manifest, 'uninstall')) {
        const r = await stepRunScript(ctx, 'uninstall');
        if (!r.ok) firstFailure = r;
    }

    const rm = await stepRmPkg(ctx).finally(() => notifyExternalFolderChange(`/public/${ctx.appName}`));
    if (!rm.ok && !firstFailure) firstFailure = rm;
    else if (rm.ok && firstFailure && !firstFailure.ok) firstFailure = { ...firstFailure, reason: `${firstFailure.reason} (its files were removed)`, gone: true };

    if (firstFailure) return { ...firstFailure, log: ctx.logs.join('\n') };
    return { ok: true, log: ctx.logs.join('\n') };
}
