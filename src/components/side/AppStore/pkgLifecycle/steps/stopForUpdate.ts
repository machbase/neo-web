import { addLocalLog } from '../runProgress';
import type { LifecycleContext, StepResult } from '../types';
import { checkPkgHealth, servicesRunning } from './pkgHealth';
import { stepRunScript } from './runPkgScript';

// Both update paths use the same #1587 exception. Only a successful stop
// may need a compensating start if the download later fails.
export async function stopForUpdate(ctx: LifecycleContext, extension: boolean): Promise<'stopped' | 'idle' | Extract<StepResult, { ok: false }>> {
    const result = await stepRunScript(ctx, 'stop');
    if (result.ok) return 'stopped';
    if (extension || result.needsRecovery) return result;
    // A managed call has an authenticated hook receipt. Do not infer the
    // exit from a SHELL message, or swallow an unexpected exit code.
    if (ctx.job && (result.issue?.kind !== 'exit-code' || result.issue.exit !== '1')) return result;
    const health = await checkPkgHealth(ctx.appName);
    if (health.serviceStateUnknown || servicesRunning(health)) return result;
    // Ordinary upgrades can repair a missing controller. Repeating a
    // previously interrupted installation requires a positive idle reading.
    if (ctx.retryPublication && (!health.reachable || (health.serviceSummary && health.serviceSummary.running !== 0))) return result;
    addLocalLog(ctx, '(nothing is running — going on)', { kind: 'nothing-running' });
    return 'idle';
}
