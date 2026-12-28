import { WINDOWS_DEVICE } from './types';

// ASCII segments make character and UTF-8 byte lengths identical. The suffix is 69 bytes.
export const ASSET_STEM_LIMIT = 255 - (1 + 64 + 4);
export const MODULE_PATH_PATTERN = /^\.\/(?:(?!cgi-bin\/)[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.m?js$/;

export const SERVER_MODULE_PATH = `
function safeModulePath(path) {
    return typeof path === "string" && ${MODULE_PATH_PATTERN}.test(path) && !path.includes("..") &&
        path.slice(2).split("/").every(segment => segment.length <= 255 && !segment.endsWith(".") && !${WINDOWS_DEVICE}.test(segment)) &&
        basename(path).replace(/\\.m?js$/, "").length <= ${ASSET_STEM_LIMIT};
}
`;

export const SERVER_REGISTRATION = `
function assetIdentity(url, directory) {
    const prefix = directory.slice(5) + "/";
    if (typeof url !== "string" || !url.startsWith(prefix)) return null;
    const match = /^(.+)\\.([a-f0-9]{64})\\.mjs$/.exec(url.slice(prefix.length));
    return match && safeModulePath("./" + match[1] + ".js") ? { stem: match[1], hash: match[2] } : null;
}

// TQL jobs cannot call the browser registry reader. Validate the v1 shape
// and every asset's install name and stem before accepting a file as ours.
function isRegistration(record, directory) {
    const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
    return object(record) && record.apiVersion === 1 && typeof record.published === "boolean" &&
        object(record.features) && object(record.assets) && Array.isArray(record.previousAssets) &&
        record.previousAssets.every(url => !!assetIdentity(url, directory)) &&
        Object.entries(record.assets).every(([path, url]) =>
            safeModulePath(path) && assetIdentity(url, directory)?.stem === path.slice(2).replace(/\\.m?js$/, ""));
}
function isWithdrawnRegistration(record, directory) {
    return isRegistration(record, directory) && !record.published;
}
`;

export function isSafeModulePath(path: string): boolean {
    return MODULE_PATH_PATTERN.test(path) && !path.includes('..') && path.slice(2).split('/').every(segment =>
        segment.length <= 255 && !segment.endsWith('.') && !WINDOWS_DEVICE.test(segment)) &&
        path.slice(path.lastIndexOf('/') + 1).replace(/\.m?js$/, '').length <= ASSET_STEM_LIMIT;
}

/** The URL must identify these exact package bytes, including install, subpath and extension. */
export function isPublishedAsset(installName: string, path: string, url: unknown): url is string {
    if (!isSafeModulePath(path) || typeof url !== 'string') return false;
    const stem = path.slice(2).replace(/\.m?js$/, '');
    const prefix = `/public/.neo-extensions-assets/${installName}/${stem}.`;
    return url.startsWith(prefix) && /^[a-f0-9]{64}\.mjs$/.test(url.slice(prefix.length));
}
