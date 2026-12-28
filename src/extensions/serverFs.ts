// The 8.9 fs.readdirSync shim calls entry.info() even in names-only mode.
// A concurrent sibling rename can therefore turn a healthy listing into ENOENT.
// Read the DirEntry name captured by ReadDir itself, without statting siblings.
const DIRECTORY_NAMES = `
function children(dir) {
    const entries = require("@jsh/fs").readDir(dir);
    return entries.map(entry => entry.name()).filter(n => n !== "." && n !== "..");
}
`;

// Shared by the authenticated TQL scripts and the private JSH hook runner.
export const SERVER_PATHS = `
${DIRECTORY_NAMES}
const fs = require("fs");
const jobsDir = "/work/.neo-extensions-jobs";
const registryDir = "/work/public/.neo-extensions";
const assetBase = "/work/public/.neo-extensions-assets";
function parent(path) { return path.slice(0, path.lastIndexOf("/")); }
function basename(path) { return path.slice(path.lastIndexOf("/") + 1); }

// JSH translates some filesystem errors to ENOENT. Only a successful listing
// of the real parent can prove absence. Check spelling even on APFS/Windows.
function statPath(path, allowLeafLink = false) {
    if (path === "/work") return fs.lstatSync(path);
    if (!path.startsWith("/work/") || path.split("/").some(s => s === "." || s === "..")) throw Error("Invalid work path");
    const dir = parent(path), name = basename(path);
    const ancestor = statPath(dir);
    if (ancestor === null) return null;
    if (!ancestor.isDirectory() || ancestor.isSymbolicLink()) throw Error("Unsafe directory: " + dir);
    const matches = children(dir).filter(n => n.toLowerCase() === name.toLowerCase());
    if (!matches.length) return null;
    if (matches.length !== 1 || matches[0] !== name) throw Error("Ambiguous path spelling: " + path);
    const stat = fs.lstatSync(path);
    if (stat.isSymbolicLink() && !allowLeafLink) throw Error("Symbolic link: " + path);
    return stat;
}
`;

export const SERVER_FS = SERVER_PATHS + `
function hubInstallPath(name) { return jobsDir + "/.hub/" + name + ".json"; }
function ensureDir(path) {
    const stat = statPath(path);
    if (stat) {
        if (!stat.isDirectory()) throw Error("Expected directory: " + path);
        return;
    }
    ensureDir(parent(path));
    fs.mkdirSync(path, { recursive: true, mode: path === jobsDir || path.startsWith(jobsDir + "/") ? 0o700 : 0o755 });
    if (!statPath(path).isDirectory()) throw Error("Cannot create directory: " + path);
}
function jobFileProblem(path, stat) {
    return stat && !stat.isFile() ? "Expected regular job file: " + path + (stat.isDirectory() ? " (directory)" : stat.isSymbolicLink() ? " (symbolic link)" : " (unexpected type)") : null;
}
function fileJson(path) {
    const st = statPath(path);
    if (!st || !st.isFile()) throw Error("Expected regular file: " + path);
    return JSON.parse(fs.readFileSync(path, "utf8"));
}
function removePath(path, directory) {
    const st = statPath(path);
    if (!st) return false;
    if (directory ? !st.isDirectory() : !st.isFile()) throw Error("Unexpected file type: " + path);
    if (directory) fs.rmSync(path, { recursive: true });
    else fs.unlinkSync(path);
    if (statPath(path)) throw Error("Removal incomplete: " + path);
    return true;
}
function writeAndSync(fd, data) {
    const bytes = typeof data === "string" ? require("buffer").Buffer.from(data, "utf8") : data;
    let pos = 0;
    while (pos < bytes.length) {
        const written = fs.writeSync(fd, bytes, pos, bytes.length - pos);
        if (!(written > 0)) throw Error("Short write");
        pos += written;
    }
    fs.fsyncSync(fd);
}
function atomicWrite(path, temp, data) {
    ensureDir(parent(path));
    statPath(path);
    const fd = fs.openSync(temp, "wx", path.startsWith(jobsDir + "/") ? 0o600 : 0o644);
    try {
        try {
            writeAndSync(fd, data);
        } finally { fs.closeSync(fd); }
        fs.renameSync(temp, path);
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
`;
