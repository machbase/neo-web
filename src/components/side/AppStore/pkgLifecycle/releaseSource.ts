import { notifyExternalFolderChange } from '@/api/repository/fileWriteQueue';
import { SERVER_REGISTRATION } from '@/extensions/assets';
import { PACKAGE_IDENTITY } from '@/extensions/packageIdentity';
import { isExtensionDeclaration } from '@/extensions/types';
import { sameRelease } from '../pkgPlan';
import { hasScript, matchesRetryTarget } from './manifest';
import { stopForUpdate } from './steps/stopForUpdate';
import { SOURCE_NAMES } from './sourceNames';
import { currentJob, JobStepFailure, jobRequest, type JobIdentity } from '@/extensions/jobs';
import { SHA256_SCRIPT } from '@/extensions/sha256';
import { runPkgHook } from '@/extensions/pkgHook';
import type { LifecycleContext, PkgManifest, ReleaseOptions, StepResult } from './types';

export const MERGE_RELEASE = PACKAGE_IDENTITY + `
function beginRelease(stage) {
    // An idle regular package may continue after a verified, failed stop (#1587).
    // Its receipt stays in the job directory, but is not the new phase's exit.
    if (job.stage === "completed-stop") {
        delete job.hookExitCode;
        job.outcome = "active";
    }
    job.stage = stage;
    saveJob(job);
}
// Called only after the copy (or ZIP rename) returned successfully.
function recordReleaseCopy(manifest, repo) {
    if (repo && manifest.name !== undefined && manifest.name !== installName) {
        const expectedHub = hubProof(manifest, repo);
        if (job.action === "update" && job.merge) {
            job.merge.expectedHub = expectedHub;
            job.stage = "merge-copied";
            saveJob(job);
            ensureHubCommit(job, true);
        } else writeHub(expectedHub);
    } else if (hubInstall(installName)) {
        removePath(hubInstallPath(installName), false);
    }
    if (job.stage !== "merging" || !manifest.scripts || !Object.prototype.hasOwnProperty.call(manifest.scripts, "install") ||
        Object.prototype.hasOwnProperty.call(manifest, "neoExtensions") || typeof manifest.version !== "string") return;
    if (regularInstallVersion(installName) === manifest.version) {
        job.copiedReleaseVersion = manifest.version;
        saveJob(job);
    }
}
function mergeRelease(root, dest, force, allowInternalLinks, repo, deferMerge = false) {
    const present = statPath(dest);
    if (present && (!present.isDirectory() || (!force && children(dest).length))) throw Error("Destination already exists: " + dest);
    function copy(dir, target, keepExisting, ancestors, checkOnly) {
        if (!checkOnly) ensureDir(target);
        const names = children(dir);
        // A later write error must not advertise a completed version.
        const manifestIndex = dir === root ? names.indexOf("package.json") : -1;
        if (manifestIndex >= 0) {
            names.splice(manifestIndex, 1);
            names.push("package.json");
        }
        for (const name of names) {
            let from = dir + "/" + name;
            const to = target + "/" + name;
            const preserve = keepExisting || (force && dir === root && (name === "logs" || name === "conf"));
            let source = fs.lstatSync(from);
            if (source.isSymbolicLink()) {
                if (!allowInternalLinks) throw Error("Symbolic link in release: " + from);
                from = fs.realpathSync(from);
                if (!from.startsWith(root + "/") || ancestors.includes(from)) throw Error("Link escapes or cycles in release: " + from);
                source = fs.statSync(from);
            }
            const existing = statPath(to);
            if (source.isDirectory()) {
                if (existing && !existing.isDirectory()) throw Error("Expected directory: " + to);
                copy(from, to, preserve, ancestors.concat(from), checkOnly);
            } else {
                if (!source.isFile()) throw Error("Unexpected release file: " + from);
                if (existing && !existing.isFile()) throw Error("Expected file: " + to);
                if (!checkOnly && !(preserve && existing)) fs.writeFileSync(to, fs.readFileSync(from, "buffer"), "buffer");
            }
        }
    }
    // Detect case and file/directory conflicts across the whole existing tree
    // before touching it. The write pass still checks every destination.
    if (present && force) copy(root, dest, false, [root], true);
    const previous = hubInstall(installName);
    if (force) {
        const before = packageTarget(installName, repo || "", previous);
        if (previous && !before) throw Error("Missing Hub installation.");
        if (repo && before) {
            const staged = fileJson(root + "/package.json");
            if ((staged.name ?? installName) !== (before.name ?? installName)) throw Error("Hub package declaration changed.");
            if (previous && String($.params.sameBuild) === "1" && manifestDigest(staged) !== previous.digest)
                throw Error("Hub release changed since the previous attempt.");
        }
        if (deferMerge || job.stagedDigest) {
            if (!before) throw Error("Missing installed package.");
            const digest = manifestDigest([root, repo || "", before, fileJson(root + "/package.json")]);
            if (deferMerge) {
                job.stagedDigest = digest;
                beginRelease("release-ready");
                return;
            }
            if (digest !== job.stagedDigest) throw Error("Package changed during update.");
        }
    }
    if (previous && force && repo && job.action === "update") {
        const before = packageTarget(installName, repo, previous);
        job.merge = {
            previousHub: manifestDigest(previous),
            previous: {
                hadStop: !!before.scripts && Object.prototype.hasOwnProperty.call(before.scripts, "stop"),
                extension: !!job.priorExtension?.owned || Object.prototype.hasOwnProperty.call(before, "neoExtensions")
            }
        };
    }
    beginRelease("merging");
    try { copy(root, dest, false, [root], false); }
    catch (e) {
        if (!force && !present) removePath(dest, true);
        throw e;
    }
}
`;

