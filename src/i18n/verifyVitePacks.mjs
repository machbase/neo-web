import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { brotliCompressSync, deflateSync, gunzipSync, gzipSync } from 'node:zlib';
import { build, createServer, preview } from 'vite';

const base = process.argv[2];
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vite-packs-')));
const entry = join(root, 'entry.js');
const file = join(root, 'src/i18n/locales/ko.json');
const config = { configFile: resolve('vite.config.ts'), root, base, logLevel: 'silent', publicDir: false };
const listen = { host: '127.0.0.1', port: 0 };
const origin = server => 'http://127.0.0.1:' + server.httpServer.address().port;
const source = () => Buffer.from(JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function verify(server, modulePath) {
    const url = origin(server) + server.config.base + modulePath;
    const script = await (await fetch(url)).text();
    const { baseUrl, manifest: { ko } } = await import('data:text/javascript;base64,' + Buffer.from(script).toString('base64'));
    const response = await fetch(origin(server) + baseUrl + ko.path + '?v=' + ko.version);
    assert.equal(response.status, 200, response.url);
    const raw = Buffer.from(await response.arrayBuffer());
    const bytes = raw[0] === 31 && raw[1] === 139 ? gunzipSync(raw) : raw;
    assert.equal(bytes.length, ko.bytes, response.url);
    assert.equal(hash(bytes), ko.version);
    assert.equal(ko.version, hash(source()));
    assert.equal(baseUrl, server.config.base);
}

async function verifyWatcher(server, virtual) {
    const url = origin(server) + server.config.base + 'i18n/ko.json.gz';
    // Wait for the actual filesystem watcher, including chokidar's atomic unlink delay.
    async function waitForAsset(expected) {
        for (let attempt = 0; attempt < 100; attempt++) {
            const response = await fetch(url);
            const body = Buffer.from(await response.arrayBuffer());
            if (expected === null ? response.status === 404 : response.ok && hash(gunzipSync(body)) === expected) return;
            await delay(40);
        }
        assert.fail('Vite did not update ' + url + ' to ' + expected);
    }
    for (let i = 0; i < 100 && !Object.values(server.watcher.getWatched()).some(files => files.includes('ko.json')); i++) {
        await delay(40);
    }
    const original = source();
    const updated = JSON.parse(original);
    updated.login.user.placeholder += '!';
    writeFileSync(file, JSON.stringify(updated));
    await waitForAsset(hash(source()));
    await verify(server, virtual);
    rmSync(file);
    await waitForAsset(null);
    writeFileSync(file, original);
    await waitForAsset(hash(original));
    await verify(server, virtual);
}

try {
    cpSync('src/i18n/locales', join(root, 'src/i18n/locales'), { recursive: true });
    writeFileSync(entry, "export { baseUrl, manifest } from 'virtual:language-packs';");
    const dev = await createServer({ ...config, server: { ...listen, watch: { usePolling: true, interval: 50 } }, optimizeDeps: { noDiscovery: true } });
    try {
        await dev.listen();
        const virtual = '@id/__x00__virtual:language-packs';
        await verify(dev, virtual);
        if (base === '/') await verifyWatcher(dev, virtual);
    } finally { await dev.close(); }
    await build({ ...config, build: { rollupOptions: {
        input: entry, preserveEntrySignatures: 'strict', output: { entryFileNames: 'entry.js' },
    } } });
    const built = await preview({ ...config, preview: listen });
    try { await verify(built, 'entry.js'); }
    finally { await built.close(); }

    if (base === '/') {
        // Negative check 1: a Web Worker inlining an optional locale pack must fail the build.
        const workerEntry = join(root, 'worker-entry.js');
        const workerScript = join(root, 'worker.js');
        writeFileSync(workerEntry, "export const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });");
        writeFileSync(workerScript, "self.onmessage = e => postMessage(new URL(`./src/i18n/locales/${e.data}.json?inline`, import.meta.url).href);");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-worker', rollupOptions: { input: workerEntry } } }),
            /Language asset included in JS|leaked into output/i,
        );

        // Negative check 2: a Web Worker importing a single section via wildcard glob must fail the build.
        const partialWorkerEntry = join(root, 'partial-worker-entry.js');
        const partialWorkerScript = join(root, 'partial-worker.js');
        writeFileSync(partialWorkerEntry, "export const w = new Worker(new URL('./partial-worker.js', import.meta.url), { type: 'module' });");
        writeFileSync(partialWorkerScript, "const data = import.meta.glob('./src/i18n/*/*.json', { eager: true, import: 'login' }); self.onmessage = e => postMessage(data[e.data]);");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-worker-partial', rollupOptions: { input: partialWorkerEntry } } }),
            /Language asset included in JS/i,
        );

        // Negative check 3: an uncompressed copy under public/i18n/ must fail the build.
        const publicDir = join(root, 'public-leak');
        mkdirSync(join(publicDir, 'i18n'), { recursive: true });
        cpSync(file, join(publicDir, 'i18n/ko.json'));
        await assert.rejects(
            build({ ...config, publicDir, build: { outDir: 'dist-public', rollupOptions: { input: entry, preserveEntrySignatures: 'strict' } } }),
            /Unexpected file in i18n output directory/i,
        );

        // Negative check 4: inlining a prebuilt compressed ko.json.gz into JS must fail the build.
        const gzCopy = join(root, 'src/i18n/ko.json.gz');
        cpSync(join(root, 'dist/i18n/ko.json.gz'), gzCopy);
        const gzEntry = join(root, 'gz-entry.js');
        writeFileSync(gzEntry, "import pack from './src/i18n/ko.json.gz?url&inline'; export const leaked = pack;");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-gz', rollupOptions: { input: gzEntry, preserveEntrySignatures: 'strict' } } }),
            /Compressed language pack included in JS|leaked into output/i,
        );

        // Negative check 5: recompressing ko.json with a different gzip level outside src/i18n/ and inlining must fail.
        const recompressedDir = join(root, 'src/assets/packs');
        mkdirSync(recompressedDir, { recursive: true });
        writeFileSync(join(recompressedDir, 'ko.json.gz'), gzipSync(source()));
        const recompressedEntry = join(root, 'recompressed-gz-entry.js');
        writeFileSync(recompressedEntry, "export const leaked = new URL('./src/assets/packs/ko.json.gz?inline', import.meta.url).href;");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-gz-recompressed', rollupOptions: { input: recompressedEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );

        // Negative check 6: inlining ko.json inside a CSS bundle via url(...?inline) must fail.
        const cssEntry = join(root, 'css-entry.js');
        writeFileSync(join(root, 'leak.css'), '.example { background-image: url("./src/i18n/locales/ko.json?inline"); }');
        writeFileSync(cssEntry, "import './leak.css'; export const ok = 1;");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-css', rollupOptions: { input: cssEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );

        // Negative checks 7–15: encoded/wrapped/compressed/escaped public/ leaks and partial copied-JSON globs must fail.
        const compact = source();
        const gzipped = gzipSync(compact);
        const wrappedGzipBase64 = gzipped.toString('base64').match(/.{1,76}/g).join('\n');
        const escapedJs = 'window.leaked = ' + JSON.stringify(compact.toString('utf8')).replace(/[^\x00-\x7f]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')) + ';';
        for (const [label, fileName, payload] of [
            ['html', 'help.html', `<script>const p="data:application/gzip;base64,${gzipped.toString('base64')}";</script>`],
            ['txt', 'pack.txt', compact.toString('base64')],
            ['pretty', 'with-space.json', '\n' + JSON.stringify(JSON.parse(compact.toString('utf8')), null, 2)],
            ['wrapped-b64', 'guide.txt', wrappedGzipBase64],
            ['html-gz', 'guide.html.gz', gzipSync(Buffer.from(`<html><script>window.p=${compact.toString('utf8')}</script></html>`))],
            ['json-gz', 'guide.json.gz', gzipSync(Buffer.from(JSON.stringify({ wrapped: JSON.parse(compact.toString('utf8')) })))],
            ['bom-gz', 'bom.json.gz', gzipSync(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), compact]))],
            ['escaped-js', 'lang-escaped.js', escapedJs],
            ['brotli', 'lang.json.br', brotliCompressSync(compact)],
            ['deflate', 'help.json.deflate', deflateSync(compact)],
            ['brotli-bin', 'locale.bin', brotliCompressSync(compact)],
            ['uri-html', 'manual.html', `<b data-pack="data:application/json,${encodeURIComponent(compact.toString('utf8'))}">x</b>`],
        ]) {
            const pub = join(root, `public-${label}`);
            mkdirSync(pub, { recursive: true });
            writeFileSync(join(pub, fileName), payload);
            await assert.rejects(
                build({ ...config, publicDir: pub, build: { outDir: `dist-${label}`, rollupOptions: { input: entry, preserveEntrySignatures: 'strict' } } }),
                /leaked into output/i,
            );
        }

        // Negative check 16–20: Base64URL gzip, URL-encoded data URI, inline Brotli (entry + worker), and partial copied-JSON globs.
        const b64UrlEntry = join(root, 'b64url-entry.js');
        writeFileSync(b64UrlEntry, `export const leaked = ${JSON.stringify(gzipped.toString('base64url'))};`);
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-b64url', rollupOptions: { input: b64UrlEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );

        const uriJsEntry = join(root, 'uri-entry.js');
        writeFileSync(uriJsEntry, `export const leaked = ${JSON.stringify('data:application/json,' + encodeURIComponent(compact.toString('utf8')))};`);
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-uri-js', rollupOptions: { input: uriJsEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );

        const brBytes = brotliCompressSync(compact);
        writeFileSync(join(root, 'data.br'), brBytes);
        const brEntry = join(root, 'br-entry.js');
        writeFileSync(brEntry, "import pack from './data.br?url&inline'; export const leaked = pack;");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-br-inline', rollupOptions: { input: brEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );

        const brWorkerEntry = join(root, 'br-worker-entry.js');
        writeFileSync(join(root, 'br-worker.js'), "import pack from './data.br?url&inline'; self.postMessage(pack);");
        writeFileSync(brWorkerEntry, "export const w = new Worker(new URL('./br-worker.js', import.meta.url), { type: 'module' });");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-br-worker', rollupOptions: { input: brWorkerEntry } } }),
            /leaked into output/i,
        );

        cpSync(file, join(root, 'backup-copy.json'));
        const globCopyEntry = join(root, 'glob-copy-entry.js');
        writeFileSync(globCopyEntry, "export const leaked = import.meta.glob('./backup*.json', { eager: true, import: 'login' });");
        await assert.rejects(
            build({ ...config, build: { outDir: 'dist-glob-copy', rollupOptions: { input: globCopyEntry, preserveEntrySignatures: 'strict' } } }),
            /leaked into output/i,
        );
    }
} finally { rmSync(root, { recursive: true, force: true }); }
