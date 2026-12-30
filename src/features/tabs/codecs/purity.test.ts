import * as path from 'node:path';
import * as ts from 'typescript';

const src = path.resolve(__dirname, '../../..');
const root = path.dirname(src);
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
const defaults = path.join(src, 'components/dashboard/variable/defaultVariables.ts');
const codecs = ts.sys.readDirectory(
    __dirname,
    ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'],
    ['**/*.test.*', '**/*.spec.*'],
);
const entries = [...codecs, defaults];
const leaves = (dir: string) => ts.sys.readDirectory(path.join(src, dir), ['.ts', '.tsx', '.js', '.jsx'], ['**/*.test.*', '**/*.spec.*']);
const pureDashboard = [
    ...leaves('utils/dashboardTypes'), ...leaves('extensions/base'),
    ...['utils/dashboardVariableText.ts', 'utils/dashboardTimeMinMax.ts', 'utils/dashboardBaseMinMax.ts',
        'utils/panelLoadError.ts', 'utils/TqlGenerator/MAP/types.ts', 'dashboardRuntime/panelTrigger.ts',
        'dashboardRuntime/boardClock.ts', 'dashboardRuntime/panelRange.ts',
        'extensions/points/dashboardPanels.ts', 'extensions/jobTypes.ts'].map(file => path.join(src, file)),
];

function browserGlobals(file: string, source: string) {
    const names = new Set<string>();
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
        if (ts.isIdentifier(node) && /^(window|document|navigator|localStorage|sessionStorage|location|history|fetch|WebSocket|XMLHttpRequest|EventSource|HTMLElement|globalThis|indexedDB|requestAnimationFrame|cancelAnimationFrame|ResizeObserver|MutationObserver|IntersectionObserver)$/.test(node.text)) {
            names.add(node.text);
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return [...names];
}

// Follow runtime imports, including barrels, side effects, require() and import(). TS-only model
// references in existing dependencies disappear at emit (§2). Check even type imports in our files.
// Some utilities use .tsx without rendering anything. JSX itself imports react/jsx-runtime.
function inspectImports(roots: string[], readFile = ts.sys.readFile, strict = false) {
    const seen = new Set<string>();
    const failures: string[] = [];
    function visit(file: string, parents: string[]) {
        if (seen.has(file)) return;
        seen.add(file);
        const name = path.relative(src, file).split(path.sep).join('/');
        const chain = [...parents, name];
        if (/(^|\/)(api|recoil|design-system)(\/|$)|(^|\/)fileWriteQueue\b|(^|\/)components\/.*\.[jt]sx$/.test(name)) {
            failures.push(chain.join(' -> '));
            return;
        }
        if (strict && /^(features\/tabs\/|dashboardRuntime\/(?!(panelTrigger|boardClock|panelRange)\.ts$)|hooks\/|extensions\/host\/|components\/dashboard\/)/.test(name)) {
            failures.push(chain.join(' -> '));
            return;
        }
        const source = readFile(file);
        if (source === undefined) throw new Error('Missing file ' + file);
        const js = ts.transpileModule(source, {
            fileName: file,
            compilerOptions: { ...options, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        }).outputText;
        if (/\b(fetch|WebSocket|XMLHttpRequest|EventSource)\s*\(/.test(js)) failures.push(chain.join(' -> '));
        const imports = ts.preProcessFile(js, true, true).importedFiles;
        if (strict) {
            for (const global of browserGlobals(file, source)) failures.push([...chain, global].join(' -> '));
        }
        if (strict || entries.includes(file)) imports.push(...ts.preProcessFile(source, true, true).importedFiles);
        for (const specifier of new Set(imports.map(item => item.fileName))) {
            // Only these external libraries are used by the existing format / version helpers.
            if (specifier === 'moment' || specifier === 'semver') continue;
            const resolved = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule;
            if (!resolved || resolved.isExternalLibraryImport) {
                failures.push([...chain, specifier].join(' -> '));
            } else {
                visit(resolved.resolvedFileName, chain);
            }
        }
    }
    roots.forEach(file => visit(file, []));
    return failures;
}

it('checks every codec and the extracted defaults for transitive UI, store and network dependencies', () => {
    expect(codecs).toContain(path.join(__dirname, 'index.ts'));
    expect(inspectImports(entries)).toEqual([]);
});

it('detects forbidden dependencies behind a re-export, including require and dynamic imports', () => {
    const entry = path.join(__dirname, 'index.ts');
    const target = path.join(__dirname, 'textCodec.ts');
    const failures = inspectImports([entry], file => {
        if (file === entry) return "export * from './textCodec';";
        if (file === target) return `
            import 'react';
            import 'recoil';
            export * from 'zustand/vanilla';
            require('axios');
            import('@/api/repository/fileWriteQueue');
            import '@/recoil/recoil';
            import '@/components/dashboard/variable';
        `;
        return ts.sys.readFile(file);
    });
    for (const name of ['react', 'recoil', 'zustand/vanilla', 'axios', 'api/repository/fileWriteQueue.ts',
        'recoil/recoil.ts', 'components/dashboard/variable/index.tsx']) {
        expect(failures).toContain('features/tabs/codecs/index.ts -> features/tabs/codecs/textCodec.ts -> ' + name);
    }
});

it('keeps all dashboard core leaves pure including transitive type imports and browser globals', () => {
    expect(pureDashboard).toContain(path.join(src, 'utils/dashboardTypes/panelSpecs.ts'));
    expect(pureDashboard).toContain(path.join(src, 'extensions/base/types.ts'));
    expect(inspectImports(pureDashboard, ts.sys.readFile, true)).toEqual([]);
});

it('rejects a DOM read or a tabs type hidden behind a pure re-export', () => {
    const entry = path.join(src, 'utils/dashboardTypes/sqlTypes.ts');
    const failures = inspectImports([entry], file => {
        if (file === entry) return "export * from './variableTypes';";
        if (file.endsWith('variableTypes.ts')) return "import type { TabKind } from '@/features/tabs/core/types'; export const sample = window.location;";
        return ts.sys.readFile(file);
    }, true);
    expect(failures).toContain('utils/dashboardTypes/sqlTypes.ts -> utils/dashboardTypes/variableTypes.ts -> window');
    expect(failures).toContain('utils/dashboardTypes/sqlTypes.ts -> utils/dashboardTypes/variableTypes.ts -> features/tabs/core/types.ts');
});