// The installed tag and the replacement must use the same checkout, mirror
// and pinned-download rules. Checking an old manifest never stages a merge.
export const HUB_CHECKOUT = SOURCE_NAMES + `
const fullName = String($.params.repo);
function validRepo(name) {
    return /^[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+$/.test(name) && !name.includes("..") && !name.split("/").includes(".");
}
if (!validRepo(fullName)) throw Error("Invalid Hub repository");
const git = require("git"), semver = require("semver");
const env = require("process").env;
const base = (env.get("PKG_GITHUB_BASE_URL") || "https://github.com").replace(/\\/$/, "");
const url = base + "/" + fullName;
const http = require("@jsh/http");
const githubApi = "https://api.github.com";
const api = (env.get("PKG_GITHUB_API_URL") || env.get("PKG_MACHBASE_GITHUB_API_URL") || githubApi).replace(/\\/$/, "");
const repoApi = api + "/repos/" + fullName;
const githubRaw = "https://raw.githubusercontent.com";
const loopback = /^http:\\/\\/(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):[0-9]+(?:\\/|$)/i.test(base);
const mirror = api !== githubApi && base !== "https://github.com" && (base.startsWith("https://") || loopback);
const rawBase = mirror ? base + "/raw" : githubRaw;
function fetchFile(url, listing) {
    const request = http.NewRequest("GET", url);
    request.header.set("User-Agent", "neo-pkg");
    const response = http.NewClient().do(request);
    try {
        if (!response.ok) {
            const error = Error("Hub request failed: " + response.statusCode);
            error.statusCode = response.statusCode;
            throw error;
        }
        return listing ? response.json() : new Uint8Array(response.readAll());
    } finally { response.close(); }
}
function canonicalRepo(commit) {
    let canonical;
    for (const [link, prefixes, suffix] of [
        [commit.url, [api + "/repos/", githubApi + "/repos/"], "/commits/" + commit.sha],
        [commit.html_url, [base + "/", "https://github.com/"], "/commit/" + commit.sha],
    ]) {
        if (link == null) continue;
        const prefix = prefixes.find(p => typeof link === "string" && link.startsWith(p));
        const name = prefix && link.endsWith(suffix) && link.slice(prefix.length, -suffix.length);
        if (!name || !validRepo(name) || (canonical && canonical.toLowerCase() !== name.toLowerCase())) throw Error("Invalid Hub commit URL");
        canonical = name;
    }
    return canonical || fullName;
}
const validSha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
function checkDirectorySize(count, dir) {
    if (count >= 1000) throw Error("Hub directory reached the 1,000-entry limit: " + (dir || "/"));
}
// A complete recursive tree contains every file and directory, including its real Git mode.
function readTree(paths, dir, sha, recursive, ancestors = []) {
    if (ancestors.includes(sha)) throw Error("Cyclic Hub tree: " + dir);
    const tree = fetchFile(repoApi + "/git/trees/" + sha + (recursive ? "?recursive=1" : ""), true);
    if (!tree || tree.sha !== sha || !Array.isArray(tree.tree) || typeof tree.truncated !== "boolean") throw Error("Invalid pinned Hub tree");
    if (tree.truncated) {
        if (recursive) return readTree(paths, dir, sha, false);
        throw Error("Incomplete pinned Hub tree: " + (dir || "/"));
    }
    if (!recursive) checkDirectorySize(tree.tree.length, dir);
    for (const node of tree.tree) {
        if (!node || typeof node.path !== "string" || !validSha(node.sha)) throw Error("Invalid pinned Hub tree entry");
        const parts = node.path.split("/");
        if ((!recursive && parts.length !== 1) || parts.some(name => !name || name === "." || name === ".." || name.toLowerCase() === ".git" ||
            /[:*?"<>|]/.test(name) || name.includes(String.fromCharCode(92)) || name.includes(String.fromCharCode(0)))) throw Error("Invalid Hub file path");
        const path = dir ? dir + "/" + node.path : node.path;
        const subtree = node.type === "tree" && node.mode === "040000";
        if (!subtree && !(node.type === "blob" && ["100644", "100755"].includes(node.mode)))
            throw Error("Unsupported Hub tree entry (submodule or non-regular file): " + path);
        if (paths.has(path)) throw Error("Duplicate Hub tree entry: " + path);
        paths.set(path, subtree ? node.sha : null);
        if (subtree && !recursive) readTree(paths, path, node.sha, false, ancestors.concat(sha));
    }
}
function signedDirectory(dir, sha, paths, count) {
    const suffix = dir ? "/" + dir.split("/").map(encodeURIComponent).join("/") : "";
    const entries = fetchFile(repoApi + "/contents" + suffix + "?ref=" + sha, true);
    if (!Array.isArray(entries)) throw Error("Invalid Hub directory listing");
    checkDirectorySize(entries.length, dir);
    if (entries.length !== count) throw Error("Hub directory does not match pinned tree: " + dir);
    const files = new Map();
    for (const entry of entries) {
        const name = entry && entry.name, path = (dir ? dir + "/" : "") + name;
        if (typeof name !== "string" || name.includes("/") || entry.path !== path || !paths.has(path) || files.has(path) ||
            entry.type !== (paths.get(path) ? "dir" : "file") || entry.submodule_git_url || entry.target) throw Error("Invalid Hub directory entry: " + path);
        files.set(path, entry.download_url);
    }
    return files;
}
function pinnedDownload(link, repo, sha, parts) {
    const prefix = [rawBase + "/", githubRaw + "/"].find(p => typeof link === "string" && link.startsWith(p));
    const segments = prefix && link.slice(prefix.length).split("?")[0].split("/");
    if (!segments || link.includes("#") || segments.length !== parts.length + 3 || segments.slice(0, 2).join("/").toLowerCase() !== repo.toLowerCase() ||
        segments[2] !== sha || parts.some((name, i) => decodeURIComponent(segments[i + 3]) !== name)) throw Error("Invalid Hub download URL for " + parts.join("/"));
    return link;
}
function downloadTree(root, paths, repo, sha, manifestOnly) {
    checkSourceNames(paths.keys());
    const counts = new Map();
    for (const [path, subtree] of paths) {
        const dir = path.split("/").slice(0, -1).join("/");
        if (dir && !paths.get(dir)) throw Error("Missing Hub tree directory: " + dir);
        const count = (counts.get(dir) || 0) + 1;
        checkDirectorySize(count, dir);
        counts.set(dir, count);
        if (subtree && !manifestOnly) ensureDir(root + "/" + path);
    }
    const raw = rawBase + "/" + repo + "/" + sha + "/", listings = new Map();
    for (const [path, subtree] of paths) {
        if (subtree || (manifestOnly && path !== "package.json")) continue;
        const parts = path.split("/");
        let bytes;
        try { bytes = fetchFile(raw + parts.map(encodeURIComponent).join("/"), false); }
        catch (error) {
            // Some Hubs require a signed raw URL. Only these files need Contents metadata.
            if (![400, 401, 403, 404].includes(error.statusCode)) throw error;
            const dir = parts.slice(0, -1).join("/");
            if (!listings.has(dir)) listings.set(dir, signedDirectory(dir, sha, paths, counts.get(dir)));
            bytes = fetchFile(pinnedDownload(listings.get(dir).get(path), repo, sha, parts), false);
        }
        fs.writeFileSync(root + "/" + path, bytes, "buffer");
    }
}
function resolveRef() {
    const requested = String($.params.tag || "");
    if (requested) {
        const explicit = /^#(tag|branch)=(.+)$/.exec(requested);
        return explicit ? [explicit[1], explicit[2]] : ["tag", requested];
    }
    let refs;
    try { refs = git.listRemoteRefs(url); } catch (e) { refs = []; }
    const tags = refs.filter(r => r.isTag && r.shortName).map(r => r.shortName);
    const versions = tags.filter(t => typeof semver.valid === "function" && semver.valid(t)).sort((a, b) => semver.rcompare(a, b));
    if (tags.length) return ["tag", versions[0] || tags.sort().pop()];
    const head = refs.find(r => r.isHEAD && r.target && r.target.startsWith("refs/heads/"));
    const branches = refs.filter(r => r.isBranch).map(r => r.shortName).sort();
    if (head) return ["branch", head.target.slice(11)];
    if (branches.length) return ["branch", ["main", "master"].find(b => branches.includes(b)) || branches[0]];
    let releases;
    try { releases = fetchFile(repoApi + "/tags", true); } catch (e) { /* try repository metadata */ }
    if (releases && releases[0] && releases[0].name) return ["tag", releases[0].name];
    const repo = fetchFile(repoApi, true);
    if (repo && repo.default_branch) return ["branch", repo.default_branch];
    throw Error("Unable to resolve release of " + fullName);
}
function checkIndex(path) {
    const index = fs.readFileSync(path, "buffer");
    if (index.length < 32 || index.readUInt32BE(0) !== 0x44495243 || index.readUInt32BE(4) !== 2) throw Error("Unsupported Git index");
    let offset = 12;
    const paths = [];
    for (let n = index.readUInt32BE(8); n > 0; n--) {
        const start = offset + 62;
        if (start >= index.length - 20) throw Error("Truncated Git index entry");
        const mode = index.readUInt32BE(offset + 24) >>> 12;
        if (mode === 10) throw Error("Symbolic link in release index");
        let end = start;
        while (end < index.length - 20 && index[end] !== 0) end++;
        if (end >= index.length - 20) throw Error("Invalid Git index");
        paths.push(index.toString("utf8", start, end));
        offset += Math.ceil((end - offset + 1) / 8) * 8;
        if (offset > index.length - 20) throw Error("Truncated Git index padding");
    }
    checkSourceNames(paths);
}
function checkoutHub(root, refType, ref, manifestOnly = false, requireCheckout = false) {
    let checkout, headHash;
    try {
        checkout = git.cloneRepository(url, root, { ref, refType, depth: 1, singleBranch: refType !== "tag", removeGitDir: false });
    } catch (error) {
        if (requireCheckout || (manifestOnly && !/repository not found|404/i.test(String(error)))) throw error;
        removePath(root, true);
        ensureDir(root);
        const qualified = (refType === "tag" ? "refs/tags/" : "refs/heads/") + ref;
        const commit = fetchFile(repoApi + "/commits/" + encodeURIComponent(qualified), true);
        if (!commit || !validSha(commit.sha) || !commit.commit || !commit.commit.tree || !validSha(commit.commit.tree.sha))
            throw Error("Invalid Hub commit or tree SHA");
        const repo = canonicalRepo(commit), paths = new Map();
        readTree(paths, "", commit.commit.tree.sha, true);
        downloadTree(root, paths, repo, commit.sha, manifestOnly);
        headHash = commit.sha;
    }
    if (headHash === undefined) {
        if (!checkout || !validSha(checkout.headHash)) throw Error("Missing checkout hash");
        headHash = checkout.headHash;
    }
    const manifest = fileJson(root + "/package.json");
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw Error("Invalid release package.json");
    if (manifest.name !== undefined && (typeof manifest.name !== "string" || !manifest.name.trim())) throw Error("Invalid release package name");
    return { checkout, headHash, manifest };
}
`;

