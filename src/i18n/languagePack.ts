import { sha256 } from '@noble/hashes/sha2';
import i18n from 'i18next';
import en from './locales/en.json';
import { baseUrl, manifest } from 'virtual:language-packs';
import { validateBundle, type Bundle } from './schema';
import { DEFAULT_LANGUAGE, getLanguage, isValidPackPath, LANGUAGE_KEY, packPath } from './languages';

export class UnsupportedCompression extends Error {}
class LanguagePackMismatch extends Error {}

const PACK_KEY_PREFIX = 'neo-web.language-pack.';
const PACK_REMOVED_PREFIX = 'neo-web.language-pack-removed.';
const PACK_PENDING_PREFIX = 'neo-web.language-pack-pending.';
const SYNC_CHANNEL_NAME = 'neo-web.language-pack';
const MAX_CACHED_VERSIONS = 5;
const PENDING_TTL_MS = 10 * 60 * 1000;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const PENDING_TOKEN_PATTERN = /^(\d+):\d+:[a-z0-9]+$/;

const getManifestEntry = (code: string) =>
    manifest && typeof manifest === 'object' ? manifest[code] : undefined;

export const getLanguagePackStorageKey = (code: string, version?: unknown) => {
    const resolved = version === undefined ? getManifestEntry(code)?.version : version;
    return typeof resolved === 'string' && resolved ? `${PACK_KEY_PREFIX}${code}.${resolved}` : `${PACK_KEY_PREFIX}${code}`;
};

export const getRemovedMarkerKey = (code: string) => `${PACK_REMOVED_PREFIX}${code}`;

const parsePendingToken = (code: string, key: string): { token: string; timestamp: number } | undefined => {
    const prefix = `${PACK_PENDING_PREFIX}${code}.`;
    if (!key.startsWith(prefix)) return undefined;
    const token = key.slice(prefix.length);
    const match = PENDING_TOKEN_PATTERN.exec(token);
    if (!match) return undefined;
    const timestamp = Number(match[1]);
    return Number.isFinite(timestamp) ? { token, timestamp } : undefined;
};

const isOwnedPendingEntry = (code: string, key: string): { token: string; timestamp: number } | undefined => {
    const parsed = parsePendingToken(code, key);
    if (!parsed) return undefined;
    try {
        return localStorage.getItem(key) === parsed.token ? parsed : undefined;
    } catch {
        return undefined;
    }
};

export const isLanguagePackStorageKey = (code: string, key: string) => {
    const legacy = `${PACK_KEY_PREFIX}${code}`;
    if (key === legacy) return true;
    const prefix = `${legacy}.`;
    return key.startsWith(prefix) && SHA256_HEX.test(key.slice(prefix.length));
};

export const isLanguagePackRemovedMarkerKey = (code: string, key: string) =>
    key === getRemovedMarkerKey(code);

type PendingInstall = {
    controller: AbortController;
    promise: Promise<Bundle>;
    requestId: string;
    pendingKey: string;
    pendingWritten: boolean;
    committedRaw?: string;
    startedAt: number;
    before: string | null;
    removedBefore: string | null;
    sawRemotePack: boolean;
    markRemotePack: () => void;
};

const pending = new Map<string, PendingInstall>();
const loadedVersion = new Map<string, string>();
const uninstallGeneration = new Map<string, number>();
let uninstallSequence = 0;
let preferenceWriteSuppression = 0;
let pagehideRegistered = false;

export const isPreferenceWriteSuppressed = () => preferenceWriteSuppression > 0;

function changeDisplayLanguageOnly(code: string) {
    preferenceWriteSuppression += 1;
    return Promise.resolve(i18n.changeLanguage(code)).finally(() => {
        preferenceWriteSuppression -= 1;
    });
}

async function withPackLock<T>(code: string, fn: () => T | Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & {
        locks?: { request: <R>(name: string, cb: () => R | Promise<R>) => Promise<R> };
    }).locks : undefined;
    if (locks?.request) {
        return locks.request(`neo-web.language-pack.${code}`, fn);
    }
    return fn();
}

const getUninstallGeneration = (code: string) => uninstallGeneration.get(code) ?? 0;
const bumpUninstallGeneration = (code: string) => {
    uninstallGeneration.set(code, getUninstallGeneration(code) + 1);
};
const createUninstallToken = () => `${Date.now()}:${++uninstallSequence}:${Math.random().toString(36).slice(2)}`;

type BroadcastUninstall = {
    markerWritten: boolean;
    previousToken: string | null;
    token: string | null;
    pendingCleared?: boolean;
};

