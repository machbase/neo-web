import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import { SERVER_MODULE_PATH, SERVER_REGISTRATION } from './assets';
import { INSTALL_RETRY, JOB_COMPLETION } from './jobs';
import { packageSession, assertPackageSession } from './packageSession';
import { PACKAGE_IDENTITY } from './packageIdentity';
import { SERVER_FS } from './serverFs';
import { SHA256_SCRIPT } from './sha256';
import { isPackageName } from './types';

import type { DiscoveredJob } from './jobTypes';
export type { CorruptJob, DiscoveredJob } from './jobTypes';

export const INSPECT_JOB = SHA256_SCRIPT + JOB_COMPLETION + `
function inspectJob(name, path) {
    const reason = jobFileProblem(path, statPath(path, true));
    if (reason) return { installName: name, corrupt: true, blocked: true, reason };
    // Reading must succeed before corruption can authorize removing this exact file.
    const bytes = fs.readFileSync(path, "buffer");
    const corrupt = reason => ({ installName: name, corrupt: true, reason, fingerprint: sha256(new Uint8Array(bytes)) });
    let job;
    try {
        job = JSON.parse(bytes.toString("utf8"));
        const validId = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
        if (!job || job.installName !== name || ![job.jobId, job.owner, job.generation].every(validId) ||
            !["install","update","uninstall","start","stop"].includes(job.action) || typeof job.stage !== "string" ||
            !["active","succeeded","failed","pending_verification"].includes(job.outcome)) throw Error("Invalid job record");
    } catch (error) { return corrupt(String(error)); }
    const directory = jobsDir + "/" + job.jobId;
    const stat = statPath(directory);
    if (stat && !stat.isDirectory()) return corrupt("Invalid job ownership directory");
    const owners = stat ? children(directory).filter(n => /^owner-[a-f0-9-]{36}$/.test(n)) : [];
    try {
        const done = completionFor(name, job.jobId, job.generation, job.owner, job.action);
        if (done) {
            checkJournalResult(done, job);
            if (!owners.length) return job;
        }
    } catch (error) {
        const path = completionPathFor(name, job.jobId, job.generation);
        return { installName: name, corrupt: true, blocked: true, reason: path + ": " + String(error) };
    }
    if (!stat) return corrupt("Missing job ownership directory");
    if (owners.length !== 1) return corrupt("Incomplete job ownership");
    job.owner = owners[0].slice(6);
    return job;
}
`;

export type ManagedPackages = Map<string, DiscoveredJob | null> & {
    hubInstalls?: Map<string, { name: string; version?: string }>;
    unpublished?: Set<string>;
    retryVersions?: Map<string, { version: string; unnamed: boolean }>;
    // Includes unreadable entries, directories and case variants. Absent on a failed scan.
    registryNames?: Set<string>;
};

export async function discoverManagedPackages(): Promise<ManagedPackages> {
    const session = packageSession();
    const response = await runScript(SERVER_FS + INSPECT_JOB + INSTALL_RETRY + PACKAGE_IDENTITY + SERVER_MODULE_PATH + SERVER_REGISTRATION + `
        const records = [], registryNames = [], retries = [], hubInstalls = [];
        const hubDir = jobsDir + "/.hub";
        if (statPath(hubDir)) for (const file of children(hubDir)) {
            if (!file.endsWith(".json") || file.startsWith(".")) continue;
            const name = file.slice(0, -5);
            try {
                const record = hubInstall(name);
                const manifest = record && packageTarget(name, undefined, record);
                if (manifest) hubInstalls.push({ installName: name, name: manifest.name, version: manifest.version });
            } catch { /* An unreadable or replaced tree cannot claim a Hub name. */ }
        }
        for (const dir of [registryDir, jobsDir]) {
            if (!statPath(dir)) continue;
            for (const filename of children(dir)) {
                if (dir === registryDir && filename.toLowerCase().endsWith(".json")) registryNames.push(filename.slice(0, -5).toLowerCase());
                if (!filename.endsWith(".json") || filename.startsWith(".")) continue;
                const name = filename.slice(0, -5), path = dir + "/" + filename;
                try {
                    if (dir === jobsDir) records.push({ name, job: inspectJob(name, path) });
                    else if (fs.lstatSync(path).isFile()) {
                        let unpublished = false;
                        try { unpublished = isWithdrawnRegistration(fileJson(path), assetBase + "/" + name); }
                        catch { /* An unreadable registration cannot authorize a same-version retry. */ }
                        records.push({ name, job: null, unpublished });
                    }
                } catch (error) {
                    if (error.code === "ENOENT" && !children(dir).includes(filename)) continue;
                    // Isolate a bad entry. A directory listing failure still fails the entire probe.
                    records.push({ name, job: { installName: name, corrupt: true, blocked: true, reason: path + ": " + String(error) } });
                }
            }
        }
        const retryDir = jobsDir + "/.retry";
        let files = [];
        try { if (statPath(retryDir)) files = children(retryDir); } catch { /* No confirmed retries. */ }
        for (const file of files) {
            if (!file.endsWith(".json")) continue;
            const name = file.slice(0, -5);
            try {
                const retry = retryRecord(name);
                if (retry) retries.push({ name, version: retry.version, unnamed: retry.unnamed === true });
            } catch { /* An ambiguous entry never authorizes a retry. */ }
        }
        $.yield(JSON.stringify({ marker: "managed-packages.v1", records, registryNames, retries, hubInstalls }));
    `);
    assertPackageSession(session);
    if (!response.ok) throw Error(response.reason);
    const result = JSON.parse(response.log);
    if (result.marker !== 'managed-packages.v1' || !Array.isArray(result.records) || !Array.isArray(result.registryNames)) throw Error('Incomplete package discovery.');
    const packages: ManagedPackages = new Map();
    packages.registryNames = new Set(result.registryNames);
    for (const { installName, name, version } of result.hubInstalls ?? []) {
        if (!isPackageName(installName) || typeof name !== 'string' || !name) continue;
        (packages.hubInstalls ??= new Map()).set(installName, { name, version });
        packages.set(installName, null);
    }
    for (const { name, version, unnamed } of result.retries ?? []) {
        if (isPackageName(name) && typeof version === 'string' && version) (packages.retryVersions ??= new Map()).set(name, { version, unnamed: unnamed === true });
    }
    for (const { name, job, unpublished } of result.records) {
        if (!isPackageName(name)) continue;
        if (unpublished) (packages.unpublished ??= new Set()).add(name);
        packages.set(name, job ? { ...job, session } : packages.get(name) ?? null);
    }
    return packages;
}
