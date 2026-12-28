import { extensionPoints } from './extensionPoints';
import { isPublishedAsset } from './base/assets';
import { featureValue, isInstallName, isJsonObject, type ExtensionLookupItem, type ExtensionPoint, type PerInstallRegistryRecord, type RegistryDiagnostic, type RegistrySnapshot } from './base/types';

export const REGISTRY_COMPLETION = 'neo.extensions.registry.v1';

function isRecord(value: unknown): value is PerInstallRegistryRecord {
    return isJsonObject(value) && value.apiVersion === 1 && typeof value.published === 'boolean' && isJsonObject(value.features) &&
        isJsonObject(value.assets) && Object.values(value.assets).every((asset) => typeof asset === 'string') &&
        Array.isArray(value.previousAssets) && value.previousAssets.every((asset) => typeof asset === 'string');
}

export function parseRegistryResponse(body: unknown): RegistrySnapshot {
    const rows = isJsonObject(body) && body.success === true && isJsonObject(body.data) && body.data.rows;
    if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0] !== 'string') throw new Error('Incomplete extension registry response.');
    const result: unknown = JSON.parse(rows[0]);
    if (!isJsonObject(result) || result.marker !== REGISTRY_COMPLETION || result.ok !== true || !Array.isArray(result.entries) || !Array.isArray(result.diagnostics)) {
        throw new Error('Missing extension registry completion record.');
    }
    const installs = new Map<string, PerInstallRegistryRecord>();
    const diagnostics: RegistryDiagnostic[] = result.diagnostics.map((item) => {
        if (!isJsonObject(item) || typeof item.installName !== 'string' || typeof item.message !== 'string') throw new Error('Invalid registry diagnostic.');
        return { installName: item.installName, message: item.message };
    });
    for (const item of result.entries) {
        if (!isJsonObject(item) || !isInstallName(item.installName) || !isRecord(item.record)) {
            diagnostics.push({ installName: isJsonObject(item) && typeof item.installName === 'string' ? item.installName : '', message: 'Invalid extension registry file.' });
            continue;
        }
        if (item.record.published) installs.set(item.installName, item.record);
    }
    return { installs, diagnostics };
}

export function getExtensionsForPoint<Entry>(point: ExtensionPoint<Entry>, registry: RegistrySnapshot): ExtensionLookupItem<Entry>[] {
    const items: ExtensionLookupItem<Entry>[] = [];
    for (const [installName, record] of registry.installs) {
        const value = featureValue(record.features, point.featurePath);
        if (value === undefined) continue;
        try {
            const entries = point.readEntries(value);
            const paths = point.getModulePaths?.(entries) ?? [];
            if (!paths.every((path) => isPublishedAsset(installName, path, record.assets[path]))) continue;
            for (const entry of entries) items.push({ installName, assets: record.assets, entry });
        } catch {
            // A point can become supported after its file was published. Its declaration
            // must pass the current reader before activation; sibling points remain available.
        }
    }
    return items;
}

type Points = typeof extensionPoints;
type EntryFor<Id extends keyof Points> = ReturnType<Points[Id]['readEntries']>[number];

export function getExtensions<Id extends keyof Points>(pointId: Id, registry: RegistrySnapshot): ExtensionLookupItem<EntryFor<Id>>[];
export function getExtensions(pointId: keyof Points, registry: RegistrySnapshot) {
    return getExtensionsForPoint<EntryFor<keyof Points>>(extensionPoints[pointId], registry);
}