export const HUB_SOURCE = MERGE_RELEASE + `
beginRelease("fetching-release");
` + HUB_CHECKOUT + `
const [refType, ref] = resolveRef();
const root = jobDir + "/source";
const { checkout, headHash, manifest } = checkoutHub(root, refType, ref);
// Extension publication requires the Git checkout and its index.
if (!checkout && Object.prototype.hasOwnProperty.call(manifest, "neoExtensions")) throw Error("Extension releases require a verified Git checkout");
const extension = keepReleaseDeclaration(root, manifest, job);
if (extension) checkIndex(root + "/.git/index");
removePath(root + "/.git", true);
job.headHash = headHash;
const deferMerge = String($.params.deferMerge) === "1";
job.ref = ref;
const targets = [];
for (const suffix of ["", "/cgi-bin"]) {
    const path = root + suffix + "/package.json";
    if (!statPath(path)) continue;
    const pkg = fileJson(path);
    let deps = pkg.dependencies;
    const lock = root + suffix + "/package-lock.json";
    if ((!deps || typeof deps !== "object" || Array.isArray(deps)) && statPath(lock)) {
        const packages = fileJson(lock).packages;
        deps = packages && packages[""] && packages[""].dependencies;
    }
    if (deps && typeof deps === "object" && !Array.isArray(deps) &&
        Object.values(deps).some(value => typeof value === "string" && value.trim())) targets.push(suffix);
}
job.dependencyTargets = targets;
mergeRelease(root, destination, String($.params.force) === "1", !extension, fullName, deferMerge);
if (!deferMerge) recordReleaseCopy(manifest, fullName);
return { manifest, targets };
`;

