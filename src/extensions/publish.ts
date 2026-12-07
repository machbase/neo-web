import { isSafeModulePath } from './assets';
import { extensionPoints } from './extensionPoints';
import { featureValue, isInstallName, isJsonObject, type ExtensionPoint, type InstallValidationContext } from './types';

export async function validateExtensions(declaration: unknown, ctx: InstallValidationContext) {
    if (!isInstallName(ctx.installName)) throw new Error('Invalid extension install name.');
    if (!isJsonObject(declaration) || declaration.apiVersion !== 1 || !isJsonObject(declaration.features)) {
        throw new Error('Expected neoExtensions.apiVersion 1 and a features object.');
    }
    const paths = new Set<string>();
    const points: readonly ExtensionPoint<unknown>[] = Object.values(extensionPoints);
    for (const point of points) {
        const value = featureValue(declaration.features, point.featurePath);
        if (value === undefined) continue;
        const entries = point.readEntries(value);
        await point.validateForInstall?.(entries, ctx);
        for (const path of point.getModulePaths?.(entries) ?? []) {
            if (!isSafeModulePath(path)) throw new Error('Unsafe module path: ' + path);
            paths.add(path);
        }
    }
    for (const path of paths) {
        if (!(await ctx.hasPackageFile(path))) throw new Error('Missing release module: ' + path);
    }
    return { features: declaration.features, modulePaths: [...paths] };
}
