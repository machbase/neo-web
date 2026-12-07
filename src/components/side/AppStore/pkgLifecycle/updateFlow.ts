import { deleteAssets, deleteRegistration, preparePublication, publishAssets, unpublish } from '@/extensions/assetWriter';
import { addLocalLog } from './runProgress';
import { hasScript } from './manifest';
import { stepArchiveExtract } from './steps/archiveExtract';
import { stepPkgCopy } from './steps/pkgCopy';
import { checkPkgHealth, servicesRunning } from './steps/pkgHealth';
import { stepReadManifest } from './steps/readManifest';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, StepResult } from './types';

// Update sequence:
//   1. read pre-update package.json to learn if the running instance must be
//      stopped before files are overwritten.
//   2. if pre.stop:  run it
//   3. stepPkgCopy -f   (always)
//   4. re-read package.json (may have new scripts from the updated version)
//   5. if post.install: run it — new deps / service re-registration
//   6. if post.start, and pre.stop OR post.install: run it — bring the service back up
//
// Any failure aborts the remaining steps and returns the first failure.
// No auto-rollback: a new version's files are left as they are so the admin can
// inspect and retry rather than risk deeper damage. Two exceptions (issue #1587), both
// about the service and not the files:
//   * a stop script that failed is a failure only while something still runs. An update
//     is how a broken version gets fixed, so its stop script must not be able to refuse it;
//   * files that could not be fetched leave the old version whole — unless it was off
//     before step 2, it is started again.
export async function runUpdate(ctx: LifecycleContext): Promise<StepResult> {
    // ── Phase 1: pre-update manifest ──────────────────────────────────────
    const preRead = await stepReadManifest(ctx);
    if (!preRead.ok) return { ...preRead, log: ctx.logs.join('\n') };
    const before = ctx.manifest;
    const hadStop = hasScript(before, 'stop');
    const isRunning = async () => servicesRunning(await checkPkgHealth(ctx.appName));
    // Whether to start it again when the files cannot be had. Its switch may say it is on with
    // no job running (`healthy` with a summary of 0), and a package without a health endpoint
    // says nothing: only one that says it is off was off.
    const health = hadStop ? await checkPkgHealth(ctx.appName) : undefined;
    const wasOn = !!health && (!health.reachable || health.running || servicesRunning(health));

    if (hadStop) {
        const stopRes = await stepRunScript(ctx, 'stop');
        if (!stopRes.ok) {
            if (await isRunning()) return { ...stopRes, log: ctx.logs.join('\n') };
            addLocalLog(ctx, '(nothing is running — going on)', { kind: 'nothing-running' });
        }
    }

    // ── Phase 2: overwrite files ──────────────────────────────────────────
    // issue #1452 — `stepArchiveExtract` is the offline equivalent of
    // `stepPkgCopy(ctx, { force: true })`, NOT of the plain copy, and it takes
    // the SAME `{ force: true }`: "the destination is already populated, write
    // over it". Passing it is mandatory here — without it the extract step
    // refuses an existing destination, and (this is the bug it was born from) an
    // earlier version implemented force as `rm -rf dest` before renaming, which
    // deleted the user's conf/ and logs/ on every update. Both paths now mean
    // "overwrite the files the package ships, keep everything else".
    // Only an explicit local source diverges; `undefined` means "caller picked no
    // row" and keeps the GitHub path. `source` is the whole condition — it is the
    // user's pick in the version menu, and the archive itself is found
    // server-side from `ctx.tag` (steps/archiveExtract.ts).
    await unpublish(ctx);
    const useArchive = ctx.source === 'local';
    const copyRes = useArchive ? await stepArchiveExtract(ctx, { force: true }) : await stepPkgCopy(ctx, { force: true });
    if (!copyRes.ok) {
        // (not a phase of the update: the window keeps saying which one failed)
        if (wasOn && hasScript(before, 'start')) await stepRunScript({ ...ctx, onProgress: undefined }, 'start');
        return { ...copyRes, log: ctx.logs.join('\n') };
    }

    // ── Phase 3: post-update manifest ─────────────────────────────────────
    // Clear first so a read failure cannot leave the pre-update manifest in
    // place and mislead the install-script check below.
    ctx.manifest = undefined;
    const postRead = await stepReadManifest(ctx);
    if (!postRead.ok) return { ...postRead, log: ctx.logs.join('\n') };
    // (cast: TS still narrows ctx.manifest to the `undefined` assigned above)
    const after = ctx.manifest as LifecycleContext['manifest'];
    const hasInstallNow = hasScript(after, 'install');

    if (hasInstallNow) {
        const installRes = await stepRunScript(ctx, 'install');
        if (!installRes.ok) return { ...installRes, log: ctx.logs.join('\n') };
    }

    // ── Phase 4: restart service ──────────────────────────────────────────
    const publication = await preparePublication(ctx);
    if ((hadStop || hasInstallNow) && hasScript(after, 'start')) {
        const startRes = await stepRunScript(ctx, 'start');
        if (!startRes.ok) return { ...startRes, log: ctx.logs.join('\n') };
    }

    if (publication) await publishAssets(ctx, publication.modulePaths);
    else {
        await deleteRegistration(ctx);
        await deleteAssets(ctx);
    }
    return { ok: true, log: ctx.logs.join('\n') };
}
