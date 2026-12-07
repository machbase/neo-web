import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import type { LifecycleContext, StepResult } from '@/components/side/AppStore/pkgLifecycle/types';
import { SERVER_MODULE_PATH } from './assets';
import { HOOK_RECEIPT } from './hookReceipt';
import { INSTALL_GUARD } from './installGuard';
import { SERVER_FS } from './serverFs';
import { assertPackageSession, packageSession } from './packageSession';
import { isPackageName, MAX_INSTALL_NAME_LENGTH, PACKAGE_NAME, WINDOWS_DEVICE } from './types';

export type JobAction = 'install' | 'update' | 'uninstall' | 'start' | 'stop';
export interface JobIdentity {
    installName: string;
    jobId: string;
    generation: string;
    owner: string;
    session?: string;
    action?: JobAction;
}
export interface JobRecord extends JobIdentity {
    action: JobAction;
    stage: string;
    outcome: 'active' | 'pending_verification' | 'failed' | 'succeeded';
    startedAt: string;
    updatedAt: string;
    reason?: string;
    hookExitCode?: number;
}

// getRandomValues also works on HTTP LAN origins where randomUUID is unavailable.
export function newJobId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export const JOB_COMPLETION = `
function completionPathFor(name, id, gen) {
    return jobsDir + "/.completed/" + name.toLowerCase() + "/" + id + "." + gen + ".json";
}
function validateCompletion(done, name, id, gen, expectedOwner, expectedKind) {
    if (!done || done.installName !== name || done.jobId !== id || done.generation !== gen ||
        done.owner !== expectedOwner || typeof done.stage !== "string" || !done.stage ||
        !["succeeded", "failed"].includes(done.outcome)) throw Error("Job completion identity changed");
    // Earlier journals omitted kind. Only a caller with that job's action may replay them.
    const kind = done.kind === undefined ? expectedKind : done.kind;
    if (!["install", "update", "uninstall", "start", "stop"].includes(kind) || (expectedKind && kind !== expectedKind))
        throw Error("Invalid job completion kind");
    if (done.outcome === "succeeded") {
        if ((kind === "start" || kind === "stop") && done.stage !== "completed-" + kind) throw Error("Invalid job completion stage");
        if (["completed-start", "completed-stop"].includes(done.stage) && (done.hook !== done.stage.slice(10) || done.exitCode !== 0))
            throw Error("Invalid verified job completion for " + done.stage);
        if (kind === "uninstall" && done.stage !== "uninstall-confirmed") throw Error("Invalid uninstall completion stage");
    }
    return done;
}
function checkHookResult(outcome, recordedExit, completionExit) {
    if (!Number.isInteger(recordedExit)) return;
    if ((outcome === "succeeded" && recordedExit !== 0) || (completionExit != null && completionExit !== recordedExit))
        throw Error("Job completion contradicts the recorded hook exit");
}
function checkJournalResult(done, job) {
    if (done.stage !== job.stage) throw Error("Job completion stage changed");
    if (["failed", "succeeded"].includes(job.outcome) && done.outcome !== job.outcome) throw Error("Job completion contradicts the job journal");
    checkHookResult(done.outcome, job.hookExitCode, done.exitCode);
}
function completionFor(name, id, gen, expectedOwner, expectedKind, observerOwner) {
    const path = completionPathFor(name, id, gen);
    let done;
    try {
        if (!statPath(path)) return null;
        done = fileJson(path);
    } catch (error) {
        // Neo also reports a raced unlink as "Expected regular file", without an errno.
        if (!statPath(path, true)) return null;
        throw error;
    }
    const verifiedOwner = done && observerOwner ? observerOwner(done, done.kind === undefined ? expectedKind : done.kind) : expectedOwner;
    return validateCompletion(done, name, id, gen, verifiedOwner, expectedKind);
}
`;

