import { currentJob, jobRequest, UnverifiedJob } from './jobs';
import { validateExtensions } from './publish';
import { SHA256_SCRIPT } from './sha256';
import { assertPackageSession } from './packageSession';
import { notifyRegistryChange } from './registryChanges';
import type { LifecycleContext } from '@/components/side/AppStore/pkgLifecycle/types';

// A login can change after jobRequest checks the response and before this
// caller resumes. Only the original session can publish a UI notification.
function notifyChange(ctx: LifecycleContext, change: Parameters<typeof notifyRegistryChange>[0]) {
    const { session } = currentJob(ctx);
    if (session !== undefined) assertPackageSession(session);
    notifyRegistryChange(change);
}

const SOURCE_FILE = `
function sourceFile(path) {
    if (typeof path !== "string" || !path.startsWith("./") || path.includes("..") ||
        !path.slice(2).split("/").every(s => /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(s))) throw Error("Invalid source path");
    const full = job.sourceRoot + "/" + path.slice(2);
    const st = statPath(full);
    return st && st.isFile() && st.size > 0 ? full : null;
}
`;

export async function preparePublication(ctx: LifecycleContext) {
    const release = ctx.releaseManifest;
    // A missing or unreadable installed manifest cannot authorize withdrawing assets.
    if (!release || !ctx.manifest) throw new Error('Missing verified package.json.');
    const declared = Object.prototype.hasOwnProperty.call(release, 'neoExtensions');
    if (declared !== Object.prototype.hasOwnProperty.call(ctx.manifest, 'neoExtensions') ||
        JSON.stringify(release.neoExtensions) !== JSON.stringify(ctx.manifest.neoExtensions)) throw new Error('Extension declaration differs from the release.');
    if (!declared) return undefined;
    const id = currentJob(ctx);
    return validateExtensions(release.neoExtensions, {
        installName: ctx.appName,
        hasPackageFile: path => jobRequest<boolean>(id, 'check-file', SOURCE_FILE + 'return !!sourceFile(String($.params.path));', { path }),
    });
}

const ASSET_PATHS = `
function assetIdentity(url) {
    const prefix = assetDir.slice(5) + "/";
    if (typeof url !== "string" || !url.startsWith(prefix)) return null;
    const match = /^(.+)\\.([a-f0-9]{64})\\.mjs$/.exec(url.slice(prefix.length));
    return match && safeModulePath("./" + match[1] + ".js") ? { stem: match[1], hash: match[2] } : null;
}
`;

const PRUNE_ASSETS = ASSET_PATHS + `
function verifyAsset(url) {
    const identity = assetIdentity(url);
    if (!identity) throw Error("Invalid registered asset URL");
    const path = "/work" + url, st = statPath(path);
    if (!st || !st.isFile() || !st.size || sha256(new Uint8Array(fs.readFileSync(path, "buffer"))) !== identity.hash)
        throw Error("Committed asset could not be verified: " + path);
}
function pruneAssets(assets, previousAssets) {
    const keep = new Set(Object.values(assets).concat(previousAssets));
    function prune(dir) {
        let removed = false;
        for (const name of children(dir)) {
            const file = dir + "/" + name, st = fs.lstatSync(file), url = file.slice(5);
            if (st.isSymbolicLink()) continue;
            if (st.isDirectory()) {
                if (prune(file) && !children(file).length) { fs.rmdirSync(file); removed = true; }
            } else if (st.isFile() && !keep.has(url)) {
                const identity = assetIdentity(url);
                if (identity && sha256(new Uint8Array(fs.readFileSync(file, "buffer"))) === identity.hash) {
                    fs.unlinkSync(file); removed = true;
                }
            }
        }
        return removed;
    }
    if (statPath(assetDir)) prune(assetDir);
}
`;

export const RESUME_PUBLICATION = SHA256_SCRIPT + PRUNE_ASSETS + `
function resumePublication() {
    const record = fileJson(registry);
    const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
    if (!object(record) || record.apiVersion !== 1 || record.published !== true || !object(record.features) ||
        !object(record.assets) || !Array.isArray(record.previousAssets)) throw Error("Invalid committed registry");
    if ((job.stage === "publishing" || job.registryHash !== undefined) && sha256(new Uint8Array(fs.readFileSync(registry, "buffer"))) !== job.registryHash)
        throw Error("Committed registry changed");
    for (const [path, url] of Object.entries(record.assets)) {
        const identity = assetIdentity(url);
        if (!safeModulePath(path) || !identity || identity.stem !== path.slice(2).replace(/\\.m?js$/, "")) throw Error("Invalid registered asset: " + path);
    }
    for (const url of new Set(Object.values(record.assets).concat(record.previousAssets))) {
        verifyAsset(url);
    }
    pruneAssets(record.assets, record.previousAssets);
    job.stage = "published"; job.outcome = "succeeded"; saveJob(job);
}
`;

