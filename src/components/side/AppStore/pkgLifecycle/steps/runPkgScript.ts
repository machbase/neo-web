import { runShell } from '../shell';
import type { LifecycleContext, StepResult } from '../types';

export type PkgScript = 'install' | 'uninstall' | 'start' | 'stop';

/** Run one of the package's own scripts (`scripts` in its package.json). */
export async function stepRunScript(ctx: LifecycleContext, script: PkgScript): Promise<StepResult> {
    ctx.onProgress?.(`run ${script}`);
    const argv = ['pkg', 'run', '-C', `/work/public/${ctx.appName}`, script];
    ctx.logs.push(`== ${argv.join(' ')} ==`);

    const r = await runShell(...argv);
    ctx.logs.push(r.log);
    return r.ok ? r : { ...r, reason: `its ${script} script failed — ${r.reason}` };
}
