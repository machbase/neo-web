import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { brotliDecompressSync, gunzipSync, gzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { builtIn, isValidPackPath, packs, packPath, validateLanguageRegistry, type Language } from '../src/i18n/languages';
import { validateBundle } from '../src/i18n/schema';

const virtualId = 'virtual:language-packs';
const resolvedId = '\0' + virtualId;
const manifestPath = 'i18n/packManifest.json';
export const normalizePackBase = (base: string) => new URL(base, 'http://localhost').pathname.replace(/\/*$/, '/');
const normalizedPath = (file: string) => path.resolve(file).replaceAll('\\', '/');
const localeDirectory = (root: string) => path.resolve(root, 'src/i18n/locales');
export const isLocaleFile = (root: string, file: string) =>
    path.posix.dirname(normalizedPath(file)) === normalizedPath(localeDirectory(root));
class MissingLocale extends Error {}

function collectStrings(value: unknown, out: Set<string>) {
    if (typeof value === 'string') {
        out.add(value);
    } else if (Array.isArray(value)) {
        for (const item of value) collectStrings(item, out);
    } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) collectStrings(item, out);
    }
}

export function buildPacks(root: string, entries: readonly Language[] = packs) {
    validateLanguageRegistry([builtIn, ...entries]);
    const directory = localeDirectory(root);
    const files = readdirSync(directory, { withFileTypes: true }).filter((item) => item.isFile()).map((item) => item.name);
    const read = (code: string) => {
        const file = code + '.json';
        if (!files.includes(file)) throw new MissingLocale('Missing locale file ' + file);
        return readFileSync(path.join(directory, file));
    };
    const reference = JSON.parse(read(builtIn.code).toString('utf8'));
    const referenceStrings = new Set<string>();
    collectStrings(reference, referenceStrings);
    const manifest: Record<string, { version: string; bytes: number; path: string }> = {};
    const assets = new Map<string, Buffer>();
    const paths = new Set<string>();
    const fingerprints: Fingerprint[] = [];
    for (const language of entries) {
        const { code, locale } = language;
        const fileName = packPath(language);
        if (!isValidPackPath(fileName) || paths.has(fileName.toLowerCase())) throw new Error('Duplicate or invalid path ' + fileName);
        const rawBytes = read(code);
        const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
        validateBundle(data, reference, locale);
        const source = Buffer.from(JSON.stringify(data));
        const gzipBytes = gzipSync(source, { level: 9 });
        const rawSha256 = createHash('sha256').update(rawBytes).digest('hex');
        const compactSha256 = createHash('sha256').update(source).digest('hex');
        manifest[code] = { version: compactSha256, bytes: source.byteLength, path: fileName };
        assets.set(fileName, gzipBytes);
        paths.add(fileName.toLowerCase());
        const packStrings = new Set<string>();
        collectStrings(data, packStrings);
        const phrases = [...packStrings]
            .filter((text) => text.length >= 16 && [...text].some((ch) => ch.charCodeAt(0) > 0x7f) && !referenceStrings.has(text))
            .slice(0, 24);
        fingerprints.push({
            code,
            rawBytes,
            compactBytes: source,
            rawSha256,
            compactSha256,
            base64: [rawBytes.toString('base64'), source.toString('base64'), gzipBytes.toString('base64')],
            phrases,
        });
    }
    assets.set(manifestPath, Buffer.from(JSON.stringify(manifest)));
    return { manifest, assets, fingerprints };
}

function walkOutputFiles(dir: string, prefix = ''): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkOutputFiles(full, rel));
        else if (entry.isFile()) out.push(rel);
    }
    return out;
}

type Fingerprint = {
    code: string;
    rawBytes: Buffer;
    compactBytes: Buffer;
    rawSha256: string;
    compactSha256: string;
    base64: string[];
    phrases: string[];
};

const DATA_URL_BASE64 = /data:[^;,\s"'`)]+;base64,([A-Za-z0-9+/_-]{64,}={0,2})/g;
const DATA_URL_PLAIN = /data:[^;,\s"'`)]+,([^\s"'`)]{128,})/g;
const GZIP_BASE64_LITERAL = /H4sI(?:[A-Za-z0-9+/_-]|(?:\r?\n[ \t]*)){100,}={0,2}/g;
const LARGE_BASE64_LITERAL = /[A-Za-z0-9+/_-]{10000,}={0,2}/g;
const WRAPPED_BASE64_BLOCK = /(?:^[ \t]*[A-Za-z0-9+/_-]{40,}(?:={0,2})[ \t]*(?:\r?\n|$)){16,}/gm;
const TEXT_ASSET_EXT = /\.(?:[cm]?js|css|html?|txt|svg|json|xml|map|webmanifest)$/i;
const MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_INSPECT_DEPTH = 2;

function isKnownMediaBinary(bytes: Buffer): boolean {
    if (bytes.length < 4) return false;
    const b0 = bytes[0];
    const b1 = bytes[1];
    const b2 = bytes[2];
    const b3 = bytes[3];
    // PNG, JPEG, GIF, WOFF/WOFF2, TTF/OTF, ICO, PDF
    return (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47)
        || (b0 === 0xff && b1 === 0xd8 && b2 === 0xff)
        || (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38)
        || (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && (b3 === 0x46 || b3 === 0x32))
        || (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00)
        || (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f)
        || (b0 === 0x00 && b1 === 0x00 && b2 === 0x01 && b3 === 0x00)
        || (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46);
}

function isZlibHeader(bytes: Buffer): boolean {
    if (bytes.length < 2) return false;
    const cmf = bytes[0];
    const flg = bytes[1];
    return (cmf & 0x0f) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flg) % 31 === 0);
}

function sha256Hex(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function stripUtf8Bom(bytes: Buffer): Buffer {
    return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
        ? bytes.subarray(3)
        : bytes;
}

function firstNonWhitespaceByte(bytes: Buffer): number | undefined {
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return b;
    }
    return undefined;
}

function decodeBase64Flexible(raw: string): Buffer {
    const cleaned = raw.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
    const pad = (4 - (cleaned.length % 4)) % 4;
    return Buffer.from(cleaned + '='.repeat(pad), 'base64');
}

function decodeUnicodeEscapes(text: string): string {
    return text.replace(/\\u(?:\{([0-9a-fA-F]{1,6})\}|([0-9a-fA-F]{4}))/g, (raw, braced?: string, quad?: string) => {
        if (braced) {
            const cp = parseInt(braced, 16);
            return cp <= 0x10ffff ? String.fromCodePoint(cp) : raw;
        }
        return String.fromCharCode(parseInt(quad!, 16));
    });
}

function matchesUncompressedPack(bytes: Buffer, fingerprints: readonly Fingerprint[]): string | undefined {
    const stripped = stripUtf8Bom(bytes);
    const digest = sha256Hex(stripped);
    for (const fp of fingerprints) {
        if (digest === fp.rawSha256 || digest === fp.compactSha256) return fp.code;
    }
    if (stripped.length > 2 && firstNonWhitespaceByte(stripped) === 0x7b) {
        try {
            const compact = Buffer.from(JSON.stringify(JSON.parse(stripped.toString('utf8'))));
            const compactDigest = sha256Hex(compact);
            for (const fp of fingerprints) {
                if (compactDigest === fp.compactSha256) return fp.code;
            }
        } catch { /* Not JSON. */ }
    }
    return undefined;
}