// The download runs outside the install guard. Bind permission to the
// installed manifest and the precise registration or reset record we saw.
const RETRY_STATE = SHA256_SCRIPT + `
function readRetryState() {
    const manifest = fileJson(destination + "/package.json");
    if (statPath(registry)) return { manifest, registration: fileJson(registry) };
    return { manifest, retry: retryRecord(installName) };
}
function retryStateHash(state) {
    return sha256(require("buffer").Buffer.from(JSON.stringify(state), "utf8"));
}
`;

export async function checkPublicationRetry(ctx: LifecycleContext): Promise<StepResult> {
    const preVersion = ctx.manifest?.version;
    // Dependencies may have taken time. Recheck under this job's ownership before any hook or overwrite.
    if (!matchesRetryTarget(ctx.appName, ctx.manifest)) return { ok: false, log: ctx.logs.join('\n'), reason: 'Publication state changed.' };
    const retry = await jobRequest<{ regular: boolean; manifest: LifecycleContext['manifest'] } | null>(currentJob(ctx), 'check-publication', SERVER_REGISTRATION + RETRY_STATE + `
        const version = String($.params.version);
        const state = readRetryState();
        let retryable;
        if ("registration" in state) retryable = isWithdrawnRegistration(state.registration, assetDir);
        else if (String($.params.declared) === "1") retryable = !state.retry;
        else retryable = matchesRegularRetry(version, state.retry, state.manifest) && "regular";
        if (!retryable) return null;
        job.retryHash = retryStateHash(state);
        saveJob(job);
        return { regular: retryable === "regular", manifest: state.manifest };
    `, { declared: isExtensionDeclaration(ctx.manifest?.neoExtensions) ? '1' : '0', version: preVersion ?? '' });
    if (!retry || JSON.stringify(retry.manifest) !== JSON.stringify(ctx.manifest) || !preVersion || !ctx.tag || !sameRelease(preVersion, ctx.tag)) {
        return { ok: false, log: ctx.logs.join('\n'), reason: 'Publication state changed.' };
    }
    ctx.regularRetry = retry.regular;
    return { ok: true, log: ctx.logs.join('\n') };
}

