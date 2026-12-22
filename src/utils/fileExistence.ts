import { getFiles } from '@/api/repository/fileTree';
import { getFileList, postFileList } from '@/api/repository/api';
import { isBlockedFileResult, isCancelledFileResult } from '@/api/repository/fileWriteQueue';
import { getFileRequestFailureDetails, isSuccessfulFileWrite } from '@/utils/fileRequestResult';
import { extractionExtension } from '@/utils';
import { toDirPath } from '@/utils/filePath';

export type ExistingEntry = { name: string; isDir: boolean };

/**
 * Find an entry with the same name, compared case-INSENSITIVELY, and return the server's real name.
 * The server leaves name case to the file system: on macOS/Windows installs `A.sql` overwrites `a.sql`,
 * on Linux they are distinct. Comparing without case loses nothing on any of them (Linux only gets one
 * extra question) — issue-1544 r12. An exact match wins when both exist (Linux).
 */
export const findExistingEntry = (aChildren: { name: string; isDir?: boolean; type?: string; virtual?: boolean }[] | undefined | null, aName: string): ExistingEntry | null => {
    if (!Array.isArray(aChildren) || !aName) return null;
    const sKey = aName.toLowerCase();
    // r15: a virtual item (sample placeholder, not on disk) is not an existing entry — nothing there to overwrite
    const sReal = aChildren.filter((aChild) => !aChild?.virtual);
    const sHit =
        sReal.find((aChild) => aChild?.name === aName) ??
        sReal.find((aChild) => typeof aChild?.name === 'string' && aChild.name.toLowerCase() === sKey);
    if (!sHit) return null;
    return { name: sHit.name, isDir: !!sHit.isDir || sHit.type === 'dir' };
};

/**
 * Keep the folders and the files of `aType`, extension compared case-INSENSITIVELY (r19): `X.SQL`, `x.Sql`
 * and `x.sql` are all `.sql` files. Order is left as the server sent it.
 */
export const keepTypeEntries = <T extends { name: string; isDir?: boolean; type?: string }>(aChildren: T[] | undefined | null, aType: string): T[] => {
    if (!Array.isArray(aChildren)) return [];
    const sType = aType.replace(/^\./, '').toLowerCase();
    return aChildren.filter((aChild) => !!aChild?.isDir || aChild?.type === 'dir' || extractionExtension(aChild?.name ?? '') === sType);
};

/**
 * The listing of every type-filtered file dialog (save/select). The server `?filter=*.<type>` is
 * case-sensitive (measured: `*.sql` drops `X.SQL`), so a visible file was missing from the list and only
 * surfaced as an overwrite question at save time (r19). The folder is fetched WITHOUT the server filter and
 * narrowed here with keepTypeEntries; folders stay. The response keeps its shape (`data.children`).
 */
export const getTypedFileList = async (aType: string, aDir: string, canRead?: () => boolean): Promise<any> => {
    if (canRead && !canRead()) return undefined;
    const sRes: any = await (canRead
        ? getFileList('', aDir, '', {canRetryFileRequest: canRead})
        : getFileList('', aDir, ''));
    if (!sRes?.data || !Array.isArray(sRes.data.children)) return sRes;
    return { ...sRes, data: { ...sRes.data, children: keepTypeEntries(sRes.data.children, aType) } };
};

export type FileConflict = { kind: 'folder' | 'file' | 'exists'; name: string };
export const folderConflict = (name: string) => ({
    status: 'folder' as const,
    reason: `A folder named '${name}' already exists.`,
    conflict: { kind: 'folder' as const, name },
});

export type TargetDir = { children: { name: string; isDir?: boolean; type?: string; virtual?: boolean }[]; missing: false } | { missing: true };
export type LocalFolderError = { kind: 'not-folder' | 'missing-folder' | 'missing-parent' | 'lookup-failed' | 'create-failed' | 'identify-folder-failed' | 'identify-file-failed'; path: string };
export type TargetDirResult = { ok: true; dir: TargetDir } | { ok: false; reason: string; local?: LocalFolderError };