export const JOB_COMMON = JOB_COMPLETION + SERVER_MODULE_PATH + `
const installName = String($.params.name), jobId = String($.params.jobId);
const generation = String($.params.generation);
let owner = String($.params.owner);
const operation = String($.params.operation);
if (!${PACKAGE_NAME}.test(installName) || ${WINDOWS_DEVICE}.test(installName) || installName.endsWith(".") ||
    installName.toLowerCase() === "cgi-bin" || installName.length > ${MAX_INSTALL_NAME_LENGTH}) throw Error("Invalid install name");
if (![jobId, generation, owner].every(x => /^[a-f0-9-]{36}$/.test(x))) throw Error("Invalid job identity");
const jobPath = jobsDir + "/" + installName + ".json";
const jobDir = jobsDir + "/" + jobId;
const staging = "/work/public/.pkg-staging-" + installName + "-" + jobId;
const destination = "/work/public/" + installName;
const registry = registryDir + "/" + installName + ".json";
const assetDir = assetBase + "/" + installName;
${INSTALL_GUARD}
let permit = jobDir + "/owner-" + owner;
const registryTemp = registryDir + "/." + installName + "." + jobId + ".tmp";
function keepReleaseDeclaration(root, manifest, job) {
    if (!Object.prototype.hasOwnProperty.call(manifest, "neoExtensions")) return false;
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(installName)) throw Error("Invalid extension install name");
    job.sourceRoot = root;
    atomicWrite(jobDir + "/declaration.json", jobDir + "/.declaration.tmp", JSON.stringify(manifest.neoExtensions));
    return true;
}
function saveJob(job) {
    job.updatedAt = new Date().toISOString();
    const temp = jobsDir + "/." + jobId + ".tmp";
    removePath(temp, false);
    atomicWrite(jobPath, temp, JSON.stringify(job));
}
// A tab can have observed an uninstall before its manual recovery took ownership.
// Only re-check may follow this recorded transfer. Executing tabs remain fenced.
function observerOwner(record, kind) {
    if (operation === "recheck" && kind === "uninstall" && record.installName === installName && record.jobId === jobId &&
        record.generation === generation && /^[a-f0-9-]{36}$/.test(record.owner) &&
        (record.recoveryFrom === owner || (Array.isArray(record.previousOwners) && record.previousOwners.includes(owner)))) return record.owner;
    return owner;
}
function owned(job = fileJson(jobPath)) {
    if (job.installName !== installName || job.jobId !== jobId || job.generation !== generation || !statPath(permit)) throw Error("Job ownership changed");
    job.owner = owner;
    return job;
}
function transferOwner(job, next) {
    if (!/^[a-f0-9-]{36}$/.test(next) || next === owner) throw Error("Invalid new owner");
    if (job.action === "uninstall") {
        const previous = new Set(job.previousOwners || []);
        if (job.recoveryFrom) previous.add(job.recoveryFrom);
        previous.add(owner);
        job.previousOwners = Array.from(previous);
        job.recoveryFrom = owner;
        job.hookOwner = job.hookOwner || owner;
        saveJob(job);
    }
    const marker = jobDir + "/owner-" + next;
    fs.renameSync(permit, marker);
    permit = marker;
    owner = next;
    job.owner = next;
    job.outcome = "active";
    saveJob(job);
}
function clearAssetTemps(job, reset) {
    const leaf = "." + jobId + ".tmp";
    if (job.assetModules !== undefined) {
        if (!Array.isArray(job.assetModules) || !job.assetModules.every(safeModulePath)) throw Error("Invalid asset temp locations");
        const dirs = new Set(job.assetModules.map(path => parent(assetDir + "/" + path.slice(2))));
        for (const dir of dirs) removePath(dir + "/" + leaf, false);
    } else if (reset && ["install", "update"].includes(job.action) && statPath(assetDir)) {
        // Before temp locations were journaled, an interrupted publication could
        // leave this job's unique filename anywhere under its own asset directory.
        function walk(dir) {
            for (const name of children(dir)) {
                const file = dir + "/" + name;
                if (name === leaf) removePath(file, false);
                else {
                    const st = fs.lstatSync(file);
                    if (st.isDirectory() && !st.isSymbolicLink()) walk(file);
                }
            }
        }
        walk(assetDir);
    }
}
function clearJob(reset = false) {
    const job = owned();
    clearAssetTemps(job, reset);
    removePath(registryTemp, false);
    removePath(jobsDir + "/." + jobId + ".tmp", false);
    removePath(staging, true);
    // Recursive removal may stop halfway (for example in a read-only source tree).
    // Keep the ownership marker in place until every other workspace entry is gone.
    for (const name of children(jobDir)) {
        const path = jobDir + "/" + name;
        if (path !== permit) {
            const entry = fs.lstatSync(path);
            if (entry.isDirectory() && !entry.isSymbolicLink()) removePath(path, true);
            else fs.unlinkSync(path);
        }
    }
    removePath(permit, false);
    try {
        fs.rmdirSync(jobDir);
        removePath(jobPath, false);
    } catch (error) {
        ensureDir(jobDir);
        fs.closeSync(fs.openSync(permit, "wx", 0o600));
        throw error;
    }
}

// This runs under the same per-install guard as admission. Keep the new result
// and fifteen older regular files. Leave ambiguous names and workspaces alone.
function pruneCompletions(currentPath) {
    const dir = parent(currentPath), names = children(dir);
    if (names.length <= 16) return;
    let active;
    try { active = owned(); } catch { return; }
    const candidates = [];
    for (const filename of names) {
        const match = /^([a-f0-9-]{36})\\.([a-f0-9-]{36})\\.json$/.exec(filename);
        if (!match || match[1] === active.jobId) continue;
        const path = dir + "/" + filename;
        try {
            const st = fs.lstatSync(path);
            if (!st.isFile() || st.isSymbolicLink() || statPath(jobsDir + "/" + match[1], true)) continue;
            const prior = JSON.parse(fs.readFileSync(path, "utf8"));
            if (typeof prior.installName !== "string" || prior.installName.toLowerCase() !== installName.toLowerCase() ||
                prior.jobId !== match[1] || prior.generation !== match[2] || !/^[a-f0-9-]{36}$/.test(prior.owner) ||
                typeof prior.stage !== "string" || !["failed", "succeeded"].includes(prior.outcome)) continue;
            if (prior.kind !== undefined) validateCompletion(prior, prior.installName, match[1], match[2], prior.owner, prior.kind);
            // Legacy files have no timestamp. Neo's Go time.Time serializes as RFC 3339.
            const stamp = prior.completedAt === undefined ? JSON.parse(JSON.stringify(st.mtime)) : prior.completedAt;
            const time = typeof stamp === "string" ? Date.parse(stamp) : NaN;
            if (Number.isFinite(time)) candidates.push({ path, time });
        } catch { /* Preserve files whose identity or age cannot be established. */ }
    }
    candidates.sort((a, b) => b.time - a.time || a.path.localeCompare(b.path));
    for (const entry of candidates.slice(15)) {
        try { removePath(entry.path, false); } catch { /* Keep ambiguous or inaccessible entries. */ }
    }
}
function completeJob(job, hook, exitCode) {
    const done = { installName, jobId, generation, owner, kind: job.action, stage: job.stage, outcome: job.outcome,
        reason: job.reason, hook, exitCode, recoveryFrom: job.recoveryFrom, previousOwners: job.previousOwners, completedAt: new Date().toISOString() };
    validateCompletion(done, installName, jobId, generation, owner, job.action);
    checkHookResult(done.outcome, job.hookExitCode, exitCode);
    const temp = jobDir + "/.completion.tmp", path = completionPathFor(installName, jobId, generation);
    removePath(temp, false);
    atomicWrite(path, temp, JSON.stringify(done));
    pruneCompletions(path);
    clearJob();
    return done;
}
function remainingJournal(done) {
    // A later install can legitimately use different capitalization.
    const filename = basename(jobPath);
    if (!children(jobsDir).includes(filename)) return false;
    let current, missing;
    for (;;) {
        try {
            const slot = statPath(jobPath, true);
            if (!slot || !slot.isFile()) return false;
            current = JSON.parse(fs.readFileSync(jobPath, "utf8"));
            break;
        } catch (error) {
            // A competing cleanup can unlink the slot between the listing, lstat and read.
            if (!children(jobsDir).includes(filename)) return false;
            if (error instanceof SyntaxError && !statPath(jobDir)) return false;
            if (missing || (error.code !== "ENOENT" && !/^ENOENT\\b/.test(error.message))) throw error;
            // The same filename may already belong to a successor. Read its identity once.
            missing = error;
        }
    }
    if (!current || current.installName !== installName || current.jobId !== jobId || current.generation !== generation) return false;
    if (missing) throw missing;
    validateCompletion(done, installName, jobId, generation, current.owner, current.action);
    checkJournalResult(done, current);
    return true;
}
function clearCompletedJournal() {
    if (statPath(permit)) clearJob(operation === "reset");
    else {
        // A crash may have removed the permit before deleting the journal.
        if (statPath(jobDir)) fs.rmdirSync(jobDir);
        removePath(jobPath, false);
    }
}
`;

