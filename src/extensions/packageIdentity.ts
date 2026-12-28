import { SHA256_SCRIPT } from './sha256';

// Only installName is a path key. Hub releases can declare a different npm
// name. Keep proof of that exception private and independent of the bounded
// completion history. A registration or a catalog entry cannot grant it.
const HUB_PROOF = `
function hubInstall(name) {
    const path = hubInstallPath(name);
    if (!statPath(path)) return null;
    const record = fileJson(path);
    if (!record || record.installName !== name || typeof record.repo !== "string" || !record.repo ||
        typeof record.declared !== "string" || !record.declared || record.declared === name ||
        typeof record.digest !== "string" || !/^[a-f0-9]{64}$/.test(record.digest)) {
        throw Error("Invalid Hub installation record: " + path);
    }
    return record;
}
function manifestDigest(manifest) {
    ${SHA256_SCRIPT}
    return sha256(require("buffer").Buffer.from(JSON.stringify(manifest), "utf8"));
}
function hubProof(manifest, repo) {
    return { installName, repo, declared: manifest.name, digest: manifestDigest(manifest) };
}
function writeHub(proof) {
    atomicWrite(hubInstallPath(installName), jobDir + "/.hub.tmp", JSON.stringify(proof));
}
`;

// Only the originating job can resume the second write. A retired proof must
// never be resurrected by another command, or after removal has begun.
export const JOB_HUB_COMMIT = `
function ensureHubCommit(job, resumeMerge = false) {
    ${HUB_PROOF}
    // After dependency installation a resumed update must still match the
    // copied manifest and Hub record. Only merge-copied can finish the swap.
    const copied = job.stage === "merge-copied" || resumeMerge;
    let expected;
    if (copied) {
        if (job.action !== "update" || !job.merge) throw Error("Invalid copied release.");
        expected = job.merge.expectedHub;
    } else {
        if (job.stage !== "admitted") return;
        const path = migrationPath();
        if (!statPath(path)) return;
        const migration = fileJson(path);
        // Older {installName, history} markers only retire the old receipt.
        if (migration.jobId !== jobId || migration.generation !== generation) return;
        if (!/^[a-f0-9]{64}$/.test(migration.historyDigest)) throw Error("Invalid migration history.");
        expected = migration.expectedHub;
    }
    const current = hubInstall(installName);
    const manifest = fileJson(destination + "/package.json");
    if (!expected || !expected.repo || !manifest.name || manifest.name === installName ||
        manifestDigest(hubProof(manifest, expected.repo)) !== manifestDigest(expected)) throw Error("Installed package changed.");
    if (manifestDigest(current) === manifestDigest(expected)) return;
    if (copied ? !resumeMerge || job.stage !== "merge-copied" || !current || manifestDigest(current) !== job.merge.previousHub : current)
        throw Error("Hub installation changed during update.");
    writeHub(expected);
}
function migrationPath() { return jobsDir + "/.hub/.migrated/" + installName + ".json"; }
`;

export const PACKAGE_IDENTITY = HUB_PROOF + `
function legacyHubCandidate(name, manifest) {
    if (typeof manifest?.name !== "string" || !manifest.name.trim() || manifest.name === name ||
        typeof manifest.version !== "string" || !manifest.version.trim()) return undefined;
    const candidate = { version: manifest.version, digest: manifestDigest(manifest) };
    return Object.prototype.hasOwnProperty.call(manifest, "neoExtensions")
        ? { ...candidate, kind: "extension", declaration: manifest.neoExtensions }
        : { ...candidate, kind: "ordinary" };
}
// Read once for planning hooks and again under the guard before mutation.
// Only a legacy package can be cleaned up with a missing manifest.
function packageTarget(name, repo, record = hubInstall(name)) {
    const dir = "/work/public/" + name, path = dir + "/package.json";
    if (!statPath(path)) {
        if (record && statPath(dir)) throw Error("Missing Hub installation manifest.");
        return undefined;
    }
    const manifest = fileJson(path);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
        (record ? manifest.name !== record.declared || manifestDigest(manifest) !== record.digest ||
            (repo !== undefined && record.repo !== repo)
            : manifest.name !== undefined && manifest.name !== name)) {
        const error = Error("Package directory belongs to another package.");
        // This is still a refusal. A direct command can investigate an old
        // Hub installation under its job guard before using this directory.
        if (!record) error.legacyHub = legacyHubCandidate(name, manifest);
        throw error;
    }
    return manifest;
}
function removalHub(job) {
    const record = hubInstall(job.installName);
    if (job.removalHub === undefined ? record : !record || manifestDigest(record) !== job.removalHub)
        throw Error("Hub installation changed during uninstall.");
    return record;
}
function removalTarget(job) {
    const record = removalHub(job);
    if (record && (job.markerConfirmed !== true || !ownsRemovalMarker(job)))
        throw Error("Package directory changed during uninstall.");
    const manifest = packageTarget(job.installName, undefined, record);
    if (!manifest && !record && job.stage === "completed-uninstall") return;
    if (job.removalVersion && manifest?.version !== job.removalVersion) throw Error("Installed package version changed.");
    return manifest;
}
// Save the nonce before creating its marker. Recovery may confirm that same
// marker, but must never issue a fresh one on a replacement directory.
function prepareRemoval(job) {
    if (job.stage === "admitted") {
        const record = hubInstall(installName);
        const manifest = packageTarget(installName, undefined, record);
        if (job.removalVersion && manifest?.version !== job.removalVersion) throw Error("Installed package version changed.");
        if (!record) {
            job.removalPlan = "ordinary";
            return;
        }
        if (!manifest || statPath(removalMarker)) throw Error("Missing installation or uninstall marker already exists.");
        job.removalPlan = manifest.scripts && Object.prototype.hasOwnProperty.call(manifest.scripts, "uninstall") ? "hook" : "no-hook";
        job.removalHub = manifestDigest(record);
        job.removalNonce = String(new (require("uuid").UUID)().newV4());
        job.stage = "plan-saved";
        saveJob(job);
        const fd = fs.openSync(removalMarker, "wx", 0o600);
        try { writeAndSync(fd, JSON.stringify(job.removalNonce)); } finally { fs.closeSync(fd); }
    }
    if (job.stage !== "plan-saved" || !ownsRemovalMarker(job)) throw Error("Uninstall marker missing or changed.");
    job.markerConfirmed = true;
    removalTarget(job);
    saveJob(job);
}
`;
