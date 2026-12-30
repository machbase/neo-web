import { ASSET_SNAPSHOT, currentJob, INSTALL_EXTENSION_STATE, jobRequest, REGISTERED_ASSETS, REMOVE_UNINSTALL_DIRECTORY, UnverifiedJob } from './jobs';
import { PACKAGE_IDENTITY } from './packageIdentity';
import { validateExtensions } from './publish';
import { SHA256_SCRIPT } from './sha256';
import { assertPackageSession } from './packageSession';
import { notifyRegistryChange } from './registryChanges';
import type { LifecycleContext } from '@/components/side/AppStore/pkgLifecycle/types';

// A login can change after jobRequest checks the response and before this
// caller resumes. Only the original session can publish a UI notification.
function notifyChange(ctx: LifecycleContext, change: Parameters<typeof notifyRegistryChange>[0]) {
    const { session, installName } = currentJob(ctx);
    if (session !== undefined) assertPackageSession(session);
    notifyRegistryChange(change, installName);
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

const PRUNE_ASSETS = `
function pruneAssets(assets, previousAssets) {
    const keep = new Set(Object.values(assets).concat(previousAssets));
    for (const url of job.pruneAssets || []) {
        if (keep.has(url) || !assetIdentity(url, assetDir)) continue;
        const file = "/work" + url;
        if (!statPath(file)) continue;
        verifyAsset(url);
        fs.unlinkSync(file);
        for (let dir = parent(file); dir !== assetDir && !children(dir).length; dir = parent(dir)) fs.rmdirSync(dir);
    }
}
`;

export const RESUME_PUBLICATION = SHA256_SCRIPT + REGISTERED_ASSETS + PRUNE_ASSETS + `
function resumePublication() {
    const record = fileJson(registry);
    if (!isRegistration(record, assetDir) || !record.published) throw Error("Invalid committed registry");
    if ((job.stage === "publishing" || job.registryHash !== undefined) && sha256(new Uint8Array(fs.readFileSync(registry, "buffer"))) !== job.registryHash)
        throw Error("Committed registry changed");
    for (const url of new Set(Object.values(record.assets).concat(record.previousAssets))) {
        verifyAsset(url);
    }
    pruneAssets(record.assets, record.previousAssets);
    job.stage = "published"; job.outcome = "succeeded"; saveJob(job);
}
`;

export const PUBLISH = INSTALL_EXTENSION_STATE + SOURCE_FILE + PRUNE_ASSETS + `
const paths = JSON.parse(String($.params.paths));
const verifiedState = checkedExtensionState(job);
if (!verifiedState && statPath(registry)) throw Error("Extension registration could not be verified.");
const previous = verifiedState ? fileJson(registry) : null;
const oldUrls = new Set(previous ? registeredUrls(previous) : []);
const previousAssets = previous ? [...new Set(Object.values(previous.assets))] : [];
const features = fileJson(jobDir + "/declaration.json").features;
const assets = Object.create(null);
const created = [];
let swapped = false;
try {
    if (!Array.isArray(paths) || !paths.every(safeModulePath)) throw Error("Unsafe module path");
    // Only a withdrawn v1 record can be repaired from a fresh release. Verify
    // retained modules outside this release before touching any files.
    const replacements = [];
    const stems = new Set(paths.map(path => path.slice(2).replace(/\\.m?js$/, "")));
    for (const url of previousAssets) {
        if (!previous.published && stems.has(assetIdentity(url, assetDir)?.stem)) replacements.push(url);
        else verifyAsset(url);
    }
    // Preflight every destination before writing even the first module.
    const writes = new Map();
    for (const path of paths) {
        const source = sourceFile(path);
        if (!source) throw Error("Missing release module: " + path);
        const bytes = new Uint8Array(fs.readFileSync(source, "buffer"));
        if (!bytes.length) throw Error("Empty module: " + path);
        const stem = path.slice(2).replace(/\\.m?js$/, "");
        const target = assetDir + "/" + stem + "." + sha256(bytes) + ".mjs";
        const url = target.slice("/work".length);
        const existed = statPath(target);
        if (existed && (!existed.isFile() || !oldUrls.has(url))) throw Error("Unowned asset file: " + target);
        writes.set(target, { source, existed: !!existed });
        assets[path] = url;
    }
    const keep = new Set(Object.values(assets).concat(previousAssets));
    job.pruneAssets = [...oldUrls].filter(url => !keep.has(url));
    job.assetModules = paths;
    saveJob(job);
    for (const [target, { source, existed }] of writes) {
        const bytes = new Uint8Array(fs.readFileSync(source, "buffer"));
        if (sha256(bytes) !== assetIdentity(target.slice(5), assetDir).hash || !!statPath(target) !== existed)
            throw Error("Module changed during publication: " + target);
        atomicWrite(target, parent(target) + "/." + jobId + ".tmp", bytes);
        if (!existed) created.push(target);
    }
    // A changed hash writes a different target. The previous URL must still
    // verify, whether it was restored by this release or retained as-is.
    for (const url of replacements) verifyAsset(url);
    const payload = JSON.stringify({ apiVersion: 1, published: true, assets, previousAssets, features });
    job.registryHash = sha256(require("buffer").Buffer.from(payload, "utf8"));
    job.stage = "publishing"; saveJob(job);
    checkRegistration(verifiedState?.registration);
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
    const id = currentJob(ctx);
    if (id.registered === false) return false;
    const status = await jobRequest<'missing' | 'unpublished' | 'changed'>(id, 'unpublish', PACKAGE_IDENTITY + INSTALL_EXTENSION_STATE + `
        packageTarget(installName);
        if (!checkedExtensionState(job)) return "missing";
        const record = fileJson(registry);
        if (record.published === false) return "unpublished";
        record.published = false;
        const withdrawn = JSON.stringify(record);
        atomicWrite(registry, registryTemp, withdrawn);
        job.priorExtension.registration = sha256(require("buffer").Buffer.from(withdrawn, "utf8"));
        job.stage = "unpublished"; saveJob(job);
        return "changed";
    `).catch(error => {
        // A lost reply can follow a committed withdrawal. Never infer a successful publish.
        notifyChange(ctx, 'unpublish');
        throw error;
    });
    if (status === 'changed') notifyChange(ctx, 'unpublish');
    return status !== 'missing';
}

export async function deleteRegistration(ctx: LifecycleContext) {
    const changed = await jobRequest<boolean>(currentJob(ctx), 'delete-registration', PACKAGE_IDENTITY + INSTALL_EXTENSION_STATE + `
        if (job.action === "update" || job.action === "install") {
            const verifiedState = checkedExtensionState(job);
            if (!verifiedState) return false;
            job.withdrawnHash = verifiedState.registration;
            job.assetSnapshot = verifiedState.assets;
            job.stage = "pending-asset-cleanup"; job.outcome = "pending_verification"; saveJob(job);
            // Mark only the original directory. Removal takes this job's temp file
            // with it, even if the following journal write is interrupted.
            const assets = statPath(assetDir);
            if (assets) {
                if (!assets.isDirectory()) throw Error("Unexpected file type: " + assetDir);
                fs.closeSync(fs.openSync(assetCleanupMarker, "wx", 0o600));
            }
            checkRegistration(verifiedState.registration);
            return removePath(registry, false);
        }
        // Bind both the absence of a tree and the exact contents of a present
        // tree before removing the only record identifying its files.
        const verifiedState = checkedExtensionState(job);
        const urls = verifiedState ? registeredUrls(fileJson(registry)) : [];
        verifyAssetTree(urls);
        job.assetSnapshot = { exists: !!statPath(assetDir), digest: assetSnapshot(), urls };
        prepareRemoval(job);
        job.stage = "removing-registration"; saveJob(job);
        checkRegistration(verifiedState?.registration);
        const changed = verifiedState ? removePath(registry, false) : false;
        job.stage = "registration-removed"; saveJob(job);
        return changed;
    `).catch(error => {
        // A lost reply can follow a committed withdrawal. Never infer a successful publish.
        notifyChange(ctx, 'delete');
        throw error;
    });
    if (changed) notifyChange(ctx, 'delete');
    return changed;
}

export const CHECK_UPDATE_ASSETS = `
    const assets = statPath(assetDir);
    const marker = assets && assets.isDirectory() && statPath(assetCleanupMarker);
    if (assets && (!marker || !marker.isFile() || marker.size !== 0 || job.assetSnapshot !== assetSnapshot())) {
        throw Error("Extension assets changed. Check the directory before continuing: " + assetDir);
    }
`;

export const REMOVE_ASSETS = REMOVE_UNINSTALL_DIRECTORY + `
    if (statPath(registry)) throw Error("Package is still registered");
    if (job.action === "uninstall") {
        if (statPath(destination)) throw Error("Uninstall has remaining files");
        if (statPath(hubInstallPath(installName))) throw Error("Hub installation changed during uninstall.");
        if (job.assetSnapshot === undefined || job.stage === "removing-assets") {
            // Old journals lack a snapshot. An interrupted delete can only be
            // acknowledged if its directory is already absent.
            removeUninstallDirectory(job, assetDir, "assets");
        } else {
            const snapshot = job.assetSnapshot;
            function checkSnapshot() {
                if (snapshot.exists !== !!statPath(assetDir) || snapshot.digest !== assetSnapshot())
                    throw Error("Extension assets changed during uninstall.");
            }
            checkSnapshot();
            verifyAssetTree(snapshot.urls);
            job.stage = "removing-assets"; saveJob(job);
            // The journal sync can take time. Do not unlink even the first
            // file if the directory changed while that write was pending.
            checkSnapshot();
            if (snapshot.exists) {
                for (const url of snapshot.urls) {
                    verifyAsset(url);
                    removePath("/work" + url, false);
                    for (let dir = parent("/work" + url); dir !== assetDir && !children(dir).length; dir = parent(dir)) fs.rmdirSync(dir);
                }
                fs.rmdirSync(assetDir);
            }
            job.stage = "assets-removed"; saveJob(job);
        }
    } else {
        ${CHECK_UPDATE_ASSETS}
        removePath(assetDir, true);
        job.stage = "assets-removed";
        if (job.action === "update" || job.action === "install") job.outcome = "succeeded";
        saveJob(job);
    }
`;

export async function deleteAssets(ctx: LifecycleContext) {
    await jobRequest(currentJob(ctx), 'delete-assets', SHA256_SCRIPT + REGISTERED_ASSETS + ASSET_SNAPSHOT + REMOVE_ASSETS, {}, {
        completed: 'if (done.stage !== "assets-removed" || done.outcome !== "succeeded") throw Error("Unexpected asset cleanup outcome"); return;',
    });
}
