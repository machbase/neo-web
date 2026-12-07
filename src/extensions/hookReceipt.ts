export const HOOK_RECEIPT = `
function stagedHook(job) {
    const match = /^(?:ready|running|completed)-(.+)$/.exec(job.stage);
    return match ? match[1] : null;
}
function hookReceipt(hook, expectedOwner = owner) {
    const path = jobDir + "/" + hook + ".json";
    if (!statPath(path)) return null;
    const receipt = fileJson(path);
    if (!receipt || receipt.jobId !== jobId || receipt.generation !== generation || receipt.owner !== expectedOwner ||
        receipt.hook !== hook || typeof receipt.completedAt !== "string" || (receipt.exitCode !== null && !Number.isInteger(receipt.exitCode))) {
        throw Error("Unverified pkg completion for " + hook);
    }
    return receipt.exitCode;
}
function verifiedHookExit(job, hook) {
    let exit = null;
    try {
        exit = hookReceipt(hook, job.hookOwner || owner);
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
function uninstallExit(job) {
    const code = hookReceipt("uninstall", job.hookOwner || owner);
    if (!Number.isInteger(job.hookExitCode)) return code;
    if (code !== null && code !== job.hookExitCode) throw Error("Conflicting uninstall completion records");
    return job.hookExitCode;
}
`;