/**
 * Read the folder a new entry will be written into — the one lookup behind every save/create/clone check.
 * Re-queried from the server WITHOUT a filter (the server `?filter=` is case-sensitive, so `X.DSH` never shows in
 * a `*.dsh` listing).
 * - 404              → `{ ok:true, dir:{ missing:true } }` — the caller decides: a clone POST creates the missing
 *                      folders (measured, L1), a file/folder POST does not
 * - a file, not a folder (`GET /f.sql/` answers the file's content with 200 — measured) → error
 * - any other failure → error with the server's reason
 */
export const readTargetDir = async (aDir: string, canObserve?: () => boolean): Promise<TargetDirResult> => {
    if (canObserve && !canObserve()) return {ok: false, reason: 'File lookup cancelled.'};
    const sDir = toDirPath(aDir);
    const sRes: any = await (canObserve
        ? getFiles(sDir, {canRetryFileRequest: canObserve})
        : getFiles(sDir));
    if (canObserve && !canObserve()) return {ok: false, reason: 'File lookup cancelled.'};
    if (sRes && typeof sRes === 'object' && sRes.status === 404) return { ok: true, dir: { missing: true } };
    const sFailure = getFileRequestFailureDetails(sRes, 'Failed to read the target folder.');
    if (sFailure) return { ok: false, reason: sFailure.reason, ...(sFailure.fallbackUsed ? { local: { kind: 'lookup-failed' as const, path: sDir } } : {}) };
    if (!sRes?.data?.isDir) return { ok: false, reason: `'${sDir}' is not a folder.`, local: { kind: 'not-folder', path: sDir } };
    return { ok: true, dir: { missing: false, children: Array.isArray(sRes.data.children) ? sRes.data.children : [] } };
};

/**
 * Make sure every level of a folder path exists, for app-owned paths the user did not pick (a mkdir POST does not
 * create intermediate folders, measured). Each level is judged by looking it up, never by the server's error text,
 * which differs by OS (#1572): an existing folder gets no POST, a same-name file or a failed lookup stops with the
 * reason. A failed mkdir is looked up once more, because another save may have just created the same folder.
 */
export const ensureFolderPath = async (aDir: string, canWrite?: () => boolean): Promise<{ ok: true } | { ok: false; reason: string; local?: LocalFolderError; unconfirmed?: boolean; cancelled?: boolean }> => {
    let sParent = '/';
    for (const sName of aDir.split('/').filter(Boolean)) {
        const sPath = sParent === '/' ? `/${sName}` : `${sParent}/${sName}`;
        const sDir = await readTargetDir(sPath, canWrite);
        if (!sDir.ok) return { ok: false, reason: sDir.reason, ...(sDir.local ? { local: sDir.local } : {}) };
        if (sDir.dir.missing) {
            if (canWrite && !canWrite()) return { ok: false, reason: 'File operation cancelled.', cancelled: true };
            const sCreated: any = await postFileList(undefined, sParent, sName);
            if (isCancelledFileResult(sCreated) || (canWrite && !canWrite())) return { ok: false, reason: 'File operation cancelled.', cancelled: true };
            if (!isSuccessfulFileWrite(sCreated)) {
                const sAgain = await readTargetDir(sPath, canWrite);
                if (!sAgain.ok || sAgain.dir.missing) {
                    if (isBlockedFileResult(sCreated)) return { ok: false, reason: sCreated.reason, unconfirmed: true };
                    const path = toDirPath(sPath);
                    const fallback = `Failed to create the folder '${path}'.`;
                    const failure = getFileRequestFailureDetails(sCreated, fallback);
                    if (failure && !failure.fallbackUsed) return { ok: false, reason: failure.reason };
                    return { ok: false, reason: fallback, local: { kind: 'create-failed', path } };
                }
            }
        }
        sParent = sPath;
    }
    return { ok: true };
};

/** A file/folder POST does not create missing parent folders (measured: 500 `mkdir ...: no such file or directory`). */
export const missingFolderReason = (aDir: string) => `The folder '${toDirPath(aDir)}' does not exist.`;

/**
 * Detection is case-insensitive and the question names the real existing entry, but a confirmed save is written
 * under the name the USER TYPED (r20 — the user's r12 rule restored): the server leaves name case to the file
 * system, so 'A.sql' over 'a.sql' overwrites on macOS/Windows and makes a second file on Linux. The client does not
 * second-guess that.
 */
