// Read-only checks are also needed outside the owned hook execution path.
export const HOOK_RECEIPT_READERS = `
function readHookReceipt(hook, expectedOwner = owner) {
    const path = jobDir + "/" + hook + ".json";
    if (!statPath(path)) return null;
    const receipt = fileJson(path);
    if (!receipt || receipt.jobId !== jobId || receipt.generation !== generation || receipt.owner !== expectedOwner ||
        receipt.hook !== hook || typeof receipt.completedAt !== "string" || (receipt.exitCode !== null && !Number.isInteger(receipt.exitCode))) {
        throw Error("Unverified pkg completion for " + hook);
    }
    return receipt;
}
function uninstallReceipt(job) {
    const receipt = readHookReceipt("uninstall", job.hookOwner || owner);
    const code = receipt?.exitCode ?? null;
    if (receipt?.dirAbsent !== undefined && typeof receipt.dirAbsent !== "boolean") throw Error("Unverified uninstall completion");
    if (receipt?.dirAbsent && statPath(destination)) throw Error("Package directory changed during uninstall.");
    if (Number.isInteger(job.hookExitCode) && code !== null && code !== job.hookExitCode) throw Error("Conflicting uninstall completion records");
    return { exitCode: Number.isInteger(job.hookExitCode) ? job.hookExitCode : code, dirAbsent: receipt?.dirAbsent };
}
`;

export const HOOK_RECEIPT = `
function stagedHook(job) {
    const match = /^(?:ready|running|completed)-(.+)$/.exec(job.stage);
    return match ? match[1] : null;
}
function hookReceipt(hook, expectedOwner) {
    return readHookReceipt(hook, expectedOwner)?.exitCode ?? null;
}
// The runner writes the receipt before the journal. Reconcile that gap under
// the same guard as verification, recovery and finish, before changing owner.
function syncDependencyProgress(job) {
    if (!pendingMergedUpdate(job) || job.stage === "merge-copied") return;
    const hook = stagedHook(job), expectedOwner = job.hookOwner || owner;
    const exit = hookReceipt(hook, expectedOwner);
    const targets = job.dependencyTargets, completed = job.completedDependencyTargets;
    const index = Array.isArray(targets) ? targets.indexOf(hook === "dependencies" ? "" : "/cgi-bin") : -1;
    const stage = "completed-" + hook;
    if (index < 0 || !Number.isInteger(exit) || (job.stage === stage && exit !== job.hookExitCode) ||
        (completed !== undefined && !Array.isArray(completed)) ||
        (operation.startsWith("verify-") && operation !== "verify-" + hook) ||
        (index > 0 && !completed?.includes("") && hookReceipt("dependencies", expectedOwner) !== 0))
        throw Error("Unverified dependency completion.");
    const done = targets.slice(0, index + Number(exit === 0));
    if (job.stage === stage && JSON.stringify(completed) === JSON.stringify(done)) return;
    job.stage = stage;
    job.hookExitCode = exit;
    job.completedDependencyTargets = done;
    if (exit !== 0) job.outcome = "failed";
    saveJob(job);
}
if (["verify-dependencies", "verify-cgi-dependencies", "recheck", "continue-update", "finish"].includes(operation))
    syncDependencyProgress(job);
// The install can succeed even if verification never reaches the browser
// or a later start fails. Its old reset record must not authorize a second run.
function retireInstallRetry(job, exit) {
    if (exit !== 0 || !job.installVersion || !["install", "update"].includes(job.action)) return;
    try {
        if (!matchesRegularRetry(job.installVersion)) return;
    } catch { return; } // Preserve ambiguous files and unrelated documents.
    removePath(retryPath(installName), false);
}
function verifiedHookExit(job, hook) {
    let exit = null;
    try {
        exit = hookReceipt(hook, job.hookOwner || owner);
        if (hook === "install") retireInstallRetry(job, exit);
        // Older multi-step jobs carried the previous hook's zero into the running
        // stage. Only a completed stage records the current hook's exit code.
        if (exit !== null && job.stage === "running-" + hook && job.hookExitCode === 0 &&
            (job.action === "update" || job.action === "install")) {
            job.stage = "completed-" + hook;
            job.hookExitCode = exit;
            saveJob(job);
        }
        if (exit !== null && job.action === hook && (hook === "start" || hook === "stop") && job.stage !== "completed-" + hook) {
            // A crash can leave the synced receipt one write ahead of the journal.
            job.stage = "completed-" + hook; saveJob(job);
        }
        return exit;
    } finally {
        if (exit === null && job.outcome !== "pending_verification") {
            job.outcome = "pending_verification"; saveJob(job);
        }
    }
}
`;