export type StorageSyncEvent = {
    oldValue?: string | null;
    newValue?: string | null;
};

let syncChannel: BroadcastChannel | null | undefined;
export function initLanguagePackSync() {
    if (!pagehideRegistered && typeof window !== 'undefined') {
        pagehideRegistered = true;
        window.addEventListener('pagehide', () => {
            for (const active of pending.values()) {
                if (!active.pendingWritten) continue;
                try {
                    if (localStorage.getItem(active.pendingKey) === active.requestId) {
                        localStorage.removeItem(active.pendingKey);
                    }
                } catch { /* Best-effort cleanup on tab close. */ }
            }
        });
    }
    if (syncChannel !== undefined) return syncChannel;
    if (typeof BroadcastChannel !== 'function') {
        syncChannel = null;
        return null;
    }
    try {
        const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        if ('unref' in channel && typeof (channel as { unref?: () => void }).unref === 'function') {
            (channel as { unref: () => void }).unref();
        }
        channel.addEventListener('message', (event: MessageEvent) => {
            const payload = event.data as {
                type?: unknown;
                code?: unknown;
                token?: unknown;
                markerWritten?: unknown;
                previousToken?: unknown;
                pendingCleared?: unknown;
            } | null;
            if (payload?.type !== 'uninstalled' || typeof payload.code !== 'string' || !isDownloadableLanguage(payload.code)) return;
            const code = payload.code;
            const token = typeof payload.token === 'string' ? payload.token : null;
            const previousToken = typeof payload.previousToken === 'string' ? payload.previousToken : null;
            const markerWritten = payload.markerWritten !== false;
            const pendingCleared = payload.pendingCleared === true;
            const active = pending.get(code);
            // Ignore a delayed BroadcastChannel echo for an uninstall that already completed before
            // the current install started.
            if (active && token !== null && active.removedBefore === token) {
                return;
            }
            syncLanguagePack(code, getRemovedMarkerKey(code), { markerWritten, previousToken, token, pendingCleared });
        });
        syncChannel = channel;
    } catch {
        syncChannel = null;
    }
    return syncChannel;
}

type Activity = 'installing' | 'failed' | 'uninstall-failed' | 'unsupported' | 'storage-full' | 'pack-mismatch';
const activity = new Map<string, Activity>();
const listeners = new Set<() => void>();
// The dialog and settings tab share one unsaved choice, independent of pack installation.
let preferenceError: { code: string; reason: 'preference-full' | 'preference-failed' } | undefined;
export const getPreferenceError = (code: string) => preferenceError?.code === code ? preferenceError.reason : undefined;
export const getPackActivity = (code: string) => activity.get(code);
export function subscribePackActivity(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function setActivity(code: string, state?: Activity) {
    if (state) activity.set(code, state);
    else activity.delete(code);
    for (const notify of listeners) notify();
}

function packInfo(code: string) {
    const language = getLanguage(code);
    const entry = getManifestEntry(code);
    if (!language || code === DEFAULT_LANGUAGE || !hasValidManifestMetadata(code, entry)) {
        throw new Error(`Not a downloadable language: ${code}`);
    }
    return { ...entry, locale: language.locale };
}

function sha256Hex(bytes: Uint8Array): string {
    // Neo may be served over plain HTTP on a LAN, where browsers disable Web Crypto.
    const digest = sha256(bytes);
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hasValidManifestMetadata(code: string, entry: (typeof manifest)[string] | undefined): entry is NonNullable<(typeof manifest)[string]> {
    const language = getLanguage(code);
    return Boolean(
        language
        && entry
        && typeof entry === 'object'
        && typeof entry.version === 'string'
        && isValidPackPath(entry.path)
        && entry.path === packPath(language)
        && Number.isInteger(entry.bytes)
        && entry.bytes > 0
        && SHA256_HEX.test(entry.version),
    );
}

function isDownloadableLanguage(code: string): boolean {
    return code !== DEFAULT_LANGUAGE && Boolean(getLanguage(code)) && hasValidManifestMetadata(code, getManifestEntry(code));
}

function verifyPackBytes(code: string, bytes: Uint8Array): boolean {
    const entry = getManifestEntry(code);
    if (!hasValidManifestMetadata(code, entry)) return false;
    return bytes.byteLength === entry.bytes && sha256Hex(bytes) === entry.version;
}

function verifyPackData(code: string, data: unknown, expectedBytes: unknown): boolean {
    const entry = getManifestEntry(code);
    if (!hasValidManifestMetadata(code, entry)) return false;
    if (expectedBytes !== entry.bytes) return false;
    return verifyPackBytes(code, new TextEncoder().encode(JSON.stringify(data)));
}

function verifyStalePackData(code: string, version: string, data: unknown, expectedBytes: unknown): boolean {
    if (!hasValidManifestMetadata(code, getManifestEntry(code))) return false;
    if (!SHA256_HEX.test(version)) return false;
    if (!Number.isInteger(expectedBytes) || (expectedBytes as number) <= 0) return false;
    const encoded = new TextEncoder().encode(JSON.stringify(data));
    if (encoded.byteLength !== expectedBytes) return false;
    return sha256Hex(encoded) === version;
}

function isStagedPack(parsed: Record<string, unknown>): boolean {
    return Object.prototype.hasOwnProperty.call(parsed, 'pending') && parsed.pending !== undefined;
}

function isStagedPackRaw(raw: string | null | undefined): boolean {
    if (typeof raw !== 'string') return false;
    try {
        const parsed = JSON.parse(raw);
        return Boolean(parsed && typeof parsed === 'object' && typeof parsed.pending === 'string' && PENDING_TOKEN_PATTERN.test(parsed.pending));
    } catch {
        return false;
    }
}

function keyVersionSuffix(code: string, key: string): string | undefined {
    const prefix = `${PACK_KEY_PREFIX}${code}.`;
    return key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
}

function listPackKeys(code: string): string[] {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && isLanguagePackStorageKey(code, key)) keys.push(key);
    }
    return keys;
}