export type OverwriteDecision = { status: 'none' | 'cancel' | 'confirmed' } | { status: 'folder' | 'failed'; reason: string; local?: LocalFolderError; conflict?: FileConflict };

/**
 * The shared "save here?" check of every file save/create path: unfiltered re-query right before saving,
 * case-insensitive name match, and `aAsk(existingRealName)` (a ConfirmModal-backed promise) only for an existing file.
 * - 'none'      nothing there → save
 * - 'confirmed' existing file, user approved → save (under the typed name)
 * - 'cancel'    existing file, user declined → do not save
 * - 'folder'    a folder has that name → do not save
 * - 'failed'    the lookup failed / the folder does not exist → do not save
 */
export const resolveOverwrite = async (aDir: string, aName: string, aAsk: (aName: string) => Promise<boolean>): Promise<OverwriteDecision> => {
    const sDir = await readTargetDir(aDir);
    if (!sDir.ok) return { status: 'failed', reason: sDir.reason, ...(sDir.local ? { local: sDir.local } : {}) };
    if (sDir.dir.missing) return { status: 'failed', reason: missingFolderReason(aDir), local: { kind: 'missing-folder', path: toDirPath(aDir) } };
    const sEntry = findExistingEntry(sDir.dir.children, aName);
    if (!sEntry) return { status: 'none' };
    if (sEntry.isDir) return folderConflict(sEntry.name);
    return (await aAsk(sEntry.name)) ? { status: 'confirmed' } : { status: 'cancel' };
};

export type CloneDecision = { status: 'none' | 'cancel' | 'confirmed' } | { status: 'file' | 'failed'; reason: string; local?: LocalFolderError; conflict?: FileConflict };

/**
 * The shared "clone here?" check of the three clone entry points (FolderModal clone, Reference quick install,
 * file-tree virtual folder clone). The server replaces an existing folder's contents on clone (measured), so a
 * same-name folder (case-insensitive) requires confirmation; a same-name FILE cannot become a
 * folder and is reported. A missing parent is not an error: the clone POST creates it (measured r20 — `/a/b/edu`
 * with no `/a` → 200, `/a/b/edu` created). 'failed': the lookup failed, existence unknown, do not clone.
 * A confirmed clone is POSTed under the typed name (r20).
 */
export const resolveCloneTarget = async (aDir: string, aName: string, aAsk: (aName: string) => Promise<boolean>): Promise<CloneDecision> => {
    const sDir = await readTargetDir(aDir);
    if (!sDir.ok) return { status: 'failed', reason: sDir.reason, ...(sDir.local ? { local: sDir.local } : {}) };
    if (sDir.dir.missing) return { status: 'none' };
    const sEntry = findExistingEntry(sDir.dir.children, aName);
    if (!sEntry) return { status: 'none' };
    if (!sEntry.isDir) return { status: 'file', conflict: { kind: 'file', name: sEntry.name }, reason: `A file named '${sEntry.name}' already exists.` };
    return (await aAsk(sEntry.name)) ? { status: 'confirmed' } : { status: 'cancel' };
};

export type NewFolderDecision = { status: 'none' } | { status: 'exists' | 'failed'; reason: string; local?: LocalFolderError; conflict?: FileConflict };

/**
 * The plain New folder check (mkdir, not clone). Blocks only on the EXACT same name (r20): a case-only difference
 * is the file system's call — Linux makes a second folder, macOS/Windows answer 500 `mkdir ...: file exists`, which
 * the caller shows. The parent must exist: mkdir POST does not create intermediate folders (measured).
 */
export const resolveNewFolder = async (aDir: string, aName: string): Promise<NewFolderDecision> => {
    const sDir = await readTargetDir(aDir);
    if (!sDir.ok) return { status: 'failed', reason: sDir.reason, ...(sDir.local ? { local: sDir.local } : {}) };
    if (sDir.dir.missing) return { status: 'failed', reason: `Parent folder '${toDirPath(aDir)}' does not exist.`, local: { kind: 'missing-parent', path: toDirPath(aDir) } };
    const sHit = sDir.dir.children.find((aChild) => !aChild?.virtual && aChild?.name === aName);
    return sHit ? { status: 'exists', conflict: { kind: 'exists', name: sHit.name }, reason: `'${sHit.name}' already exists.` } : { status: 'none' };
};