const STAGED_RELEASE = `
if (!job.stagedDigest) throw Error("Missing staged release.");
const local = String($.params.local) === "1";
let root = jobDir + "/source";
if (local) {
    const roots = children(staging);
    if (roots.length !== 1) throw Error("Unexpected archive contents");
    root = staging + "/" + roots[0];
}
const manifest = fileJson(root + "/package.json");
const repo = local ? "" : String($.params.repo);
`;

const CHECK_RETRY = RETRY_STATE + `
const state = readRetryState();
if (!job.retryHash || job.retryHash !== retryStateHash(state)) throw Error("Publication state changed.");
if (manifest.version !== String($.params.version)) throw Error("Staged release changed");
// Check the staged copy again under the guard, both before stop and at merge.
const installed = state.manifest;
if ((manifest.name !== undefined && manifest.name !== installName) ||
    Object.prototype.hasOwnProperty.call(installed, "neoExtensions") !== Object.prototype.hasOwnProperty.call(manifest, "neoExtensions") ||
    (job.sourceRoot && (root !== job.sourceRoot || JSON.stringify(manifest.neoExtensions) !== JSON.stringify(fileJson(jobDir + "/declaration.json"))))) {
    throw Error("Publication state changed.");
}
if (String($.params.regularRetry) === "1" &&
    (!matchesRegularRetry(String($.params.installed), state.retry, installed) ||
     regularInstallVersion(installed.name, manifest) !== manifest.version)) {
    throw Error("Publication state changed.");
}
`;