function removePendingKeys(code: string, maxAgeMs?: number) {
    try {
        const now = Date.now();
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key) continue;
            const owned = isOwnedPendingEntry(code, key);
            if (!owned) continue;
            if (maxAgeMs === undefined || now - owned.timestamp > maxAgeMs) keys.push(key);
        }
        for (const key of keys) localStorage.removeItem(key);
    } catch { /* Best-effort cleanup of pending install sentinels. */ }
}

function readRemovedMarker(code: string): string | null | undefined {
    try { return localStorage.getItem(getRemovedMarkerKey(code)); } catch { return undefined; }
}

function isSupersededByRemoval(parsed: Record<string, unknown>, currentRemoved: string | null): boolean {
    if (currentRemoved === null || !Object.prototype.hasOwnProperty.call(parsed, 'removedBefore')) return false;
    return parsed.removedBefore !== currentRemoved;
}

function readPackMeta(code: string, key: string, currentRemoved: string | null): { status: 'valid' | 'invalid' | 'unreadable'; savedAt: number } {
    const language = getLanguage(code);
    if (!language) return { status: 'invalid', savedAt: -1 };
    let raw: string | null;
    try { raw = localStorage.getItem(key); } catch { return { status: 'unreadable', savedAt: -1 }; }
    if (!raw) return { status: 'invalid', savedAt: -1 };
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || isSupersededByRemoval(parsed, currentRemoved)) return { status: 'invalid', savedAt: -1 };
        if (isStagedPack(parsed)) {
            if (typeof parsed.pending === 'string' && isOwnedPendingEntry(code, `${PACK_PENDING_PREFIX}${code}.${parsed.pending}`)) {
                return { status: 'unreadable', savedAt: -1 };
            }
            return { status: 'invalid', savedAt: -1 };
        }
        const version = parsed.version;
        if (!version || typeof version !== 'string') return { status: 'invalid', savedAt: -1 };
        const suffix = keyVersionSuffix(code, key);
        if (suffix && suffix !== version) return { status: 'invalid', savedAt: -1 };
        const stale = version !== getManifestEntry(code)?.version;
        const ok = !stale
            ? verifyPackData(code, parsed.data, parsed.bytes)
            : verifyStalePackData(code, version, parsed.data, parsed.bytes);
        if (!ok) return { status: 'invalid', savedAt: -1 };
        validateBundle(parsed.data, en, language.locale, stale);
        const savedAt = typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0;
        return { status: 'valid', savedAt };
    } catch {
        return { status: 'invalid', savedAt: -1 };
    }
}

type PackPriority = { legacy: boolean; savedAt: number; key: string };

function comparePackPriority(a: PackPriority, b: PackPriority): number {
    if (a.legacy !== b.legacy) return a.legacy ? -1 : 1;
    return a.savedAt - b.savedAt || a.key.localeCompare(b.key);
}