function isTextLikeOutput(fileName: string, bytes: Buffer): boolean {
    if (TEXT_ASSET_EXT.test(fileName)) return true;
    const sampleLen = Math.min(bytes.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
        if (bytes[i] === 0) return false;
    }
    return sampleLen > 0;
}

function checkTextForLeak(fileName: string, content: string, fingerprints: readonly Fingerprint[], fail: (message: string) => never, depth = 0) {
    const decodedEscapes = content.includes('\\u') ? decodeUnicodeEscapes(content) : undefined;
    for (const fp of fingerprints) {
        if (
            fp.base64.some((encoded) => content.includes(encoded))
            || fp.phrases.some((phrase) => content.includes(phrase) || (decodedEscapes?.includes(phrase) ?? false))
        ) {
            fail(`Language pack (${fp.code}) leaked into output: ${fileName}`);
        }
    }
    if (depth >= MAX_INSPECT_DEPTH) return;
    for (const match of content.matchAll(DATA_URL_BASE64)) {
        checkBytesForLeak(fileName, decodeBase64Flexible(match[1]), fingerprints, fail, depth + 1);
    }
    for (const match of content.matchAll(DATA_URL_PLAIN)) {
        if (match[0].includes(';base64,')) continue;
        let decoded: string | undefined;
        try { decoded = decodeURIComponent(match[1]); } catch { /* Malformed percent-encoding. */ }
        if (decoded) checkBytesForLeak(fileName, Buffer.from(decoded, 'utf8'), fingerprints, fail, depth + 1);
    }
    for (const match of content.matchAll(GZIP_BASE64_LITERAL)) {
        checkBytesForLeak(fileName, decodeBase64Flexible(match[0]), fingerprints, fail, depth + 1);
    }
    for (const match of content.matchAll(LARGE_BASE64_LITERAL)) {
        checkBytesForLeak(fileName, decodeBase64Flexible(match[0]), fingerprints, fail, depth + 1);
    }
    for (const match of content.matchAll(WRAPPED_BASE64_BLOCK)) {
        checkBytesForLeak(fileName, decodeBase64Flexible(match[0]), fingerprints, fail, depth + 1);
    }
}

