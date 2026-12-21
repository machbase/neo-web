import { hasScript } from './manifest';
import { stepReadManifest } from './steps/readManifest';
import { stepRmPkg } from './steps/rmPkg';
import { stepRunScript } from './steps/runPkgScript';
import type { LifecycleContext, StepResult } from './types';

// Uninstall sequence:
//   1. read package.json — not being able to is a failure: whether there is an uninstall
//      script is then unknown, and removing the files would lose it for good
//   2. if scripts.uninstall exists, run it (servicectl uninstall + pkg-specific cleanup)
//   3. ALWAYS rm -rf public/{appName} at the end — FE owns filesystem cleanup
//
// A script failure does not short-circuit the rm step: we still want the
// directory gone so the UI reflects "not installed". The first failure (script
// or rm) is surfaced as the overall result.
export async function runUninstall(ctx: LifecycleContext): Promise<StepResult> {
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
