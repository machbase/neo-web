import { deleteAssets, deleteRegistration, preparePublication, publishAssets } from '@/extensions/assetWriter';
import { isInstallName } from '@/extensions/types';
import { hasScript } from './manifest';
import { stepArchiveExtract } from './steps/archiveExtract';
import { stepPkgCopy } from './steps/pkgCopy';
import { stepReadManifest } from './steps/readManifest';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, ReleaseOptions, StepResult } from './types';

// The catalog chooses the source. A new install claims a fresh directory;
// only an approved update may merge over an existing one.
export function copyRelease(ctx: LifecycleContext, action: 'install' | 'update', beforeMerge?: ReleaseOptions['beforeMerge']) {
    const copy = ctx.source === 'local' ? stepArchiveExtract : stepPkgCopy;
    return action === 'install' ? copy(ctx) : copy(ctx, { force: true, beforeMerge });
}

interface PreviousRelease {
    hadStop: boolean;
    extension: boolean;
}

// Only the newly installed manifest controls install and start. Extension
// validation uses the separate, immutable copy of the release declaration.
export async function activateRelease(ctx: LifecycleContext, previous?: PreviousRelease): Promise<StepResult> {
    ctx.manifest = undefined;
    const read = await stepReadManifest(ctx);
    if (!read.ok) return { ...read, log: ctx.logs.join('\n') };
    const install = hasScript(ctx.manifest, 'install');
    if (install) {
        const result = await stepRunScript(ctx, 'install');
        if (!result.ok) return { ...result, log: ctx.logs.join('\n') };
    }

    const publication = await preparePublication(ctx);
    if (previous && (previous.hadStop || install) && hasScript(ctx.manifest, 'start')) {
        const result = await stepRunScript(ctx, 'start');
        if (!result.ok) return { ...result, log: ctx.logs.join('\n') };
    }

    if (publication) {
        await publishAssets(ctx, publication.modulePaths);
    } else if (previous ? previous.extension : isInstallName(ctx.appName)) {
        // Only removing the recorded registration issues a cleanup marker.
        // A declaration alone gives no ownership of a directory at this path.
        if (await deleteRegistration(ctx)) await deleteAssets(ctx);
    }
    return { ok: true, log: ctx.logs.join('\n') };
}
