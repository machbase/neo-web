import { fetchPkgHubList } from '@/api/repository/appStore';
import { validateExtensions } from '@/extensions/publish';
import { currentJob, INSTALL_EXTENSION_STATE, jobRequest } from '@/extensions/jobs';
import { PACKAGE_IDENTITY } from '@/extensions/packageIdentity';
import { sameRelease } from '../pkgPlan';
import { installedVersionOf, matchesInstallName, readManifestResult, type ManifestResult } from './manifest';
import { HUB_CHECKOUT } from './releaseSource';
import type { LifecycleContext, PkgManifest } from './types';

// Older completions attest to a successful operation at this install name,
// but contain no repository, version or package digest. A success is only a
// candidate for comparison with the *installed* release, never write permission.
const LEGACY_HISTORY = PACKAGE_IDENTITY + INSTALL_EXTENSION_STATE + `
const migrated = migrationPath();
const modules = JSON.parse(String($.params.modules));
function sameJson(left, right) {
    if (left === right) return true;
    if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key =>
        Object.prototype.hasOwnProperty.call(right, key) && sameJson(left[key], right[key]));
}
function checkExtension(candidate, root) {
    if (!["update", "uninstall"].includes(job.action) || !checkedExtensionState(job)) return false;
    const record = fileJson(registry);
    if (record.published !== true || !sameJson(record.features, candidate.declaration?.features) ||
        !sameJson(Object.keys(record.assets).sort(), modules.slice().sort())) return false;
    verifyAssetTree(registeredUrls(record));
    if (root) for (const path of modules) {
        const identity = assetIdentity(record.assets[path], assetDir);
        for (const dir of [root, destination]) {
            const file = dir + "/" + path.slice(2);
            if (!statPath(file)?.isFile() || sha256(new Uint8Array(fs.readFileSync(file, "buffer"))) !== identity.hash)
                throw Error("Module differs from the installed Hub release: " + path);
        }
    }
    return true;
}
function legacyEvidence(root) {
    if (job.stage !== "admitted" || job.recoveryFrom || job.action !== String($.params.expectedKind) ||
        !["update", "uninstall", "start", "stop"].includes(job.action) ||
        hubInstall(installName) || statPath(migrated) ||
        statPath(retryPath(installName)) || statPath(destination + "/.git")) return null;
    const manifest = fileJson(destination + "/package.json");
    const candidate = legacyHubCandidate(installName, manifest);
    if (!candidate || candidate.digest !== String($.params.digest) || candidate.version !== String($.params.version) ||
        (job.removalVersion && candidate.version !== job.removalVersion)) return null;
    if (candidate.kind === "extension") {
        if (!checkExtension(candidate, root)) return null;
    } else if (statPath(registry) || statPath(assetDir)) return null;
    if (["start", "stop"].includes(job.action) &&
        (!manifest.scripts || !Object.prototype.hasOwnProperty.call(manifest.scripts, job.action))) return null;
    const dir = jobsDir + "/.completed/" + installName.toLowerCase();
    if (!statPath(dir)) return null;
    // This is the exact UUID format written by newJobId. Replaying a
    // completion has an expected owner, but a history scan has none.
    const isJobId = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
    const ids = new Set(), changes = new Set();
    let latest;
    for (const file of children(dir)) {
        if (!file.toLowerCase().endsWith(".json")) continue;
        const match = /^([a-f0-9-]{36})\\.([a-f0-9-]{36})\\.json$/.exec(file);
        if (!match || statPath(jobsDir + "/" + match[1], true)) return null;
        const path = dir + "/" + file;
        const done = fileJson(path);
        if (!done || ![done.jobId, done.generation, done.owner].every(isJobId) || typeof done.completedAt !== "string" ||
            new Date(done.completedAt).toISOString() !== done.completedAt) return null;
        validateCompletion(done, installName, match[1], match[2], done.owner, done.kind);
        if (ids.has(done.jobId)) return null;
        ids.add(done.jobId);
        // A failed preflight wrote nothing. Never search past removal,
        // a later merge, or an ambiguous ordering of directory changes.
        if (["start", "stop"].includes(done.kind) || (done.outcome === "failed" && done.stage === "admitted")) continue;
        if (changes.has(done.completedAt)) return null;
        changes.add(done.completedAt);
        if (!latest || latest.completedAt < done.completedAt) latest = done;
    }
    if (!latest || latest.identityVersion !== undefined || latest.outcome !== "succeeded" ||
        !["install", "update"].includes(latest.kind)) return null;
    if (candidate.kind === "extension") {
        // eb338642d wrote null hook pairs on normal finish. Recovery omitted
        // reason and sometimes both hook fields. Reject all other mixtures.
        const normal = (latest.reason === "" || latest.reason === undefined) && latest.hook === null && latest.exitCode === null;
        const recovered = latest.reason === undefined && latest.hook === undefined && latest.exitCode === undefined;
        return latest.stage === "published" && (normal || recovered) ? manifestDigest(latest) : null;
    }
    if (latest.reason !== "") return null;
    // Earlier updates finished with asset cleanup even for ordinary packages.
    const copied = (latest.stage === "merging" || (latest.kind === "update" && latest.stage === "assets-removed")) &&
        latest.hook === null && latest.exitCode === null;
    const ran = ["install", "start", "dependencies", "cgi-dependencies"].includes(latest.hook) &&
        latest.stage === "completed-" + latest.hook && latest.exitCode === 0;
    return copied || ran ? manifestDigest(latest) : null;
}
`;

