import { SOURCE_NAMES } from './sourceNames';
import { currentJob, jobRequest } from '@/extensions/jobs';
import { runPkgHook } from '@/extensions/pkgHook';
import type { LifecycleContext, PkgManifest, StepResult } from './types';

export const MERGE_RELEASE = `
function mergeRelease(root, dest, force, allowInternalLinks) {
    const present = statPath(dest);
    if (present && (!present.isDirectory() || (!force && children(dest).length))) throw Error("Destination already exists: " + dest);
    function copy(dir, target, keepExisting, ancestors) {
        ensureDir(target);
        for (const name of children(dir)) {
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
            if (source.isDirectory()) copy(from, to, preserve, ancestors.concat(from));
            else if (!source.isFile()) throw Error("Unexpected release file: " + from);
            else if (!preserve || !existing) {
                if (existing && !existing.isFile()) throw Error("Expected file: " + to);
                fs.writeFileSync(to, fs.readFileSync(from, "buffer"), "buffer");
            }
        }
    }
    try { copy(root, dest, false, [root]); }
    catch (e) {
        if (!force && !present) removePath(dest, true);
        throw e;
    }
}
`;

export const HUB_SOURCE = SOURCE_NAMES + MERGE_RELEASE + `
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
function downloadTree(root, paths, repo, sha) {
    checkSourceNames(paths.keys());
    const counts = new Map();
    for (const [path, subtree] of paths) {
        const dir = path.split("/").slice(0, -1).join("/");
        if (dir && !paths.get(dir)) throw Error("Missing Hub tree directory: " + dir);
        const count = (counts.get(dir) || 0) + 1;
        checkDirectorySize(count, dir);
        counts.set(dir, count);
        if (subtree) ensureDir(root + "/" + path);
    }
    const raw = rawBase + "/" + repo + "/" + sha + "/", listings = new Map();
    for (const [path, subtree] of paths) {
        if (subtree) continue;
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
const [refType, ref] = resolveRef();
const root = jobDir + "/source";
job.stage = "fetching-release"; saveJob(job);
let checkout;
try {
    checkout = git.cloneRepository(url, root, { ref, refType, depth: 1, singleBranch: refType !== "tag", removeGitDir: false });
    if (!checkout || !/^[a-f0-9]{40}$/.test(checkout.headHash)) throw Error("Missing checkout hash");
} catch (error) {
    if (!/repository not found|404/i.test(String(error))) throw error;
    removePath(root, true);
    ensureDir(root);
    const qualified = (refType === "tag" ? "refs/tags/" : "refs/heads/") + ref;
    const commit = fetchFile(repoApi + "/commits/" + encodeURIComponent(qualified), true);
    if (!commit || !validSha(commit.sha) || !commit.commit || !commit.commit.tree || !validSha(commit.commit.tree.sha))
        throw Error("Invalid Hub commit or tree SHA");
    const repo = canonicalRepo(commit), paths = new Map();
    readTree(paths, "", commit.commit.tree.sha, true);
    downloadTree(root, paths, repo, commit.sha);
    job.headHash = commit.sha;
}
const manifest = fileJson(root + "/package.json");
if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw Error("Invalid release package.json");
// Extension publication requires the Git checkout and its index.
if (!checkout && Object.prototype.hasOwnProperty.call(manifest, "neoExtensions")) throw Error("Extension releases require a verified Git checkout");
const extension = keepReleaseDeclaration(root, manifest, job);
if (extension) checkIndex(root + "/.git/index");
removePath(root + "/.git", true);
if (checkout) job.headHash = checkout.headHash;
job.ref = ref; job.stage = "merging"; saveJob(job);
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
mergeRelease(root, destination, String($.params.force) === "1", !extension);
return { manifest, targets };
`;

export async function fetchHubRelease(ctx: LifecycleContext, force: boolean): Promise<StepResult> {
    const id = currentJob(ctx);
    ctx.onProgress?.('fetch release');
    const { manifest, targets } = await jobRequest<{ manifest: PkgManifest; targets: string[] }>(id, 'hub-release', HUB_SOURCE, {
        repo: ctx.fullName, tag: ctx.tag || '', force: force ? '1' : '',
    });
    ctx.onProgress?.('verify copy');
    ctx.releaseManifest = manifest;
    for (const suffix of targets) {
        const result = await runPkgHook(ctx, suffix ? 'cgi-dependencies' : 'dependencies');
        if (!result.ok) return result;
    }
    return { ok: true, log: ctx.logs.join('\n') };
}