export class UnverifiedJob extends Error {}

// A guard is held only inside one server invocation. It closes the gap between
// checking ownership and mutating disk, including when two recovery tabs race.
export async function jobRequest<T>(id: JobIdentity, operation: string, code: string, params: Record<string, string> = {}, mode: 'owned' | 'admit' | { completed: string; observe?: string } = 'owned'): Promise<T> {
    const session = id.session ?? packageSession();
    if (!isPackageName(id.installName)) throw new Error('Invalid install name.');
    const body = SERVER_FS + JOB_COMMON + `
${typeof mode === 'object' ? `
function consume(done) { ${mode.completed} }
function completed() { return completionFor(installName, jobId, generation, owner, String($.params.expectedKind || ""), observerOwner); }
function finishOrExecute(execute) {
    const done = completed();
    if (done && (!remainingJournal(done) || done.owner !== owner)) return consume(done);
    return underInstallGuard(function() {
        const saved = completed();
        if (!saved) return execute();
        const value = consume(saved);
        if (remainingJournal(saved) && saved.owner === owner) clearCompletedJournal();
        return value;
    });
}
` : ''}
let result;
try {
    ensureDir(jobsDir);
    const execute = function() {
        ${mode === 'admit' ? '' : 'const job = fileJson(jobPath);'}
        ${typeof mode === 'object' && mode.observe ? `if (observerOwner(job, job.action) !== owner) { ${mode.observe} }` : ''}
        ${mode === 'admit' ? '' : 'owned(job);'}
        ${code}
    };
    result = { ok: true, value: ${typeof mode === 'object' ? 'finishOrExecute' : 'underInstallGuard'}(execute) };
} catch (e) { result = { ok: false, reason: String(e.message || e) }; }
$.yield(JSON.stringify({ marker: "neo.job.v1", jobId, generation, operation, result }));
`;
    const request = { ...params, name: id.installName, jobId: id.jobId, generation: id.generation, owner: id.owner, operation, expectedKind: id.action ?? '' };
    for (let attempt = 0; ; attempt++) {
        assertPackageSession(session);
        const response = await runScript(body, request, session);
        assertPackageSession(session);
        let marker;
        try { marker = JSON.parse(response.log.split('\n').pop()!); } catch { /* partial TQL output */ }
        if (marker?.marker !== 'neo.job.v1' || marker.jobId !== id.jobId || marker.generation !== id.generation || marker.operation !== operation) {
            throw new UnverifiedJob(response.ok ? 'Job completion could not be verified.' : response.reason);
        }
        // Only final reads/cleanup can be replayed. Never retry the hook dispatch or admission.
        if (typeof mode === 'object' && marker.result?.reason === 'Package is busy: ' + id.installName && attempt < 12) {
            await new Promise(resolve => setTimeout(resolve, Math.min(400, 25 * 2 ** attempt)));
            continue;
        }
        if (marker.result?.ok !== true) throw new Error(marker.result?.reason || 'Job failed.');
        if (!response.ok) throw new UnverifiedJob(response.reason);
        return marker.result.value;
    }
}

