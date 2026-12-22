import { runShell } from '../shell';
import { addCommandLog, addLocalLog } from '../runProgress';
import { waitForPkgRemoved } from '../fsProbe';
import type { LifecycleContext, StepResult } from '../types';

export async function stepRmPkg(ctx: LifecycleContext): Promise<StepResult> {
    ctx.onProgress?.('rm pkg');
    const argv = ['rm', '-rf', `/work/public/${ctx.appName}`];
    ctx.logs.push(`== ${argv.join(' ')} ==`);

    const r = await runShell(...argv);
    addCommandLog(ctx, r);

    // A command that says it failed is checked like one that says it worked: a dropped
    // connection takes the answer away, not the removal (issue #1587).
    // TQL SHELL may return before /api/files reflects the removal — poll until
    // the directory is actually gone so downstream UI reads (pkgDetailUpdate)
    // see the truth, not the pre-rm snapshot.
    ctx.onProgress?.('verify rm');
    const path = `/public/${ctx.appName}`;
    addLocalLog(ctx, `== verify ${path} removed ==`, { kind: 'verify-removed', path });
    const removed = await waitForPkgRemoved(ctx.appName);
    if (removed) addLocalLog(ctx, '(ok) directory removed', { kind: 'removed' });
    else addLocalLog(ctx, '(fail) directory still present', { kind: 'still-present' });

    if (!removed) {
        if (!r.ok) return r;
        return {
            ok: false,
            log: r.log,
            reason: `${path} is still there, or could not be checked`,
            issue: { kind: 'package-remains', path },
        };
    }
    return { ok: true, log: r.log };
}