function checkBytesForLeak(fileName: string, bytes: Buffer, fingerprints: readonly Fingerprint[], fail: (message: string) => never, depth = 0) {
    const direct = matchesUncompressedPack(bytes, fingerprints);
    if (direct) fail(`Language pack (${direct}) leaked into output: ${fileName}`);
    const textLike = isTextLikeOutput(depth === 0 ? fileName : '', bytes);
    if (textLike) {
        checkTextForLeak(fileName, bytes.toString('utf8'), fingerprints, fail, depth);
    }
    if (depth >= MAX_INSPECT_DEPTH || bytes.length < 16) return;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        let inflated: Buffer | undefined;
        try {
            inflated = gunzipSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
        } catch { /* Not a valid gzip stream. */ }
        if (inflated) {
            checkBytesForLeak(fileName.replace(/\.gz$/i, ''), inflated, fingerprints, fail, depth + 1);
            return;
        }
    }
    if (isZlibHeader(bytes) || /\.deflate$/i.test(fileName)) {
        let inflated: Buffer | undefined;
        try {
            inflated = inflateSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
        } catch {
            if (/\.deflate$/i.test(fileName)) {
                try { inflated = inflateRawSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES }); } catch { /* Not raw deflate. */ }
            }
        }
        if (inflated) {
            checkBytesForLeak(fileName.replace(/\.deflate$/i, ''), inflated, fingerprints, fail, depth + 1);
            return;
        }
    }
    if ((/\.br$/i.test(fileName) || depth > 0 || !textLike) && !isKnownMediaBinary(bytes)) {
        let inflated: Buffer | undefined;
        try {
            inflated = brotliDecompressSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
        } catch { /* Not a valid Brotli stream. */ }
        if (inflated) checkBytesForLeak(fileName.replace(/\.br$/i, ''), inflated, fingerprints, fail, depth + 1);
    }
}

