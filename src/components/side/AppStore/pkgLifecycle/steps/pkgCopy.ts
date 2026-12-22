import { runShell } from '../shell';
import { waitForPkgPopulated } from '../fsProbe';
import { deleteFile } from '@/api/repository/fileTree';
import type { LifecycleContext, StepResult } from '../types';

export async function stepPkgCopy(ctx: LifecycleContext, opts?: { force?: boolean }): Promise<StepResult> {
    ctx.onProgress?.(opts?.force ? 'pkg copy -f' : 'pkg copy');
    // Pin the checkout to the hub-advertised release tag instead of HEAD when
    // available. Falls back to HEAD when ctx.tag is empty (hub entry missing
    // `version`), so legacy hub rows keep working.
    const from = `github.com/${ctx.fullName}${ctx.tag ? `@${ctx.tag}` : ''}`;
    const argv = ['pkg', 'copy', ...(opts?.force ? ['-f'] : []), from, `/work/public/${ctx.appName}`];
    ctx.logs.push(`== ${argv.join(' ')} ==`);

    const r = await runShell(...argv);
    ctx.logs.push(r.log);

    // TQL SHELL can return before /api/files reflects the copy — poll until the
    // package's files show up so the post-install UI refresh reads the new state.
    let populated = false;
    if (r.ok) {
        ctx.onProgress?.('verify copy');
        ctx.logs.push(`== verify /public/${ctx.appName} ==`);
        populated = await waitForPkgPopulated(ctx.appName);
        ctx.logs.push(populated ? '(ok) package files found' : '(fail) no package files');
    }
    if (populated) return { ok: true, log: r.log };

    // Plain install only: an empty directory is all a failed copy leaves (issue #1570
    // F-152), and keeping it would make the card read "installed". Not recursive, so
    // it can only ever remove an empty directory.
    if (!opts?.force) await deleteFile('public', ctx.appName).catch(() => undefined);
    // `pkg copy` tries git first and says why that failed; what it says last is only what
    // it tried next.
    const why = r.ok ? 'it has no files' : (/Clone failed[^:]*:\s*(.+)/.exec(r.log)?.[1] ?? r.reason);
    return { ok: false, log: r.log, reason: `could not download ${from} — ${why}` };
}
