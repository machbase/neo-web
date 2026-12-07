import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import { JOB_COMPLETION, type JobRecord } from './jobs';
import { packageSession, assertPackageSession } from './packageSession';
import { SERVER_FS } from './serverFs';
import { SHA256_SCRIPT } from './sha256';
import { isPackageName } from './types';

export interface CorruptJob {
    installName: string;
    corrupt: true;
    reason: string;
    fingerprint?: string;
    blocked?: true;
    session?: string;
}

export type DiscoveredJob = JobRecord | CorruptJob;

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

export async function discoverManagedPackages(): Promise<Map<string, DiscoveredJob | null>> {
    const session = packageSession();
    const response = await runScript(SERVER_FS + INSPECT_JOB + `
        const records = [];
        for (const dir of [registryDir, jobsDir]) {
            if (!statPath(dir)) continue;
            for (const filename of children(dir)) {
                if (!filename.endsWith(".json") || filename.startsWith(".")) continue;
                const name = filename.slice(0, -5), path = dir + "/" + filename;
                try {
                    if (dir === jobsDir) records.push({ name, job: inspectJob(name, path) });
                    else if (fs.lstatSync(path).isFile()) records.push({ name, job: null });
                } catch (error) {
                    if (error.code !== "ENOENT" || children(dir).includes(filename)) throw error;
                }
            }
        }
        $.yield(JSON.stringify({ marker: "managed-packages.v1", records }));
    `);
    assertPackageSession(session);
    if (!response.ok) throw Error(response.reason);
    const result = JSON.parse(response.log);
    if (result.marker !== 'managed-packages.v1' || !Array.isArray(result.records)) throw Error('Incomplete package discovery.');
    const packages = new Map<string, DiscoveredJob | null>();
    for (const { name, job } of result.records) {
        if (isPackageName(name)) packages.set(name, job ? { ...job, session } : packages.get(name) ?? null);
    }
    return packages;
}
