import { declaresTheme } from '@/design-system/theme';
import type { PkgVersionInfo } from '@/utils/version/utils';
import { readManifest, type PkgManifest } from './pkgLifecycle';
import { installedMeta, installedVersionOf, manifestReadReason } from './pkgLifecycle/manifest';

/** An installed package's package.json, or why it cannot be used. */
export interface InstalledRead {
    manifest: PkgManifest | null;
    problem?: PkgVersionInfo['invalid'];
}

export const readInstalled = (name: string): Promise<InstalledRead> =>
    readManifest(name).then(
        (manifest) => (manifest ? { manifest } : { manifest, problem: { field: 'manifest' as const } }),
        (e) => ({ manifest: null, problem: { field: 'manifest' as const, reason: manifestReadReason(e) } })
    );

// A scan can supply the display version. Only the individual read provides
// dependencies, service management, theme and validation information.
// An absent read clears those fields in a previously installed detail tab.
export function installedFields(name: string, read?: InstalledRead, icons?: Record<string, string>, scannedVersion = '') {
    const manifest = read?.manifest;
    return {
        installed_frontend: !!read,
        installed_version: manifest ? installedVersionOf(manifest) : scannedVersion,
        installed_packageService: manifest?.packageService,
        installed_theme: !!read && declaresTheme(name, manifest),
        installed_icon: read ? installedIconOf(name, icons) : undefined,
        ...installedMeta(manifest),
        ...(read?.problem && { installed_invalid: read.problem, installed_needsUnread: true }),
    };
}

/**
 * `APP_INFO.installed_icon` for one installed package — the three-valued rule in
 * one place (issue #1452).
 *
 *   map given, key present → the file name  ('icon.svg')
 *   map given, key absent  → `''`           the scan looked; there is no icon
 *   no map                 → `undefined`    unknown; the icon chain guesses
 *
 * Exported because `usePkgCommand` has to apply the SAME rule when it refreshes
 * the open detail tab after an install: two spellings of it would let the list row
 * and the detail pane disagree about the very package that just changed.
 */
export const installedIconOf = (name: string, installedIcons?: Record<string, string>): string | undefined =>
    installedIcons ? (Object.prototype.hasOwnProperty.call(installedIcons, name) ? installedIcons[name] : '') : undefined;