export function currentJob(ctx: LifecycleContext): JobIdentity {
    if (!ctx.job || ctx.job.installName !== ctx.appName) throw new Error('Package operation requires job ownership.');
    return ctx.job;
}

export async function beginJob(installName: string, action: JobAction, session = packageSession()): Promise<JobIdentity> {
    const id = { installName, action, session, jobId: newJobId(), generation: newJobId(), owner: newJobId() };
    await jobRequest(id, 'admit', `
        // Every admission, mutation and transfer holds the same install guard.
        // The final path first becomes visible when the complete, synced file is renamed.
        const slot = statPath(jobPath, true), problem = jobFileProblem(jobPath, slot);
        if (problem) throw Error(problem);
        if (slot) throw Error("Package is busy: " + installName);
        if (statPath(jobDir)) throw Error("Duplicate job ID");
        ensureDir(jobDir);
        try {
            fs.closeSync(fs.openSync(permit, "wx", 0o600));
            const now = new Date().toISOString();
            atomicWrite(jobPath, jobDir + "/.admit.tmp", JSON.stringify({ installName, jobId, generation, owner, action: String($.params.action),
                stage: "admitted", outcome: "active", startedAt: now, updatedAt: now }));
        } catch (error) {
            removePath(jobDir, true);
            throw error;
        }
    `, { action }, 'admit');
    return id;
}

