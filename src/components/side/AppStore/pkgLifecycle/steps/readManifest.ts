import { readManifest } from '../manifest';
import type { LifecycleContext, PkgManifest, StepResult } from '../types';

export async function stepReadManifest(ctx: LifecycleContext): Promise<StepResult> {
    ctx.onProgress?.('read package.json');
    ctx.logs.push(`== read /public/${ctx.appName}/package.json ==`);

    let m: PkgManifest | null;
    try {
        m = await readManifest(ctx.appName);
    } catch (e: any) {
        // its scripts are unknown: going on would skip them without a word (issue #1587)
        const reason = `its package.json could not be read — ${e?.message ?? e}`;
        ctx.logs.push(`(fail) ${reason}`);
        return { ok: false, log: reason, reason };
    }
    if (!m) {
        ctx.logs.push('(no package.json, or it is not JSON)');
        return { ok: true, log: '(no manifest)' };
    }

    ctx.manifest = m;
    ctx.logs.push(JSON.stringify(m.scripts ?? {}, null, 2));
    return { ok: true, log: 'manifest loaded' };
}
