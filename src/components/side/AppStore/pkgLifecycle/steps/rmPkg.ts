import { runShell } from '../shell';
import { waitForPkgRemoved } from '../fsProbe';
import type { LifecycleContext, StepResult } from '../types';

export async function stepRmPkg(ctx: LifecycleContext): Promise<StepResult> {
    ctx.onProgress?.('rm pkg');
    const argv = ['rm', '-rf', `/work/public/${ctx.appName}`];
    ctx.logs.push(`== ${argv.join(' ')} ==`);

    const r = await runShell(...argv);
    ctx.logs.push(r.log);

    // A command that says it failed is checked like one that says it worked: a dropped
    // connection takes the answer away, not the removal (issue #1587).
    // TQL SHELL may return before /api/files reflects the removal — poll until
    // the directory is actually gone so downstream UI reads (pkgDetailUpdate)
    // see the truth, not the pre-rm snapshot.
    ctx.onProgress?.('verify rm');
    ctx.logs.push(`== verify /public/${ctx.appName} removed ==`);
    const removed = await waitForPkgRemoved(ctx.appName);
    ctx.logs.push(removed ? '(ok) directory removed' : '(fail) directory still present');

    if (!removed) {
        if (!r.ok) return r;
        return {
            ok: false,
            log: r.log,
            reason: `/public/${ctx.appName} is still there, or could not be checked`,
        };
    }
    return { ok: true, log: r.log };
}
