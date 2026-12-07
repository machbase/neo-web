import { runPkgHook } from '@/extensions/pkgHook';
import { addCommandLog } from '../runProgress';
import { runShell } from '../shell';
import type { LifecycleContext, StepResult } from '../types';

export type PkgScript = 'install' | 'uninstall' | 'start' | 'stop';

/** Run one of the package's own scripts (`scripts` in its package.json). */
export async function stepRunScript(ctx: LifecycleContext, script: PkgScript): Promise<StepResult> {
    if (ctx.job) return runPkgHook(ctx, script);
    ctx.onProgress?.(`run ${script}`);
    const argv = ['pkg', 'run', '-C', `/work/public/${ctx.appName}`, script];
    ctx.logs.push(`== ${argv.join(' ')} ==`);

    const r = await runShell(...argv);
    addCommandLog(ctx, r);
    if (r.ok) return r;
    return {
        ...r,
        reason: `its ${script} script failed — ${r.reason}`,
        issue: { kind: 'command-failed', script, detail: { reason: r.reason, issue: r.issue } },
    };
}
