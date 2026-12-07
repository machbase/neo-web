import { runShell } from '@/components/side/AppStore/pkgLifecycle/shell';
import type { LifecycleContext, StepResult } from '@/components/side/AppStore/pkgLifecycle/types';
import { currentJob, JOB_COMMON, jobRequest, UnverifiedJob } from './jobs';
import { HOOK_RECEIPT } from './hookReceipt';
import { SERVER_FS } from './serverFs';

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
` + JOB_COMMON + `
if (request.dir !== destination && request.dir !== destination + "/cgi-bin") throw Error("Invalid pkg directory");
if (request.resultPath !== jobDir + "/" + hook + ".json") throw Error("Invalid receipt path");
underInstallGuard(function() {
    const job = owned();
    if (job.stage !== "ready-" + hook) throw Error("Hook already dispatched or superseded");
    job.stage = "running-" + hook; job.outcome = "active"; saveJob(job);
    const dependencies = hook === "dependencies" || hook === "cgi-dependencies";
    const dir = request.dir;
    let exitCode = null;
    try {
        exitCode = dependencies ? process.exec("/sbin/pkg.js", "install", "-C", dir)
                                : process.exec("/sbin/pkg.js", "run", "-C", dir, hook);
    } finally {
        const receipt = { jobId, generation, owner, hook, exitCode, completedAt: new Date().toISOString() };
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
        job.stage = "ready-" + String($.params.hook);
        saveJob(job);
    `, { hook });
    // This sole shell argument is a host-issued UUID, never a package value.
    if (!/^[a-f0-9-]{36}$/.test(id.jobId)) throw new Error('Invalid job ID.');
    if (id.session !== undefined) assertPackageSession(id.session);
    const shell = await runShell({ command: `/work/.neo-extensions-jobs/${id.jobId}/runner.js ${id.jobId}`, session: id.session });
    ctx.logs.push(shell.log);
    // A lost SHELL response can still have a valid receipt. Only the receipt is authoritative.
    const exitCode = await jobRequest<number | null>(id, 'verify-' + hook, HOOK_RECEIPT + 'return verifiedHookExit(job, String($.params.hook));', { hook }, {
        completed: 'if (done.hook !== String($.params.hook) || !Number.isInteger(done.exitCode)) throw Error("Missing verified pkg completion"); return done.exitCode;',
    })
        .catch((e) => { throw new UnverifiedJob(String(e)); });
    if (exitCode === null) throw new UnverifiedJob('Missing verified pkg completion for ' + hook);
    return exitCode === 0 ? { ok: true, log: shell.log } : { ok: false, log: shell.log, reason: hook + ' exited with ' + exitCode };
}
