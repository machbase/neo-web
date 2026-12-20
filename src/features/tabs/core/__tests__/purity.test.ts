import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as ts from 'typescript';

const root = resolve(__dirname, '..');

function sources(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const name = join(directory, entry.name);
        if (entry.isDirectory()) return sources(name);
        return /\.[cm]?[jt]sx?$/.test(name) && !name.endsWith('.test.ts') ? [name] : [];
    });
}

const files = sources(root);
const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2021,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    lib: ['lib.es2021.d.ts'],
    types: [],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
};

// Every edge must end at another audited source. This also prevents a local
// barrel from hiding React, Recoil, Zustand, fileWriteQueue, axios or an API.
function forbiddenEdges(source: ts.SourceFile): string[] {
    const failures: string[] = [];
    function check(specifier: ts.Node | undefined) {
        if (!specifier || !ts.isStringLiteralLike(specifier)) {
            failures.push('dynamic module name');
            return;
        }
        const name = specifier.text;
        const target = name.startsWith('.')
            ? ts.resolveModuleName(name, source.fileName, options, ts.sys).resolvedModule
            : undefined;
        if (!target || !files.includes(target.resolvedFileName) || /(^|\/)fileWriteQueue(\.|$)/.test(name)) {
            failures.push(name);
        }
    }
    function visit(node: ts.Node) {
        if (ts.isImportDeclaration(node)) check(node.moduleSpecifier);
        if (ts.isExportDeclaration(node) && node.moduleSpecifier) check(node.moduleSpecifier);
        if (ts.isExternalModuleReference(node)) check(node.expression);
        if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) check(node.argument.literal);
        if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
            || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) check(node.arguments[0]);
        ts.forEachChild(node, visit);
    }
    visit(source);
    return failures;
}

it('audits the complete core import graph and type-checks without DOM, network or Node globals', () => {
    expect(files).toContain(join(root, 'rules', 'index.ts'));
    const program = ts.createProgram(files, options);
    const violations = files.flatMap(file => forbiddenEdges(program.getSourceFile(file)!)
        .map(edge => `${file} -> ${edge}`));
    expect(violations).toEqual([]);
    expect(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([]);
});

it('detects type imports, re-exports, relative escapes, static and computed imports', () => {
    const source = ts.createSourceFile(join(root, 'example.ts'), `
        import React from 'react';
        import type { Atom } from 'recoil';
        export * from 'zustand';
        export { write } from '../../../api/repository/fileWriteQueue';
        type Response = import('axios').Response;
        const api = require('@/api');
        import('@/recoil');
        import('@/components/Tab');
        import(path);
    `, ts.ScriptTarget.ES2021);
    expect(forbiddenEdges(source)).toEqual([
        'react', 'recoil', 'zustand', '../../../api/repository/fileWriteQueue', 'axios',
        '@/api', '@/recoil', '@/components/Tab', 'dynamic module name',
    ]);
});
