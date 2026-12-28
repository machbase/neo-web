import { unpublish } from '@/extensions/assetWriter';
import { hasScript, matchesInstallName } from './manifest';
import { activateRelease, copyRelease } from './releaseFlow';
import { checkPublicationRetry } from './releaseSource';
import { stopForUpdate } from './steps/stopForUpdate';
import { checkPkgHealth, servicesRunning } from './steps/pkgHealth';
import { stepReadManifest } from './steps/readManifest';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, StepResult } from './types';

export async function runUpdate(ctx: LifecycleContext): Promise<StepResult> {
    const read = await stepReadManifest(ctx);
    if (!read.ok) return { ...read, log: ctx.logs.join('\n') };
    const before = ctx.manifest;
    // The managed read already checked the installed declaration on the server.
    if (!ctx.job && before && !matchesInstallName(ctx.appName, before)) {
        return { ok: false, reason: 'Publication state changed.', log: ctx.logs.join('\n') };
    }
    const hadStop = hasScript(before, 'stop');
    let extension = !!ctx.job?.registered || Object.prototype.hasOwnProperty.call(before ?? {}, 'neoExtensions');
    let restartOnFetchFailure = false;
    const prepare = async () => {
        if (hadStop) {
            // Only the legacy shell copy has to stop before the download.
            const health = ctx.job ? undefined : await checkPkgHealth(ctx.appName);
            const stopped = await stopForUpdate(ctx, extension);
            if (typeof stopped !== 'string') return stopped;
            restartOnFetchFailure = !!health && stopped === 'stopped' && hasScript(before, 'start') &&
                (!health.reachable || health.running || servicesRunning(health));
        }
        extension = await unpublish(ctx) || extension;
    };
    if (ctx.retryPublication) {
        const retry = await checkPublicationRetry(ctx);
        if (!retry.ok) return retry;
    } else if (!ctx.job) {
        const failure = await prepare();
        if (failure) return { ...failure, log: ctx.logs.join('\n') };
    }

    // A managed update keeps the service and registration live through staging.
    const copy = await copyRelease(ctx, 'update', ctx.job && !ctx.retryPublication ? prepare : undefined);
    if (!copy.ok) {
        if (restartOnFetchFailure) await stepRunScript({ ...ctx, onProgress: undefined }, 'start');
        return { ...copy, log: ctx.logs.join('\n') };
    }
    return activateRelease(ctx, { hadStop, extension });
}