// Only a verified failure before beginRelease("merging") rules out destination writes.
async function copyRequest<T>(id: JobIdentity, operation: 'hub-release' | 'merge-release' | 'merge-retry', code: string, params: Record<string, string>) {
    let beforeCopy = false;
    try {
        return await jobRequest<T>(id, operation, code, params);
    } catch (error) {
        if (error instanceof JobStepFailure && error.operation === operation) {
            beforeCopy = operation === 'hub-release' ? error.stage === 'fetching-release'
                : error.stage === 'release-ready' || error.stage === 'unpublished' || error.stage === 'completed-stop';
        }
        throw error;
    } finally {
        if (!beforeCopy) notifyExternalFolderChange(`/public/${id.installName}`);
    }
}

// Reuse the staged tree. The second traversal and the copy share one install guard.
export async function mergeStagedRelease(ctx: LifecycleContext, beforeMerge?: ReleaseOptions['beforeMerge']): Promise<StepResult> {
    const id = currentJob(ctx);
    const params = {
        local: ctx.source === 'local' ? '1' : '0', repo: ctx.fullName, version: ctx.releaseManifest?.version ?? '',
        regularRetry: ctx.regularRetry ? '1' : '0', installed: ctx.manifest?.version ?? '',
    };
    const operation = ctx.retryPublication ? 'merge-retry' : 'merge-release';
    if (ctx.retryPublication) {
        if (!ctx.tag || typeof params.version !== 'string' || !sameRelease(params.version, ctx.tag)) {
            return { ok: false, reason: 'Release version changed.', log: ctx.logs.join('\n') };
        }
        if (!matchesRetryTarget(ctx.appName, ctx.releaseManifest)) {
            return { ok: false, reason: 'Publication state changed.', log: ctx.logs.join('\n') };
        }
        if (hasScript(ctx.manifest, 'stop')) {
            await jobRequest(id, 'check-before-stop', STAGED_RELEASE + CHECK_RETRY + 'return true;', params);
            const stop = await stopForUpdate(ctx, !ctx.regularRetry || !!id.registered);
            if (typeof stop !== 'string') return stop;
        }
    } else if (beforeMerge) {
        const failure = await beforeMerge();
        if (failure) return failure;
    }
    const check = ctx.retryPublication ? CHECK_RETRY : '';
    await copyRequest(id, operation, MERGE_RELEASE + STAGED_RELEASE + check + `
        mergeRelease(root, destination, true, !local && !Object.prototype.hasOwnProperty.call(manifest, "neoExtensions"), repo);
        recordReleaseCopy(manifest, repo);
    `, params);
    return { ok: true, log: ctx.logs.join('\n') };
}

export async function fetchHubRelease(ctx: LifecycleContext, { force, beforeMerge }: ReleaseOptions = {}): Promise<StepResult> {
    const id = currentJob(ctx);
    const deferMerge = force && (beforeMerge || ctx.retryPublication);
    ctx.onProgress?.('fetch release');
    const request = deferMerge ? jobRequest : copyRequest;
    const { manifest, targets } = await request<{ manifest: PkgManifest; targets: string[] }>(id, 'hub-release', HUB_SOURCE, {
        repo: ctx.fullName, tag: ctx.tag || '', force: force ? '1' : '',
        ...(deferMerge && { deferMerge: '1' }),
        ...(force && ctx.expectedVersion && ctx.tag && sameRelease(ctx.expectedVersion, ctx.tag) && { sameBuild: '1' }),
    });
    ctx.releaseManifest = manifest;
    if (deferMerge) {
        const merged = await mergeStagedRelease(ctx, beforeMerge);
        if (!merged.ok) return merged;
    }
    return installDependencies(ctx, targets);
}

export async function installDependencies(ctx: LifecycleContext, targets: string[], completed: string[] = []): Promise<StepResult> {
    ctx.onProgress?.('verify copy');
    for (const suffix of targets) {
        if (completed.includes(suffix)) continue;
        const result = await runPkgHook(ctx, suffix ? 'cgi-dependencies' : 'dependencies');
        if (!result.ok) return result;
    }
    return { ok: true, log: ctx.logs.join('\n') };
}