function checkImportedLocaleModules(
    moduleIds: Iterable<string>,
    root: string,
    fingerprints: readonly Fingerprint[],
    fail: (message: string) => never,
) {
    const directory = realpathSync(localeDirectory(root));
    const i18nRoot = path.dirname(directory);
    for (const id of moduleIds) {
        const file = id.split(/[?#]/)[0];
        if (!path.isAbsolute(file) || !/\.(?:json(?:\.(?:gz|br|deflate))?|gz|br|deflate)$/i.test(file) || !existsSync(file)) continue;
        const resolved = realpathSync(file);
        const dir = path.dirname(resolved);
        const baseName = path.basename(resolved);
        if (dir === directory && baseName === builtIn.code + '.json') continue;
        if (dir === directory) {
            fail('Language asset included in JS: ' + id);
        }
        if (/\.json\.(?:gz|br|deflate)$/i.test(resolved) && (dir === i18nRoot || dir.startsWith(i18nRoot + path.sep))) {
            fail('Compressed language pack included in JS: ' + id);
        }
        // Inspect arbitrary JSON/compressed modules before tree-shaking or base64 inlining (e.g. partial glob or *.br?url&inline).
        checkBytesForLeak(resolved, readFileSync(resolved), fingerprints, fail);
    }
}

function localeModuleGuard(getRoot: () => string, getFingerprints: () => readonly Fingerprint[]): Plugin {
    return {
        name: 'neo-language-packs-module-guard',
        generateBundle() {
            checkImportedLocaleModules(this.getModuleIds(), getRoot(), getFingerprints(), (message) => this.error(message));
        },
    };
}

// Dev and production derive both the virtual module and every asset from the
// same bytes. No prebuild step, generated source files or stale public/ copies.
export function languagePacks(): Plugin {
    let root: string;
    let base: string;
    let outDirConfig = 'dist';
    let snapshot: ReturnType<typeof buildPacks> | undefined;
    const current = () => snapshot ??= buildPacks(root);
    return {
        name: 'neo-language-packs',
        config() {
            return {
                worker: {
                    plugins: () => [localeModuleGuard(() => root, () => current().fingerprints)],
                },
            };
        },
        configResolved(config) {
            root = config.root;
            base = normalizePackBase(config.base);
            outDirConfig = config.build.outDir;
        },
        buildStart() {
            snapshot = undefined;
            for (const { code } of [builtIn, ...packs]) this.addWatchFile(path.join(localeDirectory(root), code + '.json'));
        },
        resolveId(id) {
            if (id === virtualId) return resolvedId;
        },
        load(id) {
            if (id === resolvedId) {
                return 'export const baseUrl = ' + JSON.stringify(base) + '; export const manifest = ' + JSON.stringify(current().manifest) + ';';
            }
        },
        configureServer(server) {
            // handleHotUpdate only receives changes. Editors may also unlink and recreate a file.
            server.watcher.on('all', (event, file) => {
                if (!['change', 'add', 'unlink'].includes(event) || !isLocaleFile(root, file)) return;
                snapshot = undefined;
                const module = server.moduleGraph.getModuleById(resolvedId);
                if (module) server.moduleGraph.invalidateModule(module);
                server.ws.send({ type: 'full-reload' });
            });
            server.middlewares.use((req, res, next) => {
                const pathname = req.url?.split('?')[0];
                if (!pathname?.startsWith(base + 'i18n/')) return next();
                const name = pathname.slice(base.length);
                let asset: Buffer | undefined;
                try { asset = current().assets.get(name); }
                catch (error) {
                    if (!(error instanceof MissingLocale)) return next(error);
                }
                if (!asset) {
                    res.statusCode = 404;
                    return res.end();
                }
                res.setHeader('Content-Type', name === manifestPath ? 'application/json' : 'application/gzip');
                res.setHeader('Cache-Control', 'no-cache');
                res.end(asset);
            });
        },
        generateBundle(_options, bundle) {
            // Rollup resolves aliases before this hook. Include tree-shaken imports
            // and compare real paths as the project root may be a symlink.
            const built = current();
            const fail = (message: string): never => this.error(message);
            checkImportedLocaleModules(this.getModuleIds(), root, built.fingerprints, fail);
            // Also catch asset-URL / ?inline / Web Worker bypasses (e.g. `new URL('./locales/ko.json?inline', import.meta.url)`
            // or emitted uncompressed locale JSON assets outside i18n/).
            for (const output of Object.values(bundle)) {
                if (output.type === 'chunk') {
                    checkTextForLeak(output.fileName, output.code, built.fingerprints, fail);
                } else if (!output.fileName.startsWith('i18n/')) {
                    const bytes = typeof output.source === 'string' ? Buffer.from(output.source, 'utf8') : Buffer.from(output.source);
                    checkBytesForLeak(output.fileName, bytes, built.fingerprints, fail);
                }
            }
            for (const [fileName, source] of built.assets) this.emitFile({ type: 'asset', fileName, source });
        },
        writeBundle(outputOptions) {
            const outDir = outputOptions.dir ?? path.resolve(root, outDirConfig);
            const built = current();
            const fail = (message: string): never => this.error(message);
            for (const rel of walkOutputFiles(outDir)) {
                const full = path.join(outDir, rel);
                if (rel.startsWith('i18n/')) {
                    if (!built.assets.has(rel)) {
                        fail(`Unexpected file in i18n output directory: ${rel}`);
                    }
                    continue;
                }
                checkBytesForLeak(rel, readFileSync(full), built.fingerprints, fail);
            }
        },
    };
}