function pruneOldVersions(code: string, keepKey: string) {
    try {
        removePendingKeys(code, PENDING_TTL_MS);
        const legacyKey = `${PACK_KEY_PREFIX}${code}`;
        const currentRemoved = readRemovedMarker(code);
        if (currentRemoved === undefined) return;
        const others = listPackKeys(code)
            .filter(key => key !== keepKey)
            .map(key => ({ key, legacy: key === legacyKey, ...readPackMeta(code, key, currentRemoved) }));
        // Always drop confirmed damaged/incompatible entries first, never drop unreadable entries.
        for (const entry of others) {
            if (entry.status === 'invalid') localStorage.removeItem(entry.key);
        }
        const valid = others
            .filter(entry => entry.status === 'valid')
            .sort(comparePackPriority);
        const excess = valid.length - (MAX_CACHED_VERSIONS - 1);
        for (let i = 0; i < excess; i++) localStorage.removeItem(valid[i].key);
    } catch { /* Best-effort cache pruning. */ }
}

export type CachedLanguagePack = {
    key: string;
    raw: string;
    version: string;
    stale: boolean;
    data: Bundle;
};

// A blocked read (undefined) is not evidence of a missing or damaged pack (null).
export function readCache(code: string): CachedLanguagePack | null | undefined {
    const language = getLanguage(code);
    const entry = getManifestEntry(code);
    if (!language || !isDownloadableLanguage(code) || !entry) return null;
    const expectedVersion = entry.version;
    const currentKey = getLanguagePackStorageKey(code);
    const legacyKey = `${PACK_KEY_PREFIX}${code}`;
    let currentRaw: string | null;
    try { currentRaw = localStorage.getItem(currentKey); } catch { return undefined; }
    const currentRemoved = readRemovedMarker(code);
    if (currentRemoved === undefined) return undefined;
    let fallback: { pack: CachedLanguagePack; priority: PackPriority } | null = null;
    if (currentRaw) {
        try {
            const parsed = JSON.parse(currentRaw);
            if (parsed && typeof parsed === 'object' && !isStagedPack(parsed) && !isSupersededByRemoval(parsed, currentRemoved)) {
                const { version, data, bytes } = parsed;
                if (version === expectedVersion && verifyPackData(code, data, bytes)) {
                    return { key: currentKey, raw: currentRaw, version, stale: false, data: validateBundle(data, en, language.locale, false) };
                }
            }
        } catch { /* Fall through to inspect any other cached version. */ }
    }
    let keys: string[];
    try { keys = listPackKeys(code).filter(key => key !== currentKey); } catch { return undefined; }
    for (const key of keys) {
        let raw: string | null;
        try { raw = localStorage.getItem(key); } catch { return undefined; }
        if (!raw) continue;
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || isStagedPack(parsed) || isSupersededByRemoval(parsed, currentRemoved)) continue;
            const { version, data, bytes } = parsed;
            if (!version || typeof version !== 'string') continue;
            const suffix = keyVersionSuffix(code, key);
            if (suffix && suffix !== version) continue;
            const stale = version !== expectedVersion;
            if (!stale ? !verifyPackData(code, data, bytes) : !verifyStalePackData(code, version, data, bytes)) continue;
            const validated = validateBundle(data, en, language.locale, stale);
            const cached: CachedLanguagePack = { key, raw, version, stale, data: validated };
            if (!stale) return cached;
            const savedAt = typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0;
            const priority: PackPriority = { legacy: key === legacyKey, savedAt, key };
            if (!fallback || comparePackPriority(fallback.priority, priority) < 0) {
                fallback = { pack: cached, priority };
            }
        } catch { /* Ignore corrupted cache entries. */ }
    }
    return fallback?.pack ?? null;
}

const hasCurrentLoadedPack = (code: string) =>
    loadedVersion.get(code) === getManifestEntry(code)?.version && i18n.hasResourceBundle(code, 'translation');

export function markPackLoaded(code: string, version: string) {
    loadedVersion.set(code, version);
}

export const isLanguageInstalled = (code: string) => code === DEFAULT_LANGUAGE || (!!getLanguage(code) && i18n.hasResourceBundle(code, 'translation'));

/** True only when an optional language is loaded in memory from an older release's cached pack (zero storage I/O). */
export const isLanguagePackStale = (code: string) =>
    isDownloadableLanguage(code)
    && i18n.hasResourceBundle(code, 'translation')
    && loadedVersion.get(code) !== getManifestEntry(code)?.version;

