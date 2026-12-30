import { activateRelease, copyRelease } from './releaseFlow';
import type { LifecycleContext, StepResult } from './types';

export async function runInstall(ctx: LifecycleContext): Promise<StepResult> {
    const copy = await copyRelease(ctx, 'install');
    if (!copy.ok) return { ...copy, log: ctx.logs.join('\n') };
    return activateRelease(ctx);
}