export const PUBLISH = SHA256_SCRIPT + SOURCE_FILE + PRUNE_ASSETS + `
const paths = JSON.parse(String($.params.paths));
const previous = statPath(registry) ? fileJson(registry) : null;
const previousAssets = previous ? [...new Set(Object.values(previous.assets))] : [];
for (const url of previousAssets) verifyAsset(url);
const features = fileJson(jobDir + "/declaration.json").features;
const assets = Object.create(null);
const created = [];
let swapped = false;
try {
    if (!Array.isArray(paths) || !paths.every(safeModulePath)) throw Error("Unsafe module path");
    // Record all possible temp locations before the first asset write.
    job.assetModules = paths; saveJob(job);
    for (const path of paths) {
        const source = sourceFile(path);
        if (!source) throw Error("Missing release module: " + path);
        const bytes = new Uint8Array(fs.readFileSync(source, "buffer"));
        if (!bytes.length) throw Error("Empty module: " + path);
        const stem = path.slice(2).replace(/\\.m?js$/, "");
        const target = assetDir + "/" + stem + "." + sha256(bytes) + ".mjs";
        const existed = statPath(target);
        // Rewrite identical content atomically, also repairing a damaged old asset.
        atomicWrite(target, parent(target) + "/." + jobId + ".tmp", bytes);
        if (!existed) created.push(target);
        assets[path] = target.slice("/work".length);
    }
    const payload = JSON.stringify({ apiVersion: 1, published: true, assets, previousAssets, features });
    job.registryHash = sha256(require("buffer").Buffer.from(payload, "utf8"));
    job.stage = "publishing"; saveJob(job);
    atomicWrite(registry, registryTemp, payload);
    swapped = true;
    // The rename is the publication commit. Persist that fact separately so a
    // manual re-check can report an interrupted cleanup without re-publishing.
    job.stage = "registry-committed"; job.outcome = "pending_verification"; saveJob(job);
    pruneAssets(assets, previousAssets);
    job.stage = "published"; job.outcome = "succeeded"; saveJob(job);
} catch (error) {
    if (swapped) return { cleanupError: String(error) };
    throw error;
} finally {
    if (!swapped) for (const file of created) removePath(file, false);
}
`;

export async function publishAssets(ctx: LifecycleContext, paths: string[]) {
    const result = await jobRequest<{ cleanupError?: string } | undefined>(currentJob(ctx), 'publish', PUBLISH, { paths: JSON.stringify(paths) });
    notifyChange(ctx, 'publish');
    if (result?.cleanupError) {
        try {
            await jobRequest(currentJob(ctx), 'verify-publication', RESUME_PUBLICATION + 'resumePublication();', {}, {
                completed: 'if (done.stage !== "published" || done.outcome !== "succeeded") throw Error("Unexpected publication outcome"); return;',
            });
        } catch (error) {
            throw new UnverifiedJob('Published. Asset cleanup needs verification: ' + error);
        }
    }
}

export async function unpublish(ctx: LifecycleContext) {
    const status = await jobRequest<'missing' | 'unpublished' | 'changed'>(currentJob(ctx), 'unpublish', `
        if (!statPath(registry)) return "missing";
        const record = fileJson(registry);
        if (record.published === false) return "unpublished";
        record.published = false;
        atomicWrite(registry, registryTemp, JSON.stringify(record));
        job.stage = "unpublished"; saveJob(job);
        return "changed";
    `);
    if (status === 'changed') notifyChange(ctx, 'unpublish');
    return status !== 'missing';
}

export async function deleteRegistration(ctx: LifecycleContext) {
    const changed = await jobRequest<boolean>(currentJob(ctx), 'delete-registration', SHA256_SCRIPT + `
        if (job.action === "update") {
            const st = statPath(registry);
            if (st && !st.isFile()) throw Error("Expected regular file: " + registry);
            job.withdrawnHash = st && sha256(new Uint8Array(fs.readFileSync(registry, "buffer")));
            job.stage = "pending-asset-cleanup"; job.outcome = "pending_verification"; saveJob(job);
            return removePath(registry, false);
        }
        const changed = removePath(registry, false);
        job.stage = "registration-removed"; saveJob(job);
        return changed;
    `);
    if (changed) notifyChange(ctx, 'delete');
}

export const REMOVE_ASSETS = `
    if (statPath(registry)) throw Error("Package is still registered");
    removePath(assetDir, true);
    job.stage = "assets-removed";
    if (job.action === "update") job.outcome = "succeeded";
    saveJob(job);
`;

export async function deleteAssets(ctx: LifecycleContext) {
    await jobRequest(currentJob(ctx), 'delete-assets', REMOVE_ASSETS, {}, {
        completed: 'if (done.stage !== "assets-removed" || done.outcome !== "succeeded") throw Error("Unexpected asset cleanup outcome"); return;',
    });
}
