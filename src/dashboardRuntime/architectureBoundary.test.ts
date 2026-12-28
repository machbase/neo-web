import * as path from 'node:path';
import * as ts from 'typescript';

const src = path.resolve(__dirname, '..');
const root = path.dirname(src);
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
const files = ts.sys.readDirectory(src, ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'],
    ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/__mocks__/**']);
const relative = (file: string) => path.relative(src, file).split(path.sep).join('/');
const modules = new Set(files.map(relative));
type Graph = Map<string, Set<string>>;

function dependencies(file: string, source: string) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
    const edges = new Set<string>();
    function visit(node: ts.Node) {
        const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
            : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) ? node.argument.literal
            : ts.isExternalModuleReference(node) ? node.expression
            : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === 'require')) ? node.arguments[0] : undefined;
        if (specifier && ts.isStringLiteralLike(specifier)) {
            const name = specifier.text;
            if (name.startsWith('.') || name.startsWith('@/') || name.startsWith('src/') || name === '@machbase/neo-web') {
                const target = ts.resolveModuleName(name, file, options, ts.sys).resolvedModule;
                if (target && modules.has(relative(target.resolvedFileName))) edges.add(relative(target.resolvedFileName));
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return edges;
}

// Tarjan's algorithm includes self-imports. Keep the complete member set for diagnostics.
function cycles(graph: Graph) {
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const active = new Set<string>();
    const found: string[][] = [];
    function visit(file: string) {
        index.set(file, index.size);
        low.set(file, index.get(file)!);
        stack.push(file);
        active.add(file);
        for (const next of graph.get(file)!) {
            if (!index.has(next)) {
                visit(next);
                low.set(file, Math.min(low.get(file)!, low.get(next)!));
            } else if (active.has(next)) low.set(file, Math.min(low.get(file)!, index.get(next)!));
        }
        if (index.get(file) !== low.get(file)) return;
        const members: string[] = [];
        do {
            const member = stack.pop()!;
            active.delete(member);
            members.push(member);
        } while (members[members.length - 1] !== file);
        if (members.length > 1 || graph.get(file)!.has(file)) found.push(members.sort());
    }
    for (const file of graph.keys()) if (!index.has(file)) visit(file);
    return found;
}

const owned = /^(extensions\/|dashboardRuntime\/|components\/(dashboard|side\/AppStore)\/|view\/Dashboard\/|public-dashboard\/|api\/repository\/(appStore|machiot)\.ts$|utils\/([Dd]ashboard|CheckDataCompatibility|panelValidator|TqlGenerator|Chart\/TransformDataParser|bgnEndTimeRange))/;
const external = [
    ['api/core/index.ts', 'api/repository/login.ts'],
    ['design-system/components/DatePicker/index.tsx', 'design-system/components/index.ts'],
    [
        'features/tabs/core/rules/index.ts', 'features/tabs/core/rules/readonlyFileTabs.ts',
        'features/tabs/core/rules/specialTabs.ts', 'features/tabs/core/rules/structuredFileTabs.ts',
        'features/tabs/core/rules/textFileTabs.ts', 'features/tabs/core/rules/toolPageTabs.ts',
    ],
    [
        'components/tagAnalyzer/board/boardModel.ts', 'components/tagAnalyzer/board/boardReconstruction.ts',
        'components/tagAnalyzer/persistence/tazFormat.ts', 'components/tagAnalyzer/persistence/tazMigrations.ts',
        'features/tabs/codecs/tazCodec.ts',
    ],
];

const pure = /^(utils\/(dashboardTypes\/|dashboard(VariableText|TimeMinMax|BaseMinMax)\.ts$|panelLoadError\.ts$|TqlGenerator\/MAP\/types\.ts$)|dashboardRuntime\/(panelTrigger|boardClock|panelRange)\.ts$|extensions\/(base\/|points\/dashboardPanels\.ts$|jobTypes\.ts$))/;
const shell = /^components\/dashboard\/panels\/(PanelShell\.tsx|panelTimer\.ts)$/;
const runtime = /^(dashboardRuntime\/|components\/dashboard\/controls\/|hooks\/(useLatest|useOverlapTimeout)\.ts$|recoil\/rollupTablesAtom\.ts$|extensions\/(host\/|(types|extensionPoints|registry|registryStore|registryChanges|registryQuery|moduleLoader)\.ts$))/;
const neutral = (file: string) => runtime.test(file) || shell.test(file);
const assembly = /^(components\/dashboard\/(?!controls\/)|components\/side\/AppStore\/|view\/Dashboard\/|public-dashboard\/|components\/modal\/SaveDashboardModal|features\/tabs\/runtime\/|Routes\.tsx|App\.tsx)/;

function upwardImports(graph: Graph) {
    const failures: string[] = [];
    for (const file of graph.keys()) {
        if (!pure.test(file) && !neutral(file)) continue;
        const seen = new Set<string>();
        const visit = (current: string, chain: string[]) => {
            if (seen.has(current)) return;
            seen.add(current);
            for (const target of graph.get(current)!) {
                const shellTimer = current === 'components/dashboard/panels/PanelShell.tsx' && target === 'components/dashboard/panels/panelTimer.ts';
                if ((assembly.test(target) && !shellTimer) || (pure.test(file) && !pure.test(target) && neutral(target)) ||
                    (file.startsWith('extensions/host/') && target.startsWith('components/dashboard/'))) {
                    failures.push([...chain, target].join(' -> '));
                } else visit(target, [...chain, target]);
            }
        };
        visit(file, [file]);
    }
    return failures;
}

test.each(['TS', 'JS'])('%s graph keeps dashboard, extensions and package management acyclic', mode => {
    const graph: Graph = new Map();
    for (const file of files) {
        const source = ts.sys.readFile(file)!;
        const code = mode === 'TS' ? source : file.endsWith('.d.ts') ? '' : ts.transpileModule(source, {
            fileName: file, compilerOptions: { ...options, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        }).outputText;
        graph.set(relative(file), dependencies(file, code));
    }
    expect(graph.has('extensions/registryStore.ts')).toBe(true);
    expect(graph.get('extensions/host/boardActivity.ts')).toContain('dashboardRuntime/boardContext.ts');
    expect(graph.get('dashboardRuntime/boardHost.ts')?.has('extensions/base/types.ts')).toBe(mode === 'TS');
    const unapproved = cycles(graph).filter(members => members.some(file => owned.test(file)) ||
        !external.some(group => group.join('|') === members.join('|')));
    expect(unapproved).toEqual([]);
    expect(upwardImports(graph)).toEqual([]);
    expect(surfaceViolations(graph)).toEqual([]);
});

function surfaceViolations(graph: Graph) {
    const forbidden = /^(components\/dashboard\/createPanel\/|components\/modal\/SaveDashboardModal\.|recoil\/recoil\.ts$|features\/tabs\/store\/TabStoreContext\.|plugin\/monaco[./])|\/editorByFamily[./]/;
    const violations: string[] = [];
    for (const [file, targets] of graph) {
        if (file.startsWith('components/dashboard/panelTypes/')) {
            for (const dependency of targets) {
                if (/(^|\/)(extensions|createPanel)\/|PanelBody\.tsx$|\/(RuntimePanel|EditorPanelHeader)\.tsx$/.test(dependency)) {
                    violations.push(file + ' -> ' + dependency);
                }
            }
        }
        if (file.endsWith('/panels/PanelShell.tsx')) {
            for (const target of targets) {
                if ((target.startsWith('components/dashboard/') && target !== 'components/dashboard/panels/panelTimer.ts') || target.startsWith('extensions/')) violations.push(file + ' -> ' + target);
            }
        }
    }
    for (const entry of ['view/Dashboard/StandaloneView.tsx', 'public-dashboard/PublicApp.tsx']) {
        expect(graph.has(entry)).toBe(true);
        const paths = new Map([[entry, entry]]);
        for (const [file, chain] of paths) {
            for (const target of graph.get(file)!) {
                if (paths.has(target)) continue;
                paths.set(target, chain + ' -> ' + target);
                if (forbidden.test(target)) violations.push(paths.get(target)!);
            }
        }
    }
    return violations;
}

test('a forbidden import in the standalone route is visible before DashboardView', () => {
    const graph: Graph = new Map([
        ['view/Dashboard/StandaloneView.tsx', new Set(['view/Dashboard/DashboardView.tsx', 'recoil/recoil.ts'])],
        ['view/Dashboard/DashboardView.tsx', new Set<string>()],
        ['public-dashboard/PublicApp.tsx', new Set<string>()],
        ['recoil/recoil.ts', new Set<string>()],
    ]);
    expect(surfaceViolations(graph)).toEqual(['view/Dashboard/StandaloneView.tsx -> recoil/recoil.ts']);
});

test.each(['components/dashboard/panels/PanelShell.tsx', 'components/dashboard/panels/panelTimer.ts', 'hooks/useOverlapTimeout.ts'])(
    'the neutral shell and timer reject upward imports from %s', file => {
        const target = 'features/tabs/runtime/sessionExit.ts';
        const graph: Graph = new Map([[file, new Set([target])], [target, new Set<string>()]]);
        expect(upwardImports(graph)).toEqual([file + ' -> ' + target]);
    }
);

test('the four built-in bodies leave requests, timers and effects to their shared controller', () => {
    for (const body of ['Series', 'Geomap', 'Text', 'Tql']) {
        const source = ts.sys.readFile(path.join(src, 'components/dashboard/panelTypes', body + 'PanelBody.tsx'))!;
        expect(source).not.toMatch(/\b(?:fetch|setTimeout|setInterval|useOverlapTimeout|useEffect|useLayoutEffect)\s*\(/);
    }
});
