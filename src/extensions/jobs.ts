import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import type { LifecycleContext, PkgIssue, StepResult } from '@/components/side/AppStore/pkgLifecycle/types';
import { SERVER_MODULE_PATH, SERVER_REGISTRATION } from './assets';
import { HOOK_RECEIPT, HOOK_RECEIPT_READERS } from './hookReceipt';
import { JOB_HUB_COMMIT } from './packageIdentity';
import { INSTALL_GUARD } from './installGuard';
import { SERVER_FS } from './serverFs';
import { assertPackageSession, packageSession } from './packageSession';
import { SHA256_SCRIPT } from './sha256';
import { isInstallName, isPackageName, MAX_INSTALL_NAME_LENGTH, PACKAGE_NAME, WINDOWS_DEVICE } from './types';

import type { JobIdentity, JobAction, JobRecord } from './jobTypes';
export type { JobIdentity, JobAction, JobRecord } from './jobTypes';

const dependencyStages = ['completed-dependencies', 'completed-cgi-dependencies'];

export function canContinueUpdate(job: JobRecord) {
    return job.action === 'update' && job.outcome !== 'succeeded' &&
        (job.stage === 'merge-copied' || (!!job.merge?.previous && dependencyStages.includes(job.stage) && Number.isInteger(job.hookExitCode)));
}

// getRandomValues also works on HTTP LAN origins where randomUUID is unavailable.
export function newJobId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// Only an explicit reset can issue a same-build retry, after a verified
// release copy or an unverified install hook. Keep it outside the package.
export const INSTALL_RETRY = `
function retryPath(name) { return jobsDir + "/.retry/" + name + ".json"; }
function retryRecord(name) {
    const path = retryPath(name);
    if (!statPath(path)) return null;
    const record = fileJson(path);
    if (!record || record.installName !== name || (record.unnamed !== undefined && typeof record.unnamed !== "boolean") ||
        typeof record.version !== "string" || !record.version ||
        ![record.jobId, record.generation].every(id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))) {
        throw Error("Invalid retry record: " + path);
    }
    return record;
}
`;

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

// A crash after rm but before the next journal write leaves the path unowned.
// A missing directory proves completion. A present one may be a restored copy.
export const REMOVE_UNINSTALL_DIRECTORY = `
function removeUninstallDirectory(job, path, step, verify) {
    const pending = "removing-" + step;
    if (job.stage === pending) {
        if (statPath(path)) throw Error("Uninstall has remaining files. Check the directory before continuing: " + path);
    } else {
        job.stage = pending;
        saveJob(job);
        if (verify) verify();
        removePath(path, true);
    }
    job.stage = step + "-removed";
    saveJob(job);
}
`;

// A live uninstall can only be finalized under its guard. Historical
// completions deliberately do not inspect the paths of a later installation.
export const CHECK_REMOVED = `
    if ([registry, destination, assetDir, hubInstallPath(installName)].some(path => statPath(path)))
        throw Error("Uninstall has remaining files");
`;

const REMOVAL_RESULT = `
function removalResult(job) {
    if (job.action !== "uninstall" || !["assets-removed", "uninstall-confirmed"].includes(job.stage))
        throw Error("Uninstall needs verification");
    ${CHECK_REMOVED}
    // A legacy runner could finish writing the receipt before the journal recorded its exit.
    const code = job.removalPlan === undefined && !Number.isInteger(job.hookExitCode)
        ? uninstallReceipt(job).exitCode : job.hookExitCode;
    if (job.removalPlan === "hook" && (!Number.isInteger(code) || job.markerConfirmed !== true))
        throw Error("Unverified uninstall completion");
    if (job.removalPlan === "no-hook" && (job.markerConfirmed !== true || code !== undefined))
        throw Error("Unexpected uninstall hook");
    const failed = Number.isInteger(code) && code !== 0;
    return { stage: "uninstall-confirmed", outcome: failed ? "failed" : "succeeded", gone: true,
        ...(Number.isInteger(code) && { hookExitCode: code }),
        reason: failed ? "Uninstall hook exited with " + code + ". Package files were removed." : "" };
}
function confirmRemoval(job) {
    Object.assign(job, removalResult(job));
    saveJob(job);
    return job;
}
`;

