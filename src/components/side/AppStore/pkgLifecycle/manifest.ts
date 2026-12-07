import { SERVER_FS } from '@/extensions/serverFs';
import { isJsonObject, isPackageName } from '@/extensions/types';
import { runScript } from './script';
// Reads /public/{appName}/package.json via the same api the file explorer uses.
// axios auto-parses JSON responses based on content-type, so the payload can
// be either an already-parsed object or a raw string.

import { getFileList } from '@/api/repository/api';
import type { APP_INFO } from '@/api/repository/appStore';
import { getFileRequestFailureDetails } from '@/utils/fileRequestResult';
import { readNeoDependencies, readVersionMeta, type ManifestReadReason } from '@/utils/version/utils';
import { readNeoTypes } from '../pkgTypes';
import { answerWithin, NoAnswerError, READ_TIMEOUT_MS } from './answerWithin';
import type { PkgManifest } from './types';

/**
 * issue #1587 — the installed copy's server range and dependencies, in the card's
 * `installed_*` fields. The one reader for both places that refresh a card from
 * `/public/{name}/package.json` (the catalog build and the post-command refresh), so
 * the list and the open detail tab cannot disagree about what is installed.
 */
export type ManifestResult =
    | { status: 'ok'; manifest: PkgManifest }
    | { status: 'missing' }
    | { status: 'error'; reason: string };

/**
 * issue #1587 — the installed copy's server range and dependencies, in the card's
 * `installed_*` fields. The catalog and the open detail tab share this result.
 */
export function installedMeta(
    manifest: PkgManifest | null | undefined
): Pick<APP_INFO, 'installed_minServer' | 'installed_maxServer' | 'installed_neoDependencies' | 'installed_invalid' | 'installed_needsUnread' | 'installed_neoTypes'> {
    const meta = readVersionMeta(manifest?.maxServerVersion, manifest?.neoDependencies);
    return {
        installed_minServer: typeof manifest?.minServerVersion === 'string' ? manifest.minServerVersion : '',
        installed_maxServer: meta.maxServer,
        installed_neoDependencies: meta.neoDependencies,
        installed_invalid: meta.invalid,
        installed_needsUnread: 'error' in readNeoDependencies(manifest?.neoDependencies),
        installed_neoTypes: readNeoTypes(manifest?.neoTypes),
    };
}

/** The installed version. Empty when package.json is missing or states no usable one. */
export const installedVersionOf = (manifest: PkgManifest | null | undefined): string => (typeof manifest?.version === 'string' ? manifest.version : '');

export function manifestReadReason(error: unknown): ManifestReadReason {
    if (error instanceof NoAnswerError) return { kind: 'no-answer', seconds: error.seconds };
    const message = error && typeof error === 'object' && 'message' in error ? error.message : error;
    return message ? String(message) : { kind: 'no-answer' };
}

/**
 * The installed copy's package.json — `null` when there is none, or it is not JSON.
 *
 * THROWS WHEN IT COULD NOT BE READ (the server refused, the network dropped; issue
 * #1587). That is not the same answer: taken for "no package.json", an uninstall skips
 * the package's own uninstall script and nobody is told which packages need the one
 * being removed.
 */
export async function readManifestResult(appName: string, session?: string): Promise<ManifestResult> {
    if (!isPackageName(appName)) return { status: 'error', reason: 'Invalid package name.' };
    const path = `/work/public/${appName}/package.json`;
    try {
        const response = await runScript(SERVER_FS + `
            const path = String($.params.path);
            let result;
            try {
                result = statPath(path) ? { status: "ok", manifest: fileJson(path) } : { status: "missing" };
            } catch (error) { result = { status: "error", reason: String(error) }; }
            $.yield(JSON.stringify({ path, result }));
        `, { path }, session);
        if (!response.ok) throw new Error(response.reason);
        const record = JSON.parse(response.log);
        if (record.path !== path) throw new Error('Incomplete manifest read.');
        const result = record.result;
        if (result?.status === 'missing' || (result?.status === 'error' && typeof result.reason === 'string')) return result;
        if (result?.status !== 'ok' || !isJsonObject(result.manifest)) throw new Error('Invalid package.json.');
        return { status: 'ok', manifest: result.manifest };
    } catch (error) {
        return { status: 'error', reason: error instanceof Error ? error.message : 'Manifest request failed.' };
    }
}

export async function readManifest(appName: string): Promise<PkgManifest | null> {
    const res: any = await answerWithin(READ_TIMEOUT_MS, Promise.resolve(getFileList('', `/public/${appName}/`, 'package.json')));
    if (res?.status === 404) return null;
    const failure = getFileRequestFailureDetails(res);
    if (failure?.fallbackUsed) throw new NoAnswerError();
    if (failure) throw new Error(failure.reason);
    const payload = res?.data ?? res;

    if (payload && typeof payload === 'object' && !Array.isArray(payload)) return payload as PkgManifest;
    if (typeof payload !== 'string') return null;
    try {
        const parsed = JSON.parse(payload);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function hasScript(manifest: PkgManifest | undefined, key: 'install' | 'uninstall' | 'start' | 'stop'): boolean {
    if (!manifest?.scripts) return false;
    return Object.prototype.hasOwnProperty.call(manifest.scripts, key);
}

// Reads /public/{appName}/package.json and returns manifest.version as the
// installed version. Empty string when manifest is missing, unreadable, or has
// no version field.
export async function getInstalledVersion(appName: string): Promise<string> {
    return installedVersionOf(await readManifest(appName).catch(() => null));
}

// Returns whether the package's lifecycle is managed by the controller (i.e.
// `start`/`stop`/`uninstall` scripts can run the service directly). Defaults to
// `true` when the `packageService` key is absent so legacy manifests keep
// working. Only an explicit `{ managed: false }` flips this off — used by the
// UI to surface ratio chips, errors, and the running-service uninstall guard
// for packages like replication / opcua-client that manage child services.
export function isPackageManaged(manifest?: PkgManifest | null): boolean {
    if (!manifest) return true;
    if (manifest.packageService === undefined) return true;
    return manifest.packageService.managed !== false;
}