export async function managedJob(ctx: LifecycleContext, action: JobAction, run: (ctx: LifecycleContext) => Promise<StepResult>): Promise<StepResult> {
    try {
        ctx.job = await beginJob(ctx.appName, action, ctx.session);
        let result: StepResult;
        try {
            result = await run(ctx);
        } catch (e) {
            if (e instanceof UnverifiedJob) throw e;
            result = { ok: false, reason: String(e instanceof Error ? e.message : e), log: ctx.logs.join('\n') };
        }
        const outcome = result.ok ? 'succeeded' : 'failed';
        const final = await jobRequest<Pick<JobRecord, 'outcome' | 'reason'> & { needsRecovery?: boolean }>(ctx.job, 'finish', HOOK_RECEIPT + `
            if (job.stage === "pending-asset-cleanup") return { outcome: "failed", reason: String($.params.reason), needsRecovery: true };
            job.outcome = String($.params.outcome);
            job.reason = String($.params.reason);
            const hook = stagedHook(job);
            const exit = hook ? verifiedHookExit(job, hook) : null;
            if (hook && exit === null) throw Error("Missing verified pkg completion for " + hook);
            if (hook && exit !== 0) { job.outcome = "failed"; job.reason = hook + " exited with " + exit; }
            saveJob(job);
            if (job.action === "uninstall" && job.stage !== "uninstall-confirmed" &&
                !(job.stage === "admitted" && job.reason === "services_running")) return { outcome: "failed", reason: job.reason, needsRecovery: true };
            return completeJob(job, hook, exit);
        `, { outcome, reason: result.ok ? '' : result.reason }, { completed: 'return done;' });
        if (final.outcome === 'succeeded') return { ok: true, log: result.log };
        return { ok: false, log: result.log, reason: final.reason || 'Job failed.', ...(final.needsRecovery && { needsRecovery: true }) };
    } catch (error) {
        // A lost admission response or an unfinished journal cannot authorize a forced reinstall.
        const needsRecovery = error instanceof UnverifiedJob || !!ctx.job;
        return { ok: false, log: ctx.logs.join('\n'), reason: error instanceof Error ? error.message : String(error), ...(needsRecovery && { needsRecovery }) };
    }
}
