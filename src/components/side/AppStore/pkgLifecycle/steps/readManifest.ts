import { UnverifiedJob } from '@/extensions/jobs';
import { readPackageTarget } from '../legacyHub';
import { manifestReadReason, readManifest } from '../manifest';
import { addLocalLog } from '../runProgress';
import type { LifecycleContext, PkgManifest, StepResult } from '../types';

export async function stepReadManifest(ctx: LifecycleContext): Promise<StepResult> {
    ctx.onProgress?.('read package.json');
    const path = `/public/${ctx.appName}/package.json`;
    addLocalLog(ctx, `== read ${path} ==`, { kind: 'read', path });

    let m: PkgManifest | null;
    try {
        if (ctx.job) {
            const result = await readPackageTarget(ctx);
            if (result.status !== 'ok') throw new Error(result.status === 'missing' ? 'Missing package.json' : result.reason);
            m = result.manifest;
        } else {
            m = await readManifest(ctx.appName);
        }
    } catch (e: any) {
        if (e instanceof UnverifiedJob) throw e;
        // its scripts are unknown: going on would skip them without a word (issue #1587)
        const reason = `its package.json could not be read — ${e?.message ?? e}`;
        const issue = { kind: 'manifest-read', detail: manifestReadReason(e) } as const;
        addLocalLog(ctx, `(fail) ${reason}`, { kind: 'failure', issue });
        return { ok: false, log: reason, reason, issue };
    }
    if (!m) {
        addLocalLog(ctx, '(no package.json, or it is not JSON)', { kind: 'unreadable' });
        return { ok: true, log: '(no manifest)' };
    }

    ctx.manifest = m;
    ctx.logs.push(JSON.stringify(m.scripts ?? {}, null, 2));
    return { ok: true, log: 'manifest loaded' };
}