// A previously verified installation and a candidate for verification must
// both match the build the user saw before requesting the command.
function hubTargetVersion(name: string, read: ManifestResult) {
    if (read.status === 'error') return read.legacyHub?.version;
    if (read.status === 'ok' && !matchesInstallName(name, read.manifest)) return installedVersionOf(read.manifest);
}

export async function readPackageTarget(ctx: LifecycleContext): Promise<ManifestResult> {
    const id = currentJob(ctx);
    const update = id.action === 'update';
    // An empty repository excludes Hub installs. An offline command without a
    // repository may still use the saved proof.
    const repo = ctx.source === 'local' ? '' : ctx.fullName || (update ? '' : undefined);
    const read = await readManifestResult(ctx.appName, id.session, update && ctx.retryPublication ? undefined : { checkTarget: true, repo });
    if (ctx.expectedVersion && !ctx.releaseManifest) {
        const installed = hubTargetVersion(ctx.appName, read);
        if (installed !== undefined && !sameRelease(ctx.expectedVersion, installed)) {
            return { status: 'error', reason: 'Installed package version changed.' };
        }
    }
    // Only a direct command can establish proof. Read the unmerged Hub list
    // so a local archive cannot supply the installed version.
    if (read.status !== 'error' || !read.legacyHub || ctx.retryPublication || ctx.dependency ||
        id.action === 'install' || repo === '') return read;

    const candidate = read.legacyHub;
    const { version, digest } = candidate;
    let modulePaths: string[] = [];
    if (candidate.kind === 'extension') {
        if (id.action !== 'update' && id.action !== 'uninstall') return read;
        const validated = await validateExtensions(candidate.declaration, {
            installName: ctx.appName,
            hasPackageFile: path => jobRequest<boolean>(id, 'check-installed-module', `
                const path = String($.params.path);
                return safeModulePath(path) && !!statPath(destination + "/" + path.slice(2))?.isFile();
            `, { path }),
        });
        modulePaths = validated.modulePaths;
    }
    const params = { version, digest, modules: JSON.stringify(modulePaths) };
    const history = await jobRequest<string | null>(id, 'legacy-hub-history', LEGACY_HISTORY + 'return legacyEvidence();', params);
    if (!history) return read;
    const rows = (await fetchPkgHubList()).filter(row => row.name === ctx.appName);
    if (rows.length !== 1 || !rows[0].github.full_name || (ctx.fullName && rows[0].github.full_name !== ctx.fullName)) return read;
    const tags = rows[0].versions?.filter(row => row.origin.from === 'hub' && sameRelease(row.origin.ref, version));
    if (tags?.length !== 1) return read;

    const manifest = await jobRequest<PkgManifest>(id, 'verify-legacy-hub', LEGACY_HISTORY + HUB_CHECKOUT + `
        const history = String($.params.history);
        if (legacyEvidence() !== history) throw Error("Installed package changed.");
        const root = jobDir + "/installed-release";
        const { manifest, checkout } = checkoutHub(root, "tag", String($.params.tag), true, modules.length > 0);
        if (modules.length) {
            if (!checkout) throw Error("Extension modules require a verified Git checkout");
            checkIndex(root + "/.git/index");
        }
        if (manifestDigest(manifest) !== String($.params.digest) || legacyEvidence(root) !== history)
            throw Error("Installed package does not match its Hub release.");
        const expectedHub = hubProof(manifest, fullName);
        atomicWrite(migrated, jobDir + "/.migration.tmp", JSON.stringify({ jobId, generation, historyDigest: history, expectedHub }));
        writeHub(expectedHub);
        return packageTarget(installName, fullName);
    `, { ...params, history, repo: rows[0].github.full_name, tag: tags[0].origin.ref });
    return { status: 'ok', manifest };
}
