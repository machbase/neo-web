import { SERVER_FS } from '@/extensions/serverFs';
import { PACKAGE_IDENTITY } from '@/extensions/packageIdentity';
import type { ManagedPackages } from '@/extensions/discovery';
import { isExtensionDeclaration, isInstallName, isJsonObject, isPackageName } from '@/extensions/types';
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

export type ManifestResult =
    | { status: 'ok'; manifest: PkgManifest }
    | { status: 'missing' }
    | { status: 'error'; reason: string; legacyHub?: { version: string; digest: string } & (
        | { kind: 'ordinary' }
        | { kind: 'extension'; declaration: unknown }
    ) };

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

/** Distinguish a missing file from a failed read. Normal operations verify the
 * target on the server. A publication retry applies its own stricter checks. */
export async function readManifestResult(appName: string, session?: string, target?: { checkTarget: true; repo?: string }): Promise<ManifestResult> {
    if (!isPackageName(appName)) return { status: 'error', reason: 'Invalid package name.' };
    const path = `/work/public/${appName}/package.json`;
    try {
        const response = await runScript(SERVER_FS + PACKAGE_IDENTITY + `
            const path = String($.params.path);
            let result;
            try {
                const manifest = String($.params.checkTarget) === "1"
                    ? packageTarget(basename(parent(path)), $.params.updateRepo == null ? undefined : String($.params.updateRepo))
                    : statPath(path) ? fileJson(path) : undefined;
                result = manifest !== undefined ? { status: "ok", manifest } : { status: "missing" };
            } catch (error) { result = { status: "error", reason: String(error), legacyHub: error.legacyHub }; }
            $.yield(JSON.stringify({ path, result }));
        `, { path, ...(target?.checkTarget && { checkTarget: '1' }), ...(target?.repo !== undefined && { updateRepo: target.repo }) }, session);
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

// Older packages may omit the name. An explicit name must identify the
// directory that the administrator is retrying.
export function matchesInstallName(name: string, manifest: PkgManifest): boolean {
    return manifest.name === undefined || manifest.name === name;
}

export function matchesRetryTarget(name: string, manifest?: PkgManifest | null): manifest is PkgManifest {
    return !!manifest && matchesInstallName(name, manifest) &&
        (!Object.prototype.hasOwnProperty.call(manifest, 'neoExtensions') || isExtensionDeclaration(manifest.neoExtensions));
}

// Reset can leave a first install on disk before it created any registration.
export function canRetryPublication(name: string, manifest: PkgManifest | null, managed: ManagedPackages): boolean {
    if (managed.get(name) || !isPackageName(name) || !matchesRetryTarget(name, manifest)) return false;
    if (isInstallName(name) && managed.unpublished?.has(name)) return true;
    if (managed.registryNames?.has(name.toLowerCase()) !== false) return false;
    const retry = managed.retryVersions?.get(name);
    if (Object.prototype.hasOwnProperty.call(manifest, 'neoExtensions')) {
        return !retry && isInstallName(name);
    }
    return !!retry && manifest.name === (retry.unnamed ? undefined : name) && manifest.version === retry.version && hasScript(manifest, 'install');
}
