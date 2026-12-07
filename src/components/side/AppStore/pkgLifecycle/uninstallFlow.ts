import { stepReadManifest } from './steps/readManifest';
import { stepRmPkg } from './steps/rmPkg';
import { currentJob, jobRequest } from '@/extensions/jobs';
import { deleteAssets, deleteRegistration } from '@/extensions/assetWriter';
import { checkPkgHealth, shouldBlockUninstall } from './steps/pkgHealth';
import { HOOK_RECEIPT } from '@/extensions/pkgHook';
import { PROBE } from './fsProbe';
import { hasScript, readManifestResult } from './manifest';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, StepResult } from './types';

export const CHECK_REMOVED = PROBE + `
const paths = [registry, destination, assetDir].map(probe);
if (!paths.every(p => p.status === "missing")) throw Error("Uninstall has remaining files");
`;

export async function runUninstall(ctx: LifecycleContext, stage = 'admitted'): Promise<StepResult> {
    if (!ctx.job) return removeUnmanaged(ctx);
    const job = currentJob(ctx);
    if (shouldBlockUninstall(await checkPkgHealth(ctx.appName))) return { ok: false, log: '', reason: 'services_running' };
    // An administrator may resume before or after the hook was dispatched.
    // Uncertain hook outcomes always skip dispatch after confirmed manual cleanup.
    let hookFailure = '';
    if (stage === 'admitted' || stage === 'registration-removed') {
        const result = await readManifestResult(ctx.appName, ctx.job?.session);
        if (result.status === 'error') throw Error(result.reason);
        await deleteRegistration(ctx);
        if (result.status === 'ok' && hasScript(result.manifest, 'uninstall')) {
            const hook = await stepRunScript(ctx, 'uninstall');
            if (!hook.ok) hookFailure = hook.reason;
        }
    }
    ctx.onProgress?.('rm pkg');
    await jobRequest(job, 'delete-package', `
        if (statPath(registry)) throw Error("Package is still registered");
        job.stage = "removing-package"; saveJob(job);
        removePath(destination, true);
        job.stage = "package-removed"; saveJob(job);
    `);
    await deleteAssets(ctx);
    ctx.onProgress?.('verify rm');
    const reason = await jobRequest<string>(job, 'verify-uninstall', CHECK_REMOVED + HOOK_RECEIPT + `
        job.stage = "uninstall-confirmed";
        const exit = uninstallExit(job);
        job.reason = exit !== null && exit !== 0 ? "Uninstall hook exited with " + exit + ". Package files were removed." : String($.params.hookFailure || "");
        job.outcome = job.reason ? "failed" : "succeeded";
        saveJob(job);
        return job.reason;
    `, { hookFailure });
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

    const rm = await stepRmPkg(ctx);
    if (!rm.ok && !firstFailure) firstFailure = rm;
    else if (rm.ok && firstFailure && !firstFailure.ok) firstFailure = { ...firstFailure, reason: `${firstFailure.reason} (its files were removed)`, gone: true };

    if (firstFailure) return { ...firstFailure, log: ctx.logs.join('\n') };
    return { ok: true, log: ctx.logs.join('\n') };
}
