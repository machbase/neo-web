import { packageSession } from '@/extensions/packageSession';
import { managedJob } from '@/extensions/jobs';
import { runInstall as install } from './installFlow';
import { runUpdate as update } from './updateFlow';
import { runUninstall as uninstall } from './uninstallFlow';
import { runStart as start } from './startFlow';
import { runStop as stop } from './stopFlow';
import { checkPkgHealth, shouldBlockUninstall, type PkgHealthStatus } from './steps/pkgHealth';
import type { LifecycleContext, StepResult } from './types';

export const runInstall = (ctx: LifecycleContext) => managedJob(ctx, 'install', install);
export const runUpdate = (ctx: LifecycleContext) => managedJob(ctx, 'update', update);
export async function runUninstall(ctx: LifecycleContext, preflight?: PkgHealthStatus): Promise<StepResult> {
    ctx.session ??= packageSession();
    if (shouldBlockUninstall(preflight ?? await checkPkgHealth(ctx.appName))) return { ok: false, log: '', reason: 'services_running' };
    return managedJob(ctx, 'uninstall', uninstall);
}
export const runStart = (ctx: LifecycleContext) => managedJob(ctx, 'start', start);
export const runStop = (ctx: LifecycleContext) => managedJob(ctx, 'stop', stop);
export { getInstalledVersion, isPackageManaged, readManifest, readManifestResult } from './manifest';
export { checkPkgHealth };
// issue #1452 — offline (local archive) install path.
export { runScript } from './script';
export { ARCHIVE_STAGING_PREFIX, stepArchiveExtract } from './steps/archiveExtract';
export { ARCHIVE_PROBE_ATTEMPTS, ARCHIVE_PROBE_DELAY_MS, probePath } from './fsProbe';
export type { LifecycleContext, PkgManifest, StepResult } from './types';