export const JOB_COMMON = JOB_COMPLETION + INSTALL_RETRY + SERVER_MODULE_PATH + JOB_HUB_COMMIT + HOOK_RECEIPT_READERS + REMOVAL_RESULT + `
const installName = String($.params.name), jobId = String($.params.jobId);
const generation = String($.params.generation);
let owner = String($.params.owner);
const operation = String($.params.operation);
if (!${PACKAGE_NAME}.test(installName) || ${WINDOWS_DEVICE}.test(installName) || installName.endsWith(".") ||
    installName.toLowerCase() === "cgi-bin" || encodeURIComponent(installName).replace(/%../g, "x").length > ${MAX_INSTALL_NAME_LENGTH}) throw Error("Invalid install name");
if (![jobId, generation, owner].every(x => /^[a-f0-9-]{36}$/.test(x))) throw Error("Invalid job identity");
const jobPath = jobsDir + "/" + installName + ".json";
const jobDir = jobsDir + "/" + jobId;
const staging = "/work/public/.pkg-staging-" + installName + "-" + jobId;
const destination = "/work/public/" + installName;
const registry = registryDir + "/" + installName + ".json";
const assetDir = assetBase + "/" + installName;
const assetCleanupMarker = assetDir + "/." + jobId + ".tmp";
const removalMarker = destination + "/." + jobId + ".tmp";
function ownsRemovalMarker(job) {
    if (typeof job.removalNonce !== "string" || !job.removalNonce) return false;
    try { return fileJson(removalMarker) === job.removalNonce; }
    catch { return false; }
}
function regularInstallVersion(expectedName, manifest = fileJson(destination + "/package.json")) {
    if (!manifest || manifest.name !== expectedName || Object.prototype.hasOwnProperty.call(manifest, "neoExtensions") ||
        !manifest.scripts || !Object.prototype.hasOwnProperty.call(manifest.scripts, "install") ||
        typeof manifest.version !== "string") return null;
    return manifest.version;
}
function matchesRegularRetry(version, record = retryRecord(installName), manifest) {
    if (!record || record.version !== version) return false;
    const expected = record.unnamed === true ? undefined : installName;
    return regularInstallVersion(expected, manifest) === version;
}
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
function pendingMergedUpdate(job) {
    return job.action === "update" && job.outcome !== "succeeded" && job.merge?.previous &&
        (job.stage === "merge-copied" || ${JSON.stringify([...dependencyStages, 'running-dependencies', 'running-cgi-dependencies'])}.includes(job.stage));
}
function saveJob(job) {
    // The hook runner syncs the successful target with its completed stage.
    // A lost verification reply must not leave a second install to dispatch.
    if (pendingMergedUpdate(job) && job.hookExitCode === 0 && job.stage === "completed-" + operation) {
        const suffix = operation === "dependencies" ? "" : "/cgi-bin";
        job.completedDependencyTargets = [...new Set([...(job.completedDependencyTargets || []), suffix])];
    }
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
    if (reset && job.action === "uninstall" && ownsRemovalMarker(job)) removePath(removalMarker, false);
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
    ensureHubCommit(job);
    if (job.action === "uninstall" && job.stage !== "admitted") {
        confirmRemoval(job);
        if (Number.isInteger(job.hookExitCode)) { hook = "uninstall"; exitCode = job.hookExitCode; }
    }
    // A modern success (including a ZIP installation) must never serve as
    // evidence of an older installation that predates Hub identity records.
    const done = { installName, jobId, generation, owner, kind: job.action, stage: job.stage, outcome: job.outcome, identityVersion: 1,
        reason: job.reason, gone: job.gone, hook, exitCode, recoveryFrom: job.recoveryFrom, previousOwners: job.previousOwners, completedAt: new Date().toISOString() };
    validateCompletion(done, installName, jobId, generation, owner, job.action);
    checkHookResult(done.outcome, job.hookExitCode, exitCode);
    if ((job.outcome === "succeeded" && ["install", "update"].includes(job.action)) || job.stage === "uninstall-confirmed") {
        let retry;
        try { retry = retryRecord(installName); } catch { /* Leave unrelated or malformed files alone. */ }
        if (retry) removePath(retryPath(installName), false);
    }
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

// Only a matching terminal server response can tell the caller where execution
// stopped. Transport errors and missing markers never carry a safe restart point.
export class JobStepFailure extends Error {
    constructor(message: string, readonly operation: string, readonly stage?: string) {
        super(message);
    }
}

// A guard is held only inside one server invocation. It closes the gap between
// checking ownership and mutating disk, including when two recovery tabs race.
export async function jobRequest<T>(id: JobIdentity, operation: string, code: string, params: Record<string, string> = {}, mode: 'owned' | 'admit' | { completed: string; observe?: string; inspectPending?: string } = 'owned'): Promise<T> {
    const session = id.session ?? packageSession();
    if (!isPackageName(id.installName)) throw new Error('Invalid install name.');
    const body = SERVER_FS + JOB_COMMON + `
