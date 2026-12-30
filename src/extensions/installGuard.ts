// Rename a populated private directory into the per-install slot. Unlike renaming
// ordinary files, this cannot replace a holder's non-empty directory. A unique
// marker prevents a late release from deleting the next holder's lock.
export const INSTALL_GUARD = `
function removeEmptyGuard(dir) {
    try { fs.rmdirSync(dir); }
    catch (e) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(e.code)) throw e; }
}
function releaseGuard(dir, marker) {
    try { fs.unlinkSync(dir + "/" + marker); }
    catch (e) { if (e.code === "ENOENT") return; throw e; }
    removeEmptyGuard(dir);
}
function reclaimDeadGuard(dir, self) {
    const busy = () => Error("Package is busy: " + installName);
    let names, holder;
    try {
        names = children(dir);
        if (!names.length) { removeEmptyGuard(dir); return; }
        if (names.length !== 1 || !/^owner-[a-f0-9-]{36}$/.test(names[0])) return;
        holder = fileJson(dir + "/" + names[0]);
    } catch {
        // The holder may have finished between the listing and the read. A
        // retry can take an empty slot but can never replace a populated one.
        return;
    }
    if (holder && holder.pid === self.pid) throw busy();
    // On hosts with process namespaces another server can be invisible to our
    // PID probe. Keep the marker when independent proof of exit is unavailable.
    if (self.platform !== "darwin" || !self.hostId || !self.hostname || !(self.bootTime > 0) ||
        !holder || holder.platform !== self.platform || holder.hostId !== self.hostId ||
        holder.hostname !== self.hostname || holder.bootTime !== self.bootTime ||
        !Number.isSafeInteger(holder.pid) || holder.pid <= 0) throw Error("Cannot verify the lock holder. Inspect " + dir + " with Neo stopped.");
    const result = require("process").kill(holder.pid, 0);
    const message = String(result && result.message);
    if (message !== "kill " + holder.pid + " with 0: os: process already finished" &&
        message !== "kill " + holder.pid + " with 0: no such process") throw busy();
    releaseGuard(dir, names[0]);
}
function underInstallGuard(execute) {
    const nonce = new (require("uuid").UUID)().newV4();
    const dir = jobsDir + "/." + installName.toLowerCase() + ".guard";
    const prepared = jobsDir + "/.claim-" + nonce, marker = "owner-" + nonce;
    const host = require("os").hostInfo();
    const runtime = require("process");
    const self = { hostId: host.hostId, hostname: host.hostname, bootTime: host.bootTime, pid: runtime.pid, platform: runtime.platform };
    fs.mkdirSync(prepared, { mode: 0o700 });
    try {
        const fd = fs.openSync(prepared + "/" + marker, "wx", 0o600);
        try { writeAndSync(fd, JSON.stringify(self)); } finally { fs.closeSync(fd); }
        try { fs.renameSync(prepared, dir); }
        catch (error) {
            if (!["EEXIST", "ENOTEMPTY"].includes(error.code) && !statPath(dir)) throw error;
            reclaimDeadGuard(dir, self);
            try { fs.renameSync(prepared, dir); }
            catch (retry) {
                if (["EEXIST", "ENOTEMPTY"].includes(retry.code) || statPath(dir)) throw Error("Package is busy: " + installName);
                throw retry;
            }
        }
        try { return execute(); } finally { releaseGuard(dir, marker); }
    } finally { if (fs.existsSync(prepared)) removePath(prepared, true); }
}
`;
