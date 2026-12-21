import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildPacks, isLocaleFile } from '../../scripts/languagePacks';
import { builtIn, packs, packPath } from './languages';

const root = process.cwd();

// Vite needs Node's native ESM loader and HTTP stack outside the jsdom sandbox.
test.each(['/web/ui', '/web/ui/', '/'])('Vite dev and preview serve the verified virtual module asset at base %s', (base) => {
    execFileSync(process.execPath, [join(__dirname, 'verifyVitePacks.mjs'), base], { timeout: 30000 });
}, 35000);

test('every registered optional language is emitted as a gzip of compact JSON, and the default never is', () => {
    const { assets, manifest } = buildPacks(root);
    expect(Object.keys(manifest)).toEqual(packs.map(({ code }) => code));
    expect(assets.size).toEqual(packs.length + 1);
    expect(assets.has(packPath(builtIn))).toBe(false);
    expect(JSON.parse(assets.get('i18n/packManifest.json')!.toString())).toEqual(manifest);
    for (const item of packs) {
        const source = Buffer.from(JSON.stringify(JSON.parse(readFileSync(join(__dirname, 'locales', item.code + '.json'), 'utf8'))));
        expect(manifest[item.code]).toEqual({ version: createHash('sha256').update(source).digest('hex'), bytes: source.byteLength, path: packPath(item) });
        expect(gunzipSync(assets.get(packPath(item))!).equals(source)).toBe(true);
    }
});

test('supports additional packs and custom paths while rejecting case collisions, folders, and invalid names', () => {
    const workspace = mkdtempSync(join(root, 'node_modules', 'pack-build-'));
    try {
        const directory = join(workspace, 'src/i18n/locales');
        mkdirSync(directory, { recursive: true });
        const files = ['en.json', 'JA.json', 'ja.JSON.tmp', 'zh.json', 'es.json'];
        for (const file of files) writeFileSync(join(directory, file), '{"simple":"{{name}}"}');
        const a = { code: 'ja', name: '日本語', htmlLang: 'ja', locale: 'ja-JP' };
        const b = { code: 'zh', name: '中文', htmlLang: 'zh', locale: 'zh-CN', packPath: 'i18n/extra/text.json.gz' };
        expect(() => buildPacks(workspace, [a, b])).toThrow('Missing locale');
        mkdirSync(join(directory, 'de.json'));
        expect(() => buildPacks(workspace, [{ ...a, code: 'de' }])).toThrow('Missing locale');
        rmSync(join(directory, 'JA.json'));
        writeFileSync(join(directory, 'ja.json'), '{"simple":"{{name}}"}');
        expect([...buildPacks(workspace, [a, b]).assets.keys()]).toEqual(['i18n/ja.json.gz', b.packPath, 'i18n/packManifest.json']);
        const before = buildPacks(workspace, [a, b]).manifest;
        writeFileSync(join(directory, 'ja.json'), '{ "simple":   "{{name}}" }\n');
        expect(buildPacks(workspace, [a, b]).manifest).toEqual(before);
        expect(() => buildPacks(workspace, [a, a])).toThrow('Duplicate');
        expect(() => buildPacks(workspace, [builtIn])).toThrow('Duplicate');
        expect(() => buildPacks(workspace, [a, { ...b, packPath: 'i18n/JA.json.gz' }])).toThrow('Duplicate');
        expect(() => buildPacks(workspace, [{ ...a, packPath: '../other.json.gz' }])).toThrow('invalid path');
        writeFileSync(join(directory, 'ja.json'), '{"simple":"wrong"}');
        expect(() => buildPacks(workspace, [a])).toThrow('simple');
    } finally {
        rmSync(workspace, { recursive: true, force: true });
    }
});

test.each(['pt-br', 'zz-PSEUDO', 'iw', 'en-UK', 'en_US', '../ko'])('rejects a non-canonical or invalid registry code %s before looking it up', (code) => {
    expect(() => buildPacks(root, [{ ...builtIn, code }])).toThrow('invalid language');
});

test('locale watcher compares Windows and POSIX separators and ignores sibling directories', () => {
    expect(isLocaleFile('C:\\project', 'C:/project/src/i18n/locales/ko.json')).toBe(true);
    expect(isLocaleFile('C:/project', 'C:\\project\\src\\i18n\\locales\\ko.json')).toBe(true);
    expect(isLocaleFile('C:\\project', 'C:/project/src/i18n/locales-old/ko.json')).toBe(false);
});