async function fetchLanguagePack(code: string, signal?: AbortSignal): Promise<unknown> {
    const { version, path } = packInfo(code);
    const response = await fetch(`${baseUrl.replace(/\/*$/, '/')}${path}?v=${version}`, { signal });
    if (!response.ok) throw new Error(`Language download failed (${response.status})`);
    let body = await response.arrayBuffer();
    const header = new Uint8Array(body);
    // A server with Content-Encoding: gzip may have already decoded the response.
    if (header[0] === 0x1f && header[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') throw new UnsupportedCompression('Gzip decompression is unavailable');
        const stream = new Response(body).body!.pipeThrough(new DecompressionStream('gzip'));
        body = await new Response(stream).arrayBuffer();
    }
    const bytes = new Uint8Array(body);
    if (!verifyPackBytes(code, bytes)) throw new LanguagePackMismatch('Language pack integrity check failed');
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return JSON.parse(json);
}

export async function downloadLanguagePack(code: string, signal?: AbortSignal, load = fetchLanguagePack): Promise<Bundle> {
    const language = getLanguage(code);
    if (!language || code === DEFAULT_LANGUAGE) throw new Error(`Not a downloadable language: ${code}`);
    const entry = getManifestEntry(code);
    if (!entry) throw new Error(`Not a downloadable language: ${code}`);
    if (!hasValidManifestMetadata(code, entry)) throw new Error('Language pack integrity check failed');
    const data = await load(code, signal);
    const validated = validateBundle(data, en, language.locale);
    if (!verifyPackData(code, validated, entry.bytes)) throw new Error('Language pack integrity check failed');
    return validated;
}

function replacePack(code: string, data?: Bundle, version?: string) {
    // Replaced packs may have dropped entire top-level keys.
    if (i18n.hasResourceBundle(code, 'translation')) i18n.removeResourceBundle(code, 'translation');
    if (data) {
        if (version) loadedVersion.set(code, version);
        else loadedVersion.delete(code);
        i18n.addResourceBundle(code, 'translation', data, false, true);
        if (i18n.language === code) i18n.emit('packUpdated');
    } else {
        loadedVersion.delete(code);
        if (i18n.language === code) void changeDisplayLanguageOnly(DEFAULT_LANGUAGE);
    }
}

function cancel(code: string) {
    pending.get(code)?.controller.abort();
    pending.delete(code);
    setActivity(code);
}

async function install(code: string, load?: typeof fetchLanguagePack, refresh?: Pick<CachedLanguagePack, 'key' | 'raw'>) {
    const existing = pending.get(code);
    if (existing) return existing.promise;

    const language = getLanguage(code);
    const entry = getManifestEntry(code);
    if (!language || code === DEFAULT_LANGUAGE) throw new Error(`Not a downloadable language: ${code}`);
    if (!entry || !hasValidManifestMetadata(code, entry)) {
        if (!refresh) setActivity(code, 'failed');
        throw new Error(!entry ? `Not a downloadable language: ${code}` : 'Language pack integrity check failed');
    }
    const { version, bytes } = entry;
    initLanguagePackSync();
    const controller = new AbortController();
    const key = getLanguagePackStorageKey(code);
    const removedKey = getRemovedMarkerKey(code);
    const startedAt = Date.now();
    const requestId = createUninstallToken();
    const pendingKey = `${PACK_PENDING_PREFIX}${code}.${requestId}`;
    const genBefore = getUninstallGeneration(code);
    const state = {
        sawRemotePack: Boolean(refresh),
        before: null as string | null,
        removedBefore: null as string | null,
        pendingWritten: false,
        committedRaw: undefined as string | undefined,
    };
    let installed = false;
    const activatePack = async (data: Bundle) => {
        replacePack(code, data, version);
        installed = true;
        // Restore a saved choice after a damaged or temporarily unreadable cache recovers.
        try {
            if (!getPreferenceError(i18n.language) && localStorage.getItem(LANGUAGE_KEY) === code && i18n.language !== code) {
                await changeDisplayLanguageOnly(code);
            }
        } catch { /* Preference lookup is optional. */ }
        return data;
    };
    const download = async () => {
        const before = localStorage.getItem(key);
        const removedBefore = localStorage.getItem(removedKey);
        state.before = before;
        state.removedBefore = removedBefore;
        const cached = readCache(code);
        // An install in another tab can finish before its storage notification reaches us.
        if (cached && !cached.stale && !hasCurrentLoadedPack(code)) return activatePack(cached.data);
        if (cached) state.sawRemotePack = true;
        localStorage.setItem(pendingKey, requestId);
        state.pendingWritten = true;
        const data = await downloadLanguagePack(code, controller.signal, load);
        const cancelled = () => new DOMException('Language installation cancelled', 'AbortError');
        const result = await withPackLock(code, async () => {
            if (controller.signal.aborted || genBefore !== getUninstallGeneration(code)
                || localStorage.getItem(removedKey) !== removedBefore
                || localStorage.getItem(pendingKey) !== requestId
                || (state.sawRemotePack && listPackKeys(code).length === 0)) throw cancelled();

            // Keep the winning tab's exact bytes, including its timestamp. Never stage a
            // partial value over an installed pack, even when this is an explicit refresh.
            const current = localStorage.getItem(key);
            if (current !== before) {
                const latest = readCache(code);
                if (latest && !latest.stale) return latest.data;
                throw cancelled();
            }
            if (cached && !cached.stale) return cached.data;

            const payload = JSON.stringify({ version, bytes, data, savedAt: Date.now(), removedBefore });
            state.committedRaw = payload;
            localStorage.setItem(key, payload);
            // Let a concurrent clear or uninstall become visible before announcing success.
            await new Promise(resolve => setTimeout(resolve, 0));
            if (localStorage.getItem(key) !== payload) throw cancelled();
            if (localStorage.getItem(removedKey) !== removedBefore) {
                // Only a newer removal invalidates this write. A late notification or
                // closing the tab must never roll back a verified pack.
                if (localStorage.getItem(key) === payload) localStorage.removeItem(key);
                throw cancelled();
            }
            if (controller.signal.aborted || genBefore !== getUninstallGeneration(code)) throw cancelled();
            pruneOldVersions(code, key);
            return data;
        });
        if (controller.signal.aborted) throw cancelled();
        return activatePack(result);
    };
    let failure: Activity | undefined;
    const promise = download().catch(error => {
        if (controller.signal.aborted) throw controller.signal.reason;
        if (error instanceof UnsupportedCompression) failure = 'unsupported';
        else if (error instanceof LanguagePackMismatch) failure = 'pack-mismatch';
        else if (error?.name === 'QuotaExceededError') failure = 'storage-full';
        else if (error?.name !== 'AbortError') failure = 'failed';
        throw error;
    }).finally(() => {
        if (state.pendingWritten) {
            try {
                if (localStorage.getItem(pendingKey) === requestId) localStorage.removeItem(pendingKey);
            } catch { /* Best-effort sentinel cleanup. */ }
        }
        if (controller.signal.aborted) return;
        pending.delete(code);
        // Reconcile against storage when this install/refresh did not finish with the current release pack:
        // adopt a newer/reinstalled valid cache written by another tab, or drop a stale in-memory pack that
        // was removed while this tab was refreshing.
        if (!installed && !hasCurrentLoadedPack(code)) {
            const cached = readCache(code);
            if (cached && cached.version !== loadedVersion.get(code)) {
                replacePack(code, cached.data, cached.version);
                failure = undefined;
            } else if (cached === null && i18n.hasResourceBundle(code, 'translation')) {
                replacePack(code);
            }
        }
        if (!refresh) setActivity(code, failure);
    });
    pending.set(code, {
        controller,
        promise,
        requestId,
        pendingKey,
        startedAt,
        get pendingWritten() { return state.pendingWritten; },
        get committedRaw() { return state.committedRaw; },
        get before() { return state.before; },
        get removedBefore() { return state.removedBefore; },
        get sawRemotePack() { return state.sawRemotePack; },
        markRemotePack: () => { state.sawRemotePack = true; },
    });
    if (!refresh) setActivity(code, 'installing');
    return promise;
}

export const installLanguagePack = (code: string, load?: typeof fetchLanguagePack) => install(code, load);

export function refreshLanguagePack(code: string, cache = readCache(code)) {
    if (cache?.stale) return install(code, undefined, { key: cache.key, raw: cache.raw }).catch(() => { /* Keep the old pack. */ });
}

function hasSavedAtOnOrBefore(raw: string | null | undefined, cutoff: number): boolean {
    if (typeof raw !== 'string') return false;
    try {
        const parsed = JSON.parse(raw);
        return Boolean(parsed && typeof parsed.savedAt === 'number' && parsed.savedAt <= cutoff);
    } catch {
        return false;
    }
}

function hasTokenAtOrBefore(raw: string | null | undefined, cutoff: number): boolean {
    if (typeof raw !== 'string') return false;
    const match = PENDING_TOKEN_PATTERN.exec(raw);
    if (!match) return false;
    const ts = Number(match[1]);
    return Number.isFinite(ts) && ts <= cutoff;
}

function hasSavedAtAfter(raw: string | null | undefined, cutoff: number): boolean {
    if (typeof raw !== 'string') return false;
    try {
        const parsed = JSON.parse(raw);
        return Boolean(parsed && typeof parsed.savedAt === 'number' && parsed.savedAt > cutoff);
    } catch {
        return false;
    }
}

function isPreInstallEvent(code: string, changedKey: string | null | undefined, active: PendingInstall, storageEvent?: StorageSyncEvent): boolean {
    if (!storageEvent || active.sawRemotePack) return false;
    if (storageEvent.oldValue === null && storageEvent.newValue === null) return false;
    // Another tab staging a commit is not a deletion.
    if (isStagedPackRaw(storageEvent.newValue)) return true;
    // Delayed notification of a corrupt/unchanged entry that was already present when install started.
    if (typeof storageEvent.newValue === 'string' && storageEvent.newValue === active.before) return true;
    // Delayed event for a value that is no longer in storage (e.g. legacy or corrupt key cleared before this install started).
    if (typeof storageEvent.newValue === 'string' && changedKey) {
        try {
            if (localStorage.getItem(changedKey) !== storageEvent.newValue) return true;
        } catch { /* Keep evaluating conservatively. */ }
    }
    // Delayed removed-marker event (create or clear) while our pending sentinel is intact and current marker is unchanged.
    if (changedKey && isLanguagePackRemovedMarkerKey(code, changedKey)) {
        if (storageEvent.newValue === null || hasTokenAtOrBefore(storageEvent.newValue, active.startedAt)) {
            return true;
        }
    }
    // Delayed write or removal event for a pack not saved after this install started.
    if (hasSavedAtOnOrBefore(storageEvent.newValue, active.startedAt)) return true;
    if (storageEvent.newValue === null && typeof storageEvent.oldValue === 'string' && !hasSavedAtAfter(storageEvent.oldValue, active.startedAt)) {
        return true;
    }
    return false;
}

export function syncLanguagePack(code: string, changedKey?: string | null, broadcast?: BroadcastUninstall, storageEvent?: StorageSyncEvent) {
    if (!isDownloadableLanguage(code)) return;
    const cache = readCache(code);
    if (cache === undefined) return;
    const active = pending.get(code);
    if (cache === null) {
        // Opening settings is a read, not a removal event. Keep pending downloads and retry messages.
        if (changedKey === undefined && (active || !isLanguageInstalled(code))) return;
        if (active) {
            let pendingIntact = false;
            if (active.pendingWritten) {
                try { pendingIntact = localStorage.getItem(active.pendingKey) === active.requestId; }
                catch { pendingIntact = false; }
            }
            const isClear = changedKey === null;
            // A delayed storage(null) clear event from before this install started leaves our pending sentinel intact.
            if (isClear && pendingIntact) {
                return;
            }
            // A delayed BroadcastChannel from a real uninstallLanguagePack that ran BEFORE we wrote our pending sentinel
            // (so removePendingKeys did not erase our sentinel) must not cancel this newer install.
            if (broadcast?.pendingCleared && pendingIntact) {
                return;
            }
            let currentMarker: string | null = null;
            try { currentMarker = localStorage.getItem(getRemovedMarkerKey(code)); } catch { /* Treat as unchanged. */ }
            const markerChanged = currentMarker !== active.removedBefore;
            // Delayed storage event from an older pack write/removal, marker write, or pre-existing corruption before install started.
            if (!isClear && !broadcast && pendingIntact && !markerChanged && isPreInstallEvent(code, changedKey, active, storageEvent)) {
                return;
            }
            // A remote uninstall whose marker write failed (e.g. quota exceeded) carries its previousToken;
            // if that previousToken matches our baseline removedBefore, the uninstall happened after we started.
            const unrecordedNewUninstall = Boolean(
                broadcast
                && !broadcast.markerWritten
                && broadcast.token !== active.removedBefore
                && (broadcast.previousToken === active.removedBefore || active.removedBefore === null),
            );
            // Ignore a delayed storage/BroadcastChannel echo from an uninstall that had already
            // recorded its marker before this reinstall started.
            if (!isClear && !markerChanged && !unrecordedNewUninstall && active.removedBefore !== null && !active.sawRemotePack && pendingIntact) {
                return;
            }
        }
        if (broadcast) bumpUninstallGeneration(code);
        cancel(code);
        replacePack(code);
        return;
    }
    // A delayed event reads the newest value, which may be our own completed write.
    if (active?.committedRaw === cache.raw) return;
    // Never downgrade a tab that already holds its verified current-version pack in memory,
    // even if another older-deploy tab wrote its own versioned key or pruned ours.
    if (hasCurrentLoadedPack(code)) return;
    if (cache.stale && isLanguageInstalled(code) && loadedVersion.get(code) === cache.version) return;
    // Another tab on an older release writing a stale key must not abort an active download
    // for this tab's current version, but remember that a pack existed so a subsequent delayed
    // uninstall cannot be mistaken for a clean first install.
    if (cache.stale && active) {
        active.markRemotePack();
        return;
    }
    cancel(code);
    replacePack(code, cache.data, cache.version);
}

export async function uninstallLanguagePack(code: string) {
    packInfo(code);
    cancel(code);
    bumpUninstallGeneration(code);
    await withPackLock(code, () => {
        const currentKey = getLanguagePackStorageKey(code);
        try {
            const keys = new Set(listPackKeys(code));
            if (isLanguagePackStorageKey(code, currentKey)) keys.add(currentKey);
            for (const key of keys) localStorage.removeItem(key);
        } catch (error) {
            setActivity(code, 'uninstall-failed');
            throw error;
        }
        removePendingKeys(code);
        replacePack(code);
        try {
            if (localStorage.getItem(LANGUAGE_KEY) === code) localStorage.setItem(LANGUAGE_KEY, DEFAULT_LANGUAGE);
        } catch { /* The pack is gone even if preferences are read-only. */ }
        const removedKey = getRemovedMarkerKey(code);
        let previousToken: string | null = null;
        try {
            previousToken = localStorage.getItem(removedKey);
        } catch { /* Best-effort baseline read. */ }
        const token = createUninstallToken();
        let markerWritten = false;
        try {
            localStorage.setItem(removedKey, token);
            markerWritten = true;
        } catch { /* Best-effort synchronous cross-tab uninstall marker. */ }
        try {
            initLanguagePackSync()?.postMessage({
                type: 'uninstalled',
                code,
                token,
                markerWritten,
                previousToken,
                pendingCleared: true,
            });
        } catch { /* BroadcastChannel is optional. */ }
    });
}

export function hasLanguagePreferenceMismatch(code: string): boolean {
    if (getPreferenceError(code)) return true;
    try {
        return localStorage.getItem(LANGUAGE_KEY) !== code;
    } catch {
        return false;
    }
}

export function clearPreferenceError() {
    if (!preferenceError) return;
    preferenceError = undefined;
    for (const notify of listeners) notify();
}

export function writeLanguagePreference(code: string) {
    try {
        if (localStorage.getItem(LANGUAGE_KEY) !== code) localStorage.setItem(LANGUAGE_KEY, code);
    } catch (error) {
        const full = error instanceof DOMException && error.name === 'QuotaExceededError';
        preferenceError = { code, reason: full ? 'preference-full' : 'preference-failed' };
        for (const notify of listeners) notify();
        return;
    }
    clearPreferenceError();
}

export function persistLanguagePreference(code: string): void {
    if (!getLanguage(code)) return;
    if (code !== DEFAULT_LANGUAGE) {
        const cache = readCache(code);
        if (cache === null) {
            syncLanguagePack(code);
            return;
        }
    }
    writeLanguagePreference(code);
}

export async function selectLanguage(code: string, options?: { persist?: boolean }) {
    const persist = options?.persist !== false;
    const cache = readCache(code);
    // A missing pack can precede the storage event for a remote uninstall.
    const alreadyActive = i18n.language === code && (code === DEFAULT_LANGUAGE || cache !== null);
    if (!alreadyActive) {
        if (code !== DEFAULT_LANGUAGE && cache !== undefined) {
            if (cache === null || !cache.stale || !hasCurrentLoadedPack(code)) {
                replacePack(code, cache?.data, cache?.version);
                if (cache === null && persist) {
                    try {
                        if (localStorage.getItem(LANGUAGE_KEY) === code) localStorage.setItem(LANGUAGE_KEY, DEFAULT_LANGUAGE);
                    } catch { /* Preference storage is optional. */ }
                }
            }
        }
        if (!isLanguageInstalled(code)) throw new Error('Language pack is not installed: ' + code);
        if (persist) {
            await i18n.changeLanguage(code);
        } else {
            await changeDisplayLanguageOnly(code);
        }
    }
    if (cache?.stale && !hasCurrentLoadedPack(code)) void refreshLanguagePack(code, cache);
}
