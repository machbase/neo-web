import { runShell } from '@/components/side/AppStore/pkgLifecycle/shell';
import { notifyExternalFolderChange } from '@/api/repository/fileWriteQueue';
import type { LifecycleContext, StepResult } from '@/components/side/AppStore/pkgLifecycle/types';
import { currentJob, JOB_COMMON, jobRequest, UnverifiedJob } from './jobs';
import { HOOK_RECEIPT } from './hookReceipt';
import { SERVER_FS } from './serverFs';
import { PACKAGE_IDENTITY } from './packageIdentity';

import { assertPackageSession } from './packageSession';

export { HOOK_RECEIPT };

type Hook = 'stop' | 'install' | 'start' | 'uninstall' | 'dependencies' | 'cgi-dependencies';

export const HOOK_RUNNER = 'try {\n' + SERVER_FS + `
const process = require("process");
const id = process.argv[2];
if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid job ID");
const request = fileJson(jobsDir + "/" + id + "/request.json");
if (id !== request.jobId) throw Error("Stale pkg request");
const hook = request.hook;
const $ = { params: { name: request.installName, jobId: id, generation: request.generation, owner: request.owner, operation: hook } };
` + JOB_COMMON + PACKAGE_IDENTITY + `
if (request.dir !== destination && request.dir !== destination + "/cgi-bin") throw Error("Invalid pkg directory");
if (request.resultPath !== jobDir + "/" + hook + ".json") throw Error("Invalid receipt path");
underInstallGuard(function() {
    const job = owned();
    if (job.stage !== "ready-" + hook) throw Error("Hook already dispatched or superseded");
    if (hook === "uninstall") removalTarget(job);
    else packageTarget(installName);
    job.stage = "running-" + hook; job.outcome = "active"; saveJob(job);
    const dependencies = hook === "dependencies" || hook === "cgi-dependencies";
    const dir = request.dir;
    let exitCode = null;
    try {
        exitCode = dependencies ? process.exec("/sbin/pkg.js", "install", "-C", dir)
                                : process.exec("/sbin/pkg.js", "run", "-C", dir, hook);
    } finally {
        const receipt = { jobId, generation, owner, hook, exitCode, completedAt: new Date().toISOString() };
        if (hook === "uninstall" && !removalHub(job)) receipt.dirAbsent = !statPath(destination);
        atomicWrite(request.resultPath, jobDir + "/." + hook + ".tmp", JSON.stringify(receipt));
        job.hookExitCode = exitCode;
        job.stage = "completed-" + hook;
        if (exitCode === null) job.outcome = "pending_verification";
        else if (exitCode !== 0) job.outcome = "failed";
        else if (job.action === hook && (hook === "stop" || hook === "start")) job.outcome = "succeeded";
        saveJob(job);
    }
});
} catch (error) { console.println("pkg wrapper: " + String(error)); }
`;

function lastHookDiagnostic(log: string, command: string): string | undefined {
    for (const row of log.split(/[\r\n]/).reverse()) {
        // eslint-disable-next-line no-control-regex -- strip terminal CSI in the display copy only
        const line = row.replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '').trim();
        if (line && !line.startsWith('pkg wrapper:') && !line.includes(command) &&
            !line.includes('\x1b') && !line.includes('\x9b')) return line;
    }
}

export async function runPkgHook(ctx: LifecycleContext, hook: Hook): Promise<StepResult> {
    const id = currentJob(ctx);
    ctx.onProgress?.('run ' + hook);
    await jobRequest(id, 'prepare-' + hook, `
        atomicWrite(jobDir + "/runner.js", jobDir + "/.runner.tmp", ${JSON.stringify(HOOK_RUNNER)});
        const hook = String($.params.hook);
        const dir = hook === "cgi-dependencies" ? destination + "/cgi-bin" : destination;
        atomicWrite(jobDir + "/request.json", jobDir + "/.request.tmp", JSON.stringify({
            installName, jobId, generation, owner, dir, hook, resultPath: jobDir + "/" + hook + ".json"
        }));
        job.outcome = "pending_verification";
        job.hookOwner = owner;
        if (hook === "install") job.installVersion = String($.params.version || "");
        delete job.hookExitCode;
        job.stage = "ready-" + String($.params.hook);
        saveJob(job);
    `, { hook, version: ctx.manifest?.version ?? '' });
    // This sole shell argument is a host-issued UUID, never a package value.
    if (!/^[a-f0-9-]{36}$/.test(id.jobId)) throw new Error('Invalid job ID.');
    if (id.session !== undefined) assertPackageSession(id.session);
    const command = `/work/.neo-extensions-jobs/${id.jobId}/runner.js ${id.jobId}`;
    const shell = await runShell({ command, session: id.session })
        .finally(() => notifyExternalFolderChange(`/public/${id.installName}`));
    ctx.logs.push(shell.log);
    // A lost SHELL response can still have a valid receipt. Only the receipt is authoritative.
    const exitCode = await jobRequest<number | null>(id, 'verify-' + hook, HOOK_RECEIPT + `
        const hook = String($.params.hook);
        const exit = verifiedHookExit(job, hook);
        if (job.stage === "completed-" + hook) checkHookResult(job.outcome, job.hookExitCode, exit);
        return exit;
    `, { hook }, {
        completed: 'if (done.hook !== String($.params.hook) || !Number.isInteger(done.exitCode)) throw Error("Missing verified pkg completion"); return done.exitCode;',
    })
        .catch((e) => { throw new UnverifiedJob(String(e)); });
    if (exitCode === null) throw new UnverifiedJob('Missing verified pkg completion for ' + hook);
    if (exitCode === 0) return { ok: true, log: shell.log };
    const diagnostic = shell.ok && (hook === 'start' || hook === 'stop' || hook === 'install')
        ? lastHookDiagnostic(shell.log, command) : undefined;
    return {
        ok: false, log: shell.log, reason: hook + ' exited with ' + exitCode, issue: { kind: 'exit-code', exit: String(exitCode), ...(diagnostic && { diagnostic }) },
    };
}