${typeof mode === 'object' ? `
function consume(done) { ${mode.completed} }
function completed() { return completionFor(installName, jobId, generation, owner, String($.params.expectedKind || ""), observerOwner); }
function finishOrExecute(execute) {
    const done = completed();
    if (done && (!remainingJournal(done) || done.owner !== owner)) return consume(done);
    ${mode.inspectPending ? `
    // A read-only progress check must leave the guard free for the next
    // write or SHELL dispatch. Receipt checks and recovery still take it.
    if (!done) {
        let job;
        try { job = owned(); } catch { /* Re-read under the guard if the journal moved. */ }
        if (job && ((job.outcome === "active" &&
                ["admitted", "unpublished", "fetching-release", "extracting", "release-ready", "merging", "merge-copied"].includes(job.stage)) ||
            (job.outcome === "pending_verification" && /^ready-[a-z-]+$/.test(job.stage) &&
                !statPath(jobDir + "/" + job.stage.slice(6) + ".json")))) {
            ${mode.inspectPending}
        }
    }
    ` : ''}
    return underInstallGuard(function() {
        const saved = completed();
        if (!saved) return execute();
        const value = consume(saved);
        if (remainingJournal(saved) && saved.owner === owner) clearCompletedJournal();
        return value;
    });
}
` : ''}
let result, activeJob, entered = false;
try {
    ensureDir(jobsDir);
    const execute = function() {
        entered = true;
        ${mode === 'admit' ? '' : 'const job = fileJson(jobPath);'}
        ${typeof mode === 'object' && mode.observe ? `if (observerOwner(job, job.action) !== owner) { ${mode.observe} }` : ''}
        ${mode === 'admit' ? '' : 'activeJob = owned(job);'}
        ${code}
    };
    result = { ok: true, value: ${typeof mode === 'object' ? 'finishOrExecute' : 'underInstallGuard'}(execute) };
} catch (e) { result = { ok: false, reason: String(e.message || e), entered, stage: activeJob?.stage }; }
$.yield(JSON.stringify({ marker: "neo.job.v1", jobId, generation, operation, result }));
`;
    const request = { ...params, name: id.installName, jobId: id.jobId, generation: id.generation, owner: id.owner, operation, expectedKind: id.action ?? '' };
    for (let attempt = 0; ; attempt++) {
        assertPackageSession(session);
        const response = await runScript(body, request, session);
        assertPackageSession(session);
        if (!response.ok) throw new UnverifiedJob(response.reason);
        let marker;
        try { marker = JSON.parse(response.log.split('\n').pop()!); } catch { /* partial TQL output */ }
        if (marker?.marker !== 'neo.job.v1' || marker.jobId !== id.jobId || marker.generation !== id.generation || marker.operation !== operation) {
            throw new UnverifiedJob('Job completion could not be verified.');
        }
        const result = marker.result;
        if (result?.ok === true) return result.value;
        if (result?.ok !== false || typeof result.reason !== 'string') throw new UnverifiedJob('Job completion could not be verified.');
        // Only retry contention proven to precede the operation. Never replay a
        // write, admit a second job, or retry a missing completion marker.
        if (mode !== 'admit' && result.entered === false && result.reason === 'Package is busy: ' + id.installName && attempt < 12) {
            await new Promise(resolve => setTimeout(resolve, Math.min(400, 25 * 2 ** attempt)));
            continue;
        }
        throw new JobStepFailure(result.reason, operation, result.entered === true ? result.stage : undefined);
    }
}

export function currentJob(ctx: LifecycleContext): JobIdentity {
    if (!ctx.job || ctx.job.installName !== ctx.appName) throw new Error('Package operation requires job ownership.');
    return ctx.job;
}

// Bind a cleanup to the exact tree. Only this job's own marker is added
// between taking the snapshot and removing the directory.
export const ASSET_SNAPSHOT = `
function assetSnapshot() {
    function digest(path) {
        const stat = statPath(path);
        if (!stat) return null;
        if (stat.isFile()) return sha256(new Uint8Array(fs.readFileSync(path, "buffer")));
        if (!stat.isDirectory()) throw Error("Unexpected extension file: " + path);
        return children(path).sort().filter(name => path + "/" + name !== assetCleanupMarker)
            .map(name => [name, digest(path + "/" + name)]);
    }
    return sha256(require("buffer").Buffer.from(JSON.stringify(digest(assetDir)), "utf8"));
}
`;

// Only a registration present at admission may be withdrawn or retired.
// Keep the asset snapshot through withdrawal and the later package hooks.
export const REGISTERED_ASSETS = SERVER_REGISTRATION + `
function verifyAsset(url) {
    const identity = assetIdentity(url, assetDir);
    if (!identity) throw Error("Invalid registered asset URL");
    const path = "/work" + url, st = statPath(path);
    if (!st || !st.isFile() || !st.size || sha256(new Uint8Array(fs.readFileSync(path, "buffer"))) !== identity.hash)
        throw Error("Committed asset could not be verified: " + path);
}
function registeredUrls(record) {
    return [...new Set(Object.values(record.assets).concat(record.previousAssets))];
}
// Reject unknown leaves (including empty subdirectories) and links. The
// verified URL list also bounds what a later uninstall may actually unlink.
function verifyAssetTree(urls) {
    const files = new Set(urls.map(url => "/work" + url));
    const folders = new Set();
    for (const url of urls) {
        verifyAsset(url);
        for (let dir = parent("/work" + url); dir !== assetDir; dir = parent(dir)) folders.add(dir);
    }
    function visit(dir) {
        for (const name of children(dir)) {
            const path = dir + "/" + name;
            const st = statPath(path);
            if (st.isDirectory() && folders.has(path)) visit(path);
            else if (!st.isFile() || !files.has(path)) throw Error("Unverified extension asset: " + path);
        }
    }
    if (statPath(assetDir)) visit(assetDir);
}
`;

export const INSTALL_EXTENSION_STATE = SHA256_SCRIPT + ASSET_SNAPSHOT + REGISTERED_ASSETS + `
function extensionState() {
    if (!statPath(registry)) {
        if (String($.params.expectedKind) === "uninstall" && statPath(assetDir))
            return { owned: false, assets: assetSnapshot() };
        return null;
    }
    // Fingerprint even unrecognised files to detect a replacement, but never
    // let their presence grant permission to withdraw or delete anything.
    const bytes = fs.readFileSync(registry, "buffer");
    let record;
    try { record = JSON.parse(bytes.toString("utf8")); } catch { /* Not a registry file. */ }
    return { registration: sha256(new Uint8Array(bytes)), assets: assetSnapshot(), owned: isRegistration(record, assetDir) };
}
function checkedExtensionState(job) {
    const current = extensionState();
    if (current?.registration !== job.priorExtension?.registration || current?.assets !== job.priorExtension?.assets) {
        throw Error("Extension registration or assets changed during installation.");
    }
    if (job.action === "uninstall" && !current?.owned && (current || statPath(assetDir)))
        throw Error("Extension ownership could not be verified.");
    return current?.owned ? current : null;
}
// Publication may have written its own modules since checkedExtensionState.
// Only compare the registration itself across the journal sync.
function checkRegistration(expected) {
    const current = statPath(registry);
    if (!current && !expected) return;
    if (!expected || !current?.isFile() || sha256(new Uint8Array(fs.readFileSync(registry, "buffer"))) !== expected)
        throw Error("Registration changed");
}
`;

export async function beginJob(installName: string, action: JobAction, session = packageSession(), removalVersion?: string): Promise<JobIdentity> {
    const id = { installName, action, session, jobId: newJobId(), generation: newJobId(), owner: newJobId(), removalVersion };
    const inspectExtension = action === 'uninstall' || ((action === 'install' || action === 'update') && isInstallName(installName));
    const registered = await jobRequest<boolean>(id, 'admit', (inspectExtension ? INSTALL_EXTENSION_STATE : '') + `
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
            const priorExtension = ${inspectExtension ? 'extensionState()' : 'null'};
            atomicWrite(jobPath, jobDir + "/.admit.tmp", JSON.stringify({ installName, jobId, generation, owner, action: String($.params.action),
                removalVersion: $.params.removalVersion ? String($.params.removalVersion) : undefined,
                ${inspectExtension ? 'priorExtension,' : ''}
                stage: "admitted", outcome: "active", startedAt: now, updatedAt: now }));
            return !!priorExtension?.owned;
        } catch (error) {
            removePath(jobDir, true);
            throw error;
        }
    `, { action, ...(removalVersion && { removalVersion }) }, 'admit');
    return { ...id, registered };
}

export async function managedJob(ctx: LifecycleContext, action: JobAction, run: (ctx: LifecycleContext) => Promise<StepResult>): Promise<StepResult> {
    try {
        ctx.job = await beginJob(ctx.appName, action, ctx.session, ctx.removalVersion);
        return await runOwnedJob(ctx, run);
    } catch (error) {
        return jobFailure(ctx, error);
    }
}

function jobFailure(ctx: LifecycleContext, error: unknown): StepResult {
    // A lost admission response or unfinished journal cannot authorize a forced reinstall.
    const needsRecovery = error instanceof UnverifiedJob || !!ctx.job;
    return { ok: false, log: ctx.logs.join('\n'), reason: error instanceof Error ? error.message : String(error), ...(needsRecovery && { needsRecovery }) };
}

export async function runOwnedJob(ctx: LifecycleContext, run: (ctx: LifecycleContext) => Promise<StepResult>): Promise<StepResult> {
    try {
        const id = currentJob(ctx);
        let result: StepResult;
        try {
            result = await run(ctx);
        } catch (e) {
            if (e instanceof UnverifiedJob) throw e;
            result = { ok: false, reason: String(e instanceof Error ? e.message : e), log: ctx.logs.join('\n') };
        }
        const outcome = result.ok ? 'succeeded' : 'failed';
        type FinalResult = Pick<JobRecord, 'stage' | 'outcome' | 'reason'> & { needsRecovery?: boolean; hook?: string | null; exitCode?: number | null };
        const final = await jobRequest<FinalResult>(id, 'finish', HOOK_RECEIPT + `
            const pending = reason => ({ outcome: "failed", reason: String(reason), needsRecovery: true });
            try { ensureHubCommit(job); } catch (error) { return pending($.params.reason || error.message); }
            if (job.stage === "pending-asset-cleanup" || (pendingMergedUpdate(job) && String($.params.outcome) !== "succeeded"))
                return pending($.params.reason);
            if (job.action === "uninstall") {
                if (["assets-removed", "uninstall-confirmed"].includes(job.stage)) return completeJob(job);
                if (job.stage !== "admitted" || String($.params.reason) !== "services_running")
                    return pending($.params.reason || "Uninstall needs verification");
                job.outcome = "failed"; job.reason = "services_running";
                saveJob(job);
                return completeJob(job);
            }
            job.outcome = String($.params.outcome);
            job.reason = String($.params.reason);
            const hook = stagedHook(job);
            const exit = hook ? verifiedHookExit(job, hook) : null;
            if (hook && exit === null) throw Error("Missing verified pkg completion for " + hook);
            if (hook && exit !== 0) { job.outcome = "failed"; job.reason = hook + " exited with " + exit; }
            saveJob(job);
            return completeJob(job, hook, exit);
        `, { outcome, reason: result.ok ? '' : result.reason }, { completed: 'return done;' }).catch(async error => {
            if (!(error instanceof UnverifiedJob)) throw error;
            // The server may have committed the receipt and removed the journal before the reply was lost.
            // Only accept that same job's verified result. Never replay finish or any package step.
            return jobRequest<FinalResult>(id, 'verify-finish', 'throw Error("No completion recorded");', {}, { completed: 'return done;' })
                .catch(() => { throw error; });
        });
        if (final.outcome === 'succeeded') return { ok: true, log: result.log };
        let issue: PkgIssue | undefined;
        if (!result.ok && result.issue && !result.needsRecovery && !final.needsRecovery &&
            final.outcome === 'failed' && final.reason && final.reason === result.reason && id.action !== 'uninstall') {
            if (result.issue.kind !== 'exit-code') issue = result.issue;
            else if ((final.hook === 'start' || final.hook === 'stop' || final.hook === 'install') &&
                Number.isInteger(final.exitCode) && final.exitCode !== 0 && result.issue.exit === String(final.exitCode) &&
                final.reason === final.hook + ' exited with ' + final.exitCode) {
                const { exit, diagnostic } = result.issue;
                issue = { kind: 'command-failed', script: final.hook, detail: diagnostic
                    ? { reason: diagnostic } : { reason: 'exit code ' + exit, issue: { kind: 'exit-code', exit } } };
            }
        }
        return {
            ok: false, log: result.log, reason: final.reason || 'Job failed.',
            ...(issue && { issue }),
            ...(final.needsRecovery && { needsRecovery: true }),
            ...(id.action === 'uninstall' && final.stage === 'uninstall-confirmed' && { gone: true }),
        };
    } catch (error) {
        return jobFailure(ctx, error);
    }
}
