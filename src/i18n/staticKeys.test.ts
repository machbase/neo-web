import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import ts from 'typescript';
import { DEFAULT_LANGUAGE, getAvailableLanguages } from './languages';

const locales = getAvailableLanguages().map(({ code }) => ({
    code,
    messages: JSON.parse(readFileSync(join(__dirname, 'locales', code + '.json'), 'utf8')),
}));
const root = join(process.cwd(), 'src');

function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const file = join(directory, entry.name);
        if (entry.isDirectory()) return sourceFiles(file);
        return entry.isFile() && /\.[cm]?[jt]sx?$/.test(file) ? [file] : [];
    });
}

const apiDirectories = [
    'api/core/', 'public-dashboard/api/core/',
    'api/repository/', 'public-dashboard/api/repository/', 'components/tagAnalyzer/api/',
];
const nonUiDirectories = [
    ...apiDirectories,
    'plugin/', 'lsp/',
    'utils/panelValidator/', 'utils/Chart/', 'public-dashboard/utils/Chart/', 'utils/TQL/',
    'features/tabs/core/', 'features/tabs/codecs/', 'features/tabs/store/', 'features/tabs/runtime/',
];
const nonUiFiles = new Set([
    'components/console/connectionMessages.ts',
    'components/dashboard/panels/video/hooks/useCameraEvents.ts',
    'components/dashboard/panels/video/hooks/useLiveMode.ts',
    'components/dashboard/variable/useDashboardVariables.ts',
    'components/database/backup/backupPayload.ts',
    'components/dataViewer/dataViewerApi.ts',
    'components/newBoard/widgets/weatherApi.ts',
    'components/side/AppStore/pkgLifecycle/usePkgCommand.ts',
    'components/side/AppStore/pkgLifecycle/useStrayRemove.ts',
    'components/tagAnalyzer/application/useTagAnalyzerAppState.ts',
    'components/tagAnalyzer/board/useBoardSave.ts',
    'components/tagAnalyzer/seriesSchemaCore.ts',
    'components/tagAnalyzer/overlap/useOverlapData.ts',
    'components/tagAnalyzer/panel/editor/editorValidation.ts',
    'components/tagAnalyzer/panel/internal/panelData.ts',
    'components/tagAnalyzer/panel/rangeControl/rangeRuntime.ts',
    'components/tagAnalyzer/panel/series/usePanelSeriesSource.ts',
    'components/tagAnalyzer/panel/series/useSeriesTagSearch.ts',
    'components/tagAnalyzer/persistence/tazFormat.ts',
    'context/WebSocketContext.tsx',
    'hooks/useBoardFileSave.ts',
    'hooks/useNeoUpdateStatus.ts',
    'components/dataViewer/dataViewerModel.ts',
    'components/side/DBExplorer/utils.ts',
    'components/dashboard/createPanel/validation.ts', 'components/dashboard/variable/variableCsv.ts',
    'components/newBoard/groups/groupModel.ts',
    'components/newBoard/groups/groupResources.ts',
    'components/newBoard/groups/useNewTabGroups.ts', 'components/newBoard/layout/useNewTabLayout.ts',
    'components/newBoard/layout/newTabStorage.ts',
    'components/securityKey/expiryState.ts',
    'components/worksheet/worksheetCell.ts',
    'utils/CheckDataCompatibility.ts', 'public-dashboard/utils/CheckDataCompatibility.ts',
    'utils/DashboardChartCodeParser.ts', 'utils/DashboardChartOptionParser.ts',
    'public-dashboard/utils/DashboardChartCodeParser.ts', 'public-dashboard/utils/DashboardChartOptionParser.ts',
    'utils/TqlVariableReplacer.ts',
    'utils/SaveLocal.ts',
    'utils/sqlQueryParser.ts',
    'utils/fileExistence.ts', 'utils/fileName.ts', 'utils/fileTargetInspection.ts',
    'utils/boardSaveResult.ts', 'utils/fileRequestResult.ts', 'utils/isNumericValue.ts', 'utils/tqlCsvParser.ts',
    'utils/arrayValue.ts', 'utils/jsonKeyCatalog.ts',
    'utils/manualJsonPath.ts', 'utils/dashboardJsonValue.ts', 'utils/domainIssue.ts',
    'utils/timeRangePresets.ts',
]);

function isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration) {
    if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        if (clause?.isTypeOnly) return true;
        if (clause?.name) return false;
    } else if (node.isTypeOnly) return true;
    const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
    if (!bindings || !(ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) return false;
    return bindings.elements.length > 0 && bindings.elements.every(item => item.isTypeOnly);
}

function normalizeSpec(spec: string) {
    const raw = spec.split(/[?#]/)[0].replaceAll('\\', '/');
    return posix.normalize(raw);
}

function isI18nModule(spec: string) {
    const path = normalizeSpec(spec);
    return /(^|\/)i18n(?:\/|\.tsx?$|$)/.test(path) || /^(?:react-)?i18next(?:\/|$)/.test(path) || path === 'virtual:language-packs';
}

function isMainEntryI18nInit(node: ts.Statement): boolean {
    if (!ts.isImportDeclaration(node) || node.importClause || !ts.isStringLiteralLike(node.moduleSpecifier)) return false;
    const raw = node.moduleSpecifier.text;
    if (/[?#]/.test(raw) || !raw.startsWith('./')) return false;
    const normalized = posix.normalize(raw.replaceAll('\\', '/'));
    return normalized === 'i18n' || normalized === 'i18n/index';
}

function isStandaloneI18nImport(node: ts.Statement): node is ts.ImportDeclaration {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteralLike(node.moduleSpecifier)) return false;
    const clause = node.importClause;
    const isEmptyNamed = clause && !clause.isTypeOnly && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length === 0;
    if (clause && !isEmptyNamed) return false;
    const path = normalizeSpec(node.moduleSpecifier.text);
    return /(^|\/)i18n(?:\/index)?(?:\.tsx?)?\/?$/.test(path);
}

const equality = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
]);

const isLocaleCodeText = (value: string) => /^(?:en|ko)(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?$/i.test(value);

function hasLocaleLiteral(expression: ts.Expression, constStrings?: ReadonlyMap<string, string>) {
    let found = false;
    literals(expression, (value) => {
        if (isLocaleCodeText(value)) found = true;
    }, constStrings);
    return found;
}

function lookupKey(messages: unknown, key: string): { found: boolean; value: unknown } {
    let value = messages;
    for (const part of key.split('.')) {
        if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, part)) return { found: false, value: undefined };
        value = (value as Record<string, unknown>)[part];
    }
    return { found: true, value };
}

function resolveObjectLiteral(
    expr: ts.Expression | undefined,
    constObjects?: ReadonlyMap<string, ts.ObjectLiteralExpression>,
): ts.ObjectLiteralExpression | undefined {
    if (!expr) return undefined;
    const node = unwrap(expr);
    if (ts.isObjectLiteralExpression(node)) return node;
    if (ts.isIdentifier(node)) return constObjects?.get(node.text);
    return undefined;
}

function hasReturnObjects(
    optionsArg: ts.Expression | undefined,
    constObjects?: ReadonlyMap<string, ts.ObjectLiteralExpression>,
): boolean {
    const node = resolveObjectLiteral(optionsArg, constObjects);
    if (!node) return false;
    return node.properties.some(
        (prop) =>
            ts.isPropertyAssignment(prop)
            && ((ts.isIdentifier(prop.name) && prop.name.text === 'returnObjects') || (ts.isStringLiteral(prop.name) && prop.name.text === 'returnObjects'))
            && unwrap(prop.initializer).kind === ts.SyntaxKind.TrueKeyword,
    );
}

function isDefinitelyNonNumeric(expr: ts.Expression, constStrings?: ReadonlyMap<string, string>): boolean {
    const node = unwrap(expr);
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return true;
    if (
        node.kind === ts.SyntaxKind.TrueKeyword
        || node.kind === ts.SyntaxKind.FalseKeyword
        || node.kind === ts.SyntaxKind.NullKeyword
        || ts.isObjectLiteralExpression(node)
        || ts.isArrayLiteralExpression(node)
    ) {
        return true;
    }
    if (ts.isIdentifier(node) && (node.text === 'undefined' || constStrings?.has(node.text))) return true;
    return false;
}

function lacksCountOption(
    optionsArg: ts.Expression | undefined,
    constObjects?: ReadonlyMap<string, ts.ObjectLiteralExpression>,
    constStrings?: ReadonlyMap<string, string>,
): boolean {
    if (!optionsArg) return true;
    const node = resolveObjectLiteral(optionsArg, constObjects);
    if (!node) return false;
    if (node.properties.some((prop) => ts.isSpreadAssignment(prop))) return false;
    const countProp = node.properties.find(
        (prop) =>
            (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop))
            && ((ts.isIdentifier(prop.name) && prop.name.text === 'count')
                || (ts.isStringLiteral(prop.name) && prop.name.text === 'count')),
    );
    if (!countProp) return true;
    if (ts.isPropertyAssignment(countProp) && isDefinitelyNonNumeric(countProp.initializer, constStrings)) return true;
    if (ts.isShorthandPropertyAssignment(countProp) && constStrings?.has(countProp.name.text)) return true;
    return false;
}

function unwrap(node: ts.Node): ts.Node {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) {
        return unwrap(node.expression);
    }
    return node;
}

function evalStringConcat(input: ts.Node, constStrings?: ReadonlyMap<string, string>): string | undefined {
    const node = unwrap(input);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node)) return constStrings?.get(node.text);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = evalStringConcat(node.left, constStrings);
        const right = evalStringConcat(node.right, constStrings);
        if (left !== undefined && right !== undefined) return left + right;
    }
    return undefined;
}

function collectStaticStrings(input: ts.Node | undefined, constStrings?: ReadonlyMap<string, string>): string[] | undefined {
    if (!input) return undefined;
    const node = unwrap(input);
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isIdentifier(node)) {
        const resolved = constStrings?.get(node.text);
        return resolved !== undefined ? [resolved] : undefined;
    }
    if (ts.isConditionalExpression(node)) {
        const whenTrue = collectStaticStrings(node.whenTrue, constStrings);
        const whenFalse = collectStaticStrings(node.whenFalse, constStrings);
        return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : undefined;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const combined = evalStringConcat(node, constStrings);
        return combined !== undefined ? [combined] : undefined;
    }
    if (ts.isTemplateExpression(node)) {
        let acc = [node.head.text];
        for (const span of node.templateSpans) {
            const choices = collectStaticStrings(span.expression, constStrings);
            if (!choices || choices.length === 0 || acc.length * choices.length > 64) return undefined;
            const next: string[] = [];
            for (const prefix of acc) {
                for (const choice of choices) next.push(prefix + choice + span.literal.text);
            }
            acc = next;
        }
        return acc;
    }
    return undefined;
}

// A dynamic expression is not a literal. Test all statically known alternatives,
// including fallback arrays and finite template expressions, without treating an arbitrary prefix as a key.
function literals(input: ts.Node | undefined, check: (value: string) => void, constStrings?: ReadonlyMap<string, string>) {
    if (!input) return;
    const node = unwrap(input);
    if (ts.isStringLiteralLike(node)) check(node.text);
    else if (ts.isIdentifier(node)) {
        const resolved = constStrings?.get(node.text);
        if (resolved !== undefined) check(resolved);
    } else if (ts.isTemplateExpression(node)) {
        const expanded = collectStaticStrings(node, constStrings);
        expanded?.forEach(check);
    } else if (ts.isJsxExpression(node)) literals(node.expression, check, constStrings);
    else if (ts.isConditionalExpression(node)) {
        literals(node.whenTrue, check, constStrings);
        literals(node.whenFalse, check, constStrings);
    } else if (ts.isArrayLiteralExpression(node)) node.elements.forEach((item) => literals(item, check, constStrings));
    else if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
            literals(node.left, check, constStrings);
            literals(node.right, check, constStrings);
        } else if (op === ts.SyntaxKind.AmpersandAmpersandToken) literals(node.right, check, constStrings);
        else if (op === ts.SyntaxKind.PlusToken) {
            const combined = evalStringConcat(node, constStrings);
            if (combined !== undefined) check(combined);
        }
    }
}

function isModuleCall(node: ts.Node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (!ts.isFunctionLike(parent)) continue;
        // An immediately invoked function still runs during module evaluation.
        let outer: ts.Node = parent;
        while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
        const call = outer.parent;
        if (!ts.isCallExpression(call)) return false;
        if (call.expression === outer) continue;
        // Eager collection callbacks also run during initialization.
        if (ts.isPropertyAccessExpression(call.expression) &&
            /^(map|flatMap|forEach|reduce|filter|find|some|every)$/.test(call.expression.name.text)) continue;
        return false;
    }
    return true;
}

// Enforce literal JSX text checks across ALL production .tsx files, keeping
// only verified code/CLI/unit/shortcut/brand tokens in the allowlist.
const technicalText = new Set([
    'SELECT', 'TIME, VALUE', 'FROM', '_NEO_STATZ', 'TIME VALUE', 'FAKE',
    '( oscillator(...) )', 'CHART_LINE()', 'count(*) FROM ...', 'px', 'km/h', 'ms',
    'T', 'RAW', '-&gt;$', 'FFT', '2D', '3D', 'v', '↑v', 'DEV', 'QoS', 'NULL', 'README',
    'Enter', 'enter', 'esc', 'Tab', '⇧Tab', '.csv', '(id', 'A-', 'A+', 'http://',
    'Machbase-neo', '.leaflet-tile-pane', 'cmd.exe · /bin/bash · psql postgres',
    '-rtsp_transport', '-rtsp_flags', '-buffer_size', '-max_delay', '-probesize',
    '-analyzeduration', '-seg_duration', '-use_template', '-use_timeline',
]);

type Violation = { rule: 'translations' | 'nonUI' | 'initialization' | 'comparison'; message: string };

// One parse per file. Tests and fixtures only need their top-level imports checked.
function scan(file: string, text: string): Violation[] {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const errors: Violation[] = [];
    function report(node: ts.Node, problem: string, rule: Violation['rule'] = 'translations') {
        const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
        errors.push({ rule, message: `${file}:${line + 1}:${character + 1} ${problem}` });
    }

    if (file === 'main.tsx') {
        const first = source.statements[0];
        if (!first || !isMainEntryI18nInit(first)) {
            report(first ?? source, 'main.tsx must initialize i18n in its first statement', 'initialization');
        }
        for (const node of source.statements.slice(1)) {
            if (isStandaloneI18nImport(node)) report(node, 'standalone i18n import', 'initialization');
        }
    } else {
        for (const node of source.statements) {
            if (isStandaloneI18nImport(node)) report(node, 'standalone i18n import', 'initialization');
        }
    }
    if (/(^|\/)__(tests|mocks|fixtures)__\/|\.(test|spec|d)\.[cm]?[jt]sx?$/.test(file)) return errors;

    const inApiDir = apiDirectories.some(directory => file.startsWith(directory));
    const nonUI = nonUiFiles.has(file) || nonUiDirectories.some(directory => file.startsWith(directory));
    const checkLocale = !file.startsWith('i18n/');
    const usesHook = text.includes('useTranslation');
    // Pre-collect local aliases/refs bound to `useTranslation`, `t`, `i18n`/`i18next` imports, `i18n.t`,
    // `i18n.t.bind(...)`, `i18n.getFixedT(...)`, destructured `{ t: alias, i18n: engine } = useTranslation()`
    // or `[tr, engine] = useTranslation()`, or typed as `TFunction`, plus local `const` strings.
    const useTranslationAliases = new Set<string>(['useTranslation']);
    const translationHookResultAliases = new Set<string>();
    const reactI18nextNamespaces = new Set<string>();
    const apiI18nTypeNamespaces = new Set<string>();
    const i18nAliases = new Set<string>(['i18n', 'i18next']);
    const tAliases = new Set<string>(['t']);
    const tRefAliases = new Set<string>();
    const constStrings = new Map<string, string>();
    const constObjects = new Map<string, ts.ObjectLiteralExpression>();
    const constStringArrays = new Map<string, ts.ArrayLiteralExpression>();
    const isUseTranslationCall = (expr: ts.Node | undefined): boolean => {
        if (!expr) return false;
        const inner = unwrap(expr);
        if (!ts.isCallExpression(inner)) return false;
        const callee = unwrap(inner.expression);
        if (ts.isIdentifier(callee)) return useTranslationAliases.has(callee.text);
        if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'useTranslation') {
            const receiver = unwrap(callee.expression);
            return ts.isIdentifier(receiver) && reactI18nextNamespaces.has(receiver.text);
        }
        return false;
    };
    const isUseTranslationResult = (expr: ts.Node | undefined): boolean => {
        if (!expr) return false;
        if (isUseTranslationCall(expr)) return true;
        const inner = unwrap(expr);
        return ts.isIdentifier(inner) && translationHookResultAliases.has(inner.text);
    };
    const isI18nExpr = (expr: ts.Node | undefined): boolean => {
        if (!expr) return false;
        const inner = unwrap(expr);
        if (ts.isIdentifier(inner) && i18nAliases.has(inner.text)) return true;
        return ts.isPropertyAccessExpression(inner) && inner.name.text === 'i18n' && isUseTranslationResult(inner.expression);
    };
    const isI18nMember = (expr: ts.Node | undefined, member: string): boolean => {
        if (!expr) return false;
        const inner = unwrap(expr);
        return ts.isPropertyAccessExpression(inner) && inner.name.text === member && isI18nExpr(inner.expression);
    };
    const isDirectTExpr = (expr: ts.Expression | undefined): boolean => {
        if (!expr) return false;
        const inner = unwrap(expr);
        if (ts.isIdentifier(inner)) return tAliases.has(inner.text);
        if (isI18nMember(inner, 't')) return true;
        if (ts.isPropertyAccessExpression(inner) && inner.name.text === 't' && isUseTranslationResult(inner.expression)) return true;
        if (ts.isCallExpression(inner)) {
            const callee = unwrap(inner.expression);
            if (isI18nMember(callee, 'getFixedT')) return true;
            if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind' && isDirectTExpr(callee.expression)) {
                return true;
            }
        }
        return false;
    };
    const isTFunctionType = (typeNode: ts.TypeNode | undefined): boolean => {
        if (!typeNode) return false;
        return /\bTFunction\b/.test(typeNode.getText(source));
    };
    const collectAliases = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && isI18nModule(node.moduleSpecifier.text)) {
            const specPath = normalizeSpec(node.moduleSpecifier.text);
            const bindings = node.importClause?.namedBindings;
            if (isTypeOnly(node)) {
                if (inApiDir && bindings && ts.isNamespaceImport(bindings)) {
                    apiI18nTypeNamespaces.add(bindings.name.text);
                }
            } else {
                const clause = node.importClause;
                if (clause?.name) i18nAliases.add(clause.name.text);
                if (bindings && ts.isNamespaceImport(bindings)) {
                    i18nAliases.add(bindings.name.text);
                    if (/^react-i18next(?:\/|$)/.test(specPath)) reactI18nextNamespaces.add(bindings.name.text);
                } else if (bindings && ts.isNamedImports(bindings)) {
                    for (const element of bindings.elements) {
                        if (element.isTypeOnly) continue;
                        const imported = element.propertyName ? element.propertyName.text : element.name.text;
                        if (imported === 't') tAliases.add(element.name.text);
                        else if (imported === 'useTranslation') useTranslationAliases.add(element.name.text);
                        else if (imported === 'default' || imported === 'i18n' || imported === 'i18next') i18nAliases.add(element.name.text);
                    }
                }
            }
        } else if (ts.isVariableDeclaration(node)) {
            if (ts.isIdentifier(node.name)) {
                const isConst = Boolean(node.parent && ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const));
                if (isConst && node.initializer) {
                    const textValue = evalStringConcat(node.initializer, constStrings);
                    if (textValue !== undefined) constStrings.set(node.name.text, textValue);
                    const initUnwrapped = unwrap(node.initializer);
                    if (ts.isObjectLiteralExpression(initUnwrapped)) constObjects.set(node.name.text, initUnwrapped);
                    else if (ts.isArrayLiteralExpression(initUnwrapped)) constStringArrays.set(node.name.text, initUnwrapped);
                }
                if (isUseTranslationCall(node.initializer)) {
                    translationHookResultAliases.add(node.name.text);
                } else if (isI18nExpr(node.initializer)) {
                    i18nAliases.add(node.name.text);
                } else if (isTFunctionType(node.type) || isDirectTExpr(node.initializer)) {
                    tAliases.add(node.name.text);
                } else if (node.initializer) {
                    const init = unwrap(node.initializer);
                    if (ts.isCallExpression(init) && /^(React\.)?useRef$/.test(unwrap(init.expression).getText(source)) && isDirectTExpr(init.arguments[0])) {
                        tRefAliases.add(node.name.text);
                    }
                }
            } else if (ts.isObjectBindingPattern(node.name) && isUseTranslationCall(node.initializer)) {
                for (const element of node.name.elements) {
                    const propName = element.propertyName && ts.isIdentifier(element.propertyName)
                        ? element.propertyName.text
                        : ts.isIdentifier(element.name) ? element.name.text : undefined;
                    if (propName === 't' && ts.isIdentifier(element.name)) {
                        tAliases.add(element.name.text);
                    } else if (propName === 'i18n' && ts.isIdentifier(element.name)) {
                        i18nAliases.add(element.name.text);
                    }
                }
            } else if (ts.isArrayBindingPattern(node.name) && isUseTranslationCall(node.initializer)) {
                const first = node.name.elements[0];
                if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name)) {
                    tAliases.add(first.name.text);
                }
                const second = node.name.elements[1];
                if (second && ts.isBindingElement(second) && ts.isIdentifier(second.name)) {
                    i18nAliases.add(second.name.text);
                }
            }
        } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
            if (isTFunctionType(node.type) || isDirectTExpr(node.initializer)) {
                tAliases.add(node.name.text);
            }
        } else if (
            ts.isBinaryExpression(node)
            && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
            && ts.isPropertyAccessExpression(node.left)
            && node.left.name.text === 'current'
            && ts.isIdentifier(node.left.expression)
            && isDirectTExpr(node.right)
        ) {
            tRefAliases.add(node.left.expression.text);
        }
        ts.forEachChild(node, collectAliases);
    };
    collectAliases(source);
    function hasAwaitBefore(fn: ts.Node, targetPos: number): boolean {
        let found = false;
        const scanAwait = (n: ts.Node) => {
            if (found || n.getStart(source) >= targetPos) return;
            if (ts.isAwaitExpression(n)) { found = true; return; }
            if (n !== fn && ts.isFunctionLike(n)) return;
            ts.forEachChild(n, scanAwait);
        };
        scanAwait(fn);
        return found;
    }
    function enclosingAsync(node: ts.Node): ts.Node | undefined {
        for (let parent = node.parent; parent; parent = parent.parent) {
            if (ts.isFunctionLike(parent)) {
                return ts.canHaveModifiers(parent) && ts.getModifiers(parent)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)
                    ? parent
                    : undefined;
            }
        }
        return undefined;
    }
    function key(node: ts.Node | undefined, allowObjects = false, optionsArg?: ts.Expression, skipPluralCount = false) {
        if (!node) return;
        const checkValue = (value: string) => {
            for (const { messages, code } of locales) {
                const direct = lookupKey(messages, value);
                if (direct.found) {
                    if (!allowObjects && typeof direct.value !== 'string') {
                        report(node, `non-string ${code}: ${value}`);
                    }
                    continue;
                }
                const plural = lookupKey(messages, value + '_other');
                if (!plural.found) {
                    report(node, `missing ${code}: ${value}`);
                } else {
                    if (!allowObjects && typeof plural.value !== 'string') {
                        report(node, `non-string ${code}: ${value}`);
                    }
                    if (!skipPluralCount && lacksCountOption(optionsArg, constObjects, constStrings)) {
                        report(node, `missing count for plural ${code}: ${value}`);
                    }
                }
            }
        };
        literals(node, checkValue, constStrings);
    }
    function checkImport(node: ts.Node | undefined, runtime = true) {
        if (!node) return;
        literals(node, (spec) => {
            const path = spec.split(/[?#]/)[0];
            if (nonUI && runtime && isI18nModule(path)) {
                report(node, 'non-UI i18n dependency: ' + spec, 'nonUI');
            }
            if (/(^|\/)(?:locales|i18n)\//i.test(path) && /\.(?:json(?:\.gz)?)$|\*/i.test(path) && !path.endsWith('/' + DEFAULT_LANGUAGE + '.json')) {
                report(node, 'locale import: ' + spec);
            }
        });
    }
    function visit(node: ts.Node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            if (!isTypeOnly(node)) checkImport(node.moduleSpecifier);
            else if (inApiDir && ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && isI18nModule(node.moduleSpecifier.text)) {
                const bindings = node.importClause?.namedBindings;
                if (bindings && ts.isNamedImports(bindings) && bindings.elements.some((el) => (el.propertyName?.text ?? el.name.text) === 'TFunction')) {
                    report(node, 'API module must not accept or invoke TFunction', 'nonUI');
                }
            }
        } else if (
            inApiDir
            && ts.isImportTypeNode(node)
            && ts.isLiteralTypeNode(node.argument)
            && ts.isStringLiteralLike(node.argument.literal)
            && isI18nModule(node.argument.literal.text)
            && (!node.qualifier || /\bTFunction\b/.test(node.qualifier.getText(source)))
        ) {
            report(node, 'API module must not accept or invoke TFunction', 'nonUI');
        } else if (
            inApiDir
            && ts.isQualifiedName(node)
            && ts.isIdentifier(node.left)
            && apiI18nTypeNamespaces.has(node.left.text)
            && node.right.text === 'TFunction'
        ) {
            report(node, 'API module must not accept or invoke TFunction', 'nonUI');
        } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
            checkImport(node.moduleReference.expression);
        } else if (checkLocale && ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind) &&
            (hasLocaleLiteral(node.left, constStrings) || hasLocaleLiteral(node.right, constStrings))) {
            report(node, 'language code comparison: ' + node.getText(source), 'comparison');
        } else if (checkLocale && ts.isCaseClause(node) && hasLocaleLiteral(node.expression, constStrings)) {
            report(node, 'language code comparison: ' + node.getText(source), 'comparison');
        } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL' &&
            node.arguments?.[1]?.getText(source) === 'import.meta.url') checkImport(node.arguments[0], false);
        else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === 'i18nKey') key(node.initializer, false, undefined, true);
        else if (ts.isJsxText(node)) {
            const value = node.text.replace(/\s+/g, ' ').trim();
            if (/\p{L}/u.test(value) && !technicalText.has(value)) report(node, 'literal JSX: ' + value);
        } else if (ts.isCallExpression(node)) {
            const callee = unwrap(node.expression);
            const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
            if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Toast'
                && /^(success|error|info|warning)$/.test(name) && node.arguments.length) {
                const message = node.arguments[0];
                const options = node.arguments[1];
                // Plain server strings stay opaque. A local translation needs a live render path.
                if (!options || !/\bcontent\s*[:,}]/.test(options.getText(source))) {
                    if (ts.isStringLiteralLike(message) || ts.isTemplateExpression(message)) report(message, 'literal toast');
                    else if (/\bt\s*\(/.test(message.getText(source))) report(message, 'fixed toast translation');
                }
            }
            if (checkLocale && ts.isPropertyAccessExpression(callee)) {
                const receiver = unwrap(callee.expression);
                const arrayReceiver = ts.isArrayLiteralExpression(receiver)
                    ? receiver
                    : ts.isIdentifier(receiver) ? constStringArrays.get(receiver.text) : undefined;
                if ((name === 'startsWith' || name === 'includes') && node.arguments[0] && hasLocaleLiteral(node.arguments[0], constStrings)) {
                    report(node, 'language code comparison: ' + node.getText(source), 'comparison');
                } else if (name === 'includes' && arrayReceiver && hasLocaleLiteral(arrayReceiver, constStrings)) {
                    report(node, 'language code comparison: ' + node.getText(source), 'comparison');
                }
            }
            if (callee.kind === ts.SyntaxKind.ImportKeyword || name === 'require' || name === 'glob') checkImport(node.arguments[0], true);
            const isDirectT = (ts.isIdentifier(callee) && name === 't')
                || isI18nMember(callee, 't')
                || (ts.isPropertyAccessExpression(callee) && callee.name.text === 't' && isUseTranslationResult(callee.expression));
            const isAliasT = ts.isIdentifier(callee) && tAliases.has(callee.text);
            const isRefT = ts.isPropertyAccessExpression(callee)
                && callee.name.text === 'current'
                && ts.isIdentifier(callee.expression)
                && tRefAliases.has(callee.expression.text);
            if (isDirectT || isAliasT || isRefT) {
                key(node.arguments[0], hasReturnObjects(node.arguments[1], constObjects), node.arguments[1]);
                if (isModuleCall(node)) report(node, 'module translation');
                if (usesHook && ts.isIdentifier(callee) && callee.text === 't') {
                    const asyncFn = enclosingAsync(node);
                    if (asyncFn && hasAwaitBefore(asyncFn, node.getStart(source))) {
                        report(node, 'stale async translation: use i18n.t after await');
                    }
                }
                for (let parent = node.parent; parent && !ts.isFunctionLike(parent); parent = parent.parent) {
                    if (ts.isJsxAttribute(parent) && ts.isIdentifier(parent.name) && parent.name.text === 'key') report(node, 'translated React key');
                    if (ts.isCallExpression(parent) && parent.arguments[0] && unwrap(parent.arguments[0]) === node &&
                        /^(React\.)?useState$/.test(parent.expression.getText(source))) report(node, 'translated initial state');
                }
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    return errors;
}

function isNonUiFile(file: string) {
    return nonUiFiles.has(file) || nonUiDirectories.some(directory => file.startsWith(directory));
}

function resolveInternalModule(fromFile: string, spec: string, knownFiles: ReadonlySet<string>): string | undefined {
    const clean = spec.split(/[?#]/)[0].replaceAll('\\', '/');
    let base: string;
    if (clean.startsWith('@/')) base = posix.normalize(clean.slice(2));
    else if (clean.startsWith('/src/')) base = posix.normalize(clean.slice(5));
    else if (clean.startsWith('./') || clean.startsWith('../')) base = posix.normalize(posix.join(posix.dirname(fromFile), clean));
    else return undefined;
    const stem = base.replace(/\.[cm]?jsx?$/, '');
    const candidates = [
        base,
        ...(stem !== base ? [`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`] : []),
        `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.cts`,
        `${base}.js`, `${base}.jsx`, `${base}.mjs`, `${base}.cjs`,
        `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`,
    ];
    for (const candidate of candidates) {
        if (knownFiles.has(candidate)) return candidate;
    }
    return undefined;
}

function expandGlobBraces(pattern: string): string[] {
    const match = /\{([^{}]+)\}/.exec(pattern);
    if (!match || !match[1].includes(',')) return [pattern];
    const prefix = pattern.slice(0, match.index);
    const suffix = pattern.slice(match.index + match[0].length);
    const results: string[] = [];
    for (const part of match[1].split(',')) {
        for (const expanded of expandGlobBraces(prefix + part + suffix)) {
            results.push(expanded);
            if (results.length >= 64) return results;
        }
    }
    return results;
}

function globToRegExp(pattern: string): RegExp {
    let regexSource = '^';
    for (let i = 0; i < pattern.length; i++) {
        if (pattern.startsWith('**/', i)) {
            regexSource += '(?:.*/)?';
            i += 2;
        } else if (pattern.startsWith('**', i)) {
            regexSource += '.*';
            i += 1;
        } else if (pattern[i] === '*') {
            regexSource += '[^/]*';
        } else if (pattern[i] === '?') {
            regexSource += '[^/]';
        } else if (pattern[i] === '[') {
            const close = pattern.indexOf(']', i + 1);
            if (close > i + 1) {
                let body = pattern.slice(i + 1, close);
                if (body.startsWith('!')) body = '^' + body.slice(1);
                regexSource += `[${body}]`;
                i = close;
            } else {
                regexSource += '\\[';
            }
        } else {
            regexSource += pattern[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(regexSource + '$');
}

function resolveGlobTargets(fromFile: string, spec: string, knownFiles: ReadonlySet<string>): string[] {
    const clean = spec.split('#')[0].replaceAll('\\', '/');
    let pattern: string;
    if (clean.startsWith('@/')) pattern = posix.normalize(clean.slice(2));
    else if (clean.startsWith('/src/')) pattern = posix.normalize(clean.slice(5));
    else if (clean.startsWith('./') || clean.startsWith('../')) pattern = posix.normalize(posix.join(posix.dirname(fromFile), clean));
    else return [];
    const matchers = expandGlobBraces(pattern).map(globToRegExp);
    return [...knownFiles].filter((candidate) => matchers.some((re) => re.test(candidate)));
}

type RuntimeSpec = { spec: string; isGlob: boolean };

function collectRuntimeSpecs(file: string, text: string): RuntimeSpec[] {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const specs: RuntimeSpec[] = [];
    const add = (node: ts.Node | undefined, isGlob = false) => {
        literals(node, (spec) => specs.push({ spec, isGlob }));
    };
    const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            if (!isTypeOnly(node)) add(node.moduleSpecifier);
        } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
            add(node.moduleReference.expression);
        } else if (ts.isCallExpression(node)) {
            const callee = unwrap(node.expression);
            const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
            if (callee.kind === ts.SyntaxKind.ImportKeyword || name === 'require') add(node.arguments[0], false);
            else if (name === 'glob') add(node.arguments[0], true);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return specs;
}

function findTransitiveNonUiI18nLeaks(files: ReadonlyMap<string, string>): string[] {
    const knownFiles = new Set(files.keys());
    const graph = new Map<string, RuntimeSpec[]>();
    for (const [file, text] of files) {
        graph.set(file, collectRuntimeSpecs(file, text));
    }
    const leaks: string[] = [];
    for (const entry of knownFiles) {
        if (!isNonUiFile(entry)) continue;
        const visited = new Set<string>([entry]);
        const queue: Array<{ file: string; chain: string[] }> = [{ file: entry, chain: [entry] }];
        let found: string | undefined;
        while (queue.length && !found) {
            const { file, chain } = queue.shift()!;
            for (const { spec, isGlob } of graph.get(file) ?? []) {
                if (isI18nModule(spec)) {
                    found = `${chain.join(' -> ')} -> ${spec}`;
                    break;
                }
                const targets = isGlob && /[*?{[]/.test(spec)
                    ? resolveGlobTargets(file, spec, knownFiles)
                    : (() => {
                        const t = resolveInternalModule(file, spec, knownFiles);
                        return t ? [t] : [];
                    })();
                for (const target of targets) {
                    if (target.startsWith('i18n/')) {
                        found = `${chain.join(' -> ')} -> ${target}`;
                        break;
                    }
                    if (!visited.has(target)) {
                        visited.add(target);
                        queue.push({ file: target, chain: [...chain, target] });
                    }
                }
                if (found) break;
            }
        }
        if (found) leaks.push(found);
    }
    return leaks;
}

describe('source tree', () => {
    let errors: Violation[];
    let transitiveLeaks: string[];
    beforeAll(() => {
        const productionFiles = new Map<string, string>();
        const allFiles = sourceFiles(root);
        errors = [
            ...allFiles.flatMap((file) => {
                const rel = relative(root, file).replaceAll('\\', '/');
                const text = readFileSync(file, 'utf8');
                if (!/(^|\/)__(tests|mocks|fixtures)__\/|\.(test|spec|d)\.[cm]?[jt]sx?$/.test(rel)) {
                    productionFiles.set(rel, text);
                }
                return scan(rel, text);
            }),
            ...scan('../setupTests.ts', readFileSync(join(process.cwd(), 'setupTests.ts'), 'utf8')).filter(error => error.rule === 'initialization'),
        ];
        transitiveLeaks = findTransitiveNonUiI18nLeaks(productionFiles);
    });
    function check(rule: Violation['rule']) {
        expect(errors.filter(error => error.rule === rule).map(error => error.message)).toEqual([]);
    }
    test('production translations have registered keys, stable identities and no bundled optional packs', () => check('translations'));
    test('non-UI modules do not load i18n at runtime (directly or transitively)', () => {
        check('nonUI');
        expect(transitiveLeaks).toEqual([]);
    });
    test('only main.tsx initializes i18n with a standalone import', () => check('initialization'));
    test('production code outside i18n does not compare language codes', () => check('comparison'));
});

test.each([
    ['api/core/index.ts', "import i18n from 'i18next'"],
    ['public-dashboard/api/core/index.ts', "import i18n from '@/i18n'"],
    ['api/repository/example.ts', "import engine from 'i18n'"],
    ['public-dashboard/api/repository/example.ts', "export * from '@/i18n'"],
    ['components/tagAnalyzer/api/example.ts', "require('./i18n')"],
    ['utils/panelValidator/example.ts', "const load = () => import('../i18n')"],
    ['utils/Chart/formatters/example.ts', "import en from '@/i18n/locales/en.json'"],
    ['utils/DashboardChartOptionParser.ts', "import { type TFunction, t } from 'i18next'"],
    ['components/newBoard/layout/useNewTabLayout.ts', "export { type UseTranslationOptions, useTranslation } from 'react-i18next'"],
    ['utils/fileExistence.ts', "import engine = require('../../i18n/index')"],
    ['utils/domainIssue.ts', "export * as registry from 'i18n/languages'"],
    ['utils/CheckDataCompatibility.ts', "(require)('i18next')"],
    ['components/newBoard/layout/newTabStorage.ts', "import.meta.glob('/src/i18n/index.ts', { eager: true })"],
    ['public-dashboard/utils/DashboardChartOptionParser.ts', "import i18n from '@/i18n/./index'"],
    ['public-dashboard/utils/Chart/formatters/tooltipFormatter.ts', "import i18n from '@/i18n'"],
    ['utils/boardSaveResult.ts', "require('@/' + 'i18' + 'n')"],
    ['components/tagAnalyzer/application/useTagAnalyzerAppState.ts', "import i18n from '@/i18n'"],
    ['components/side/AppStore/pkgLifecycle/usePkgCommand.ts', "import { useTranslation } from 'react-i18next'"],
    ['components/side/AppStore/pkgLifecycle/useStrayRemove.ts', "import i18n from '@/i18n'"],
    ['hooks/useNeoUpdateStatus.ts', "import i18n from '@/i18n'"],
    ['components/dataViewer/dataViewerApi.ts', "import i18n from 'i18next'"],
    ['utils/TqlVariableReplacer.ts', "import i18n from 'i18next'"],
    ['components/database/backup/backupPayload.ts', "import i18n from 'i18next'"],
    ['utils/TQL/TqlResParser.ts', "import i18n from 'i18next'"],
    ['components/tagAnalyzer/board/useBoardSave.ts', "import { useTranslation } from 'react-i18next'"],
    ['utils/sqlQueryParser.ts', "import runtime from 'i18next'"],
    ['utils/SaveLocal.ts', "import runtime from 'i18next'"],
    ['components/newBoard/widgets/weatherApi.ts', "import runtime from 'i18next'"],
    ['components/dashboard/panels/video/hooks/useCameraEvents.ts', "import runtime from 'i18next'"],
    ['components/tagAnalyzer/api/rollupMetadata.ts', "import type { TFunction } from 'i18next'"],
    ['api/core/example.ts', "export function message(t: import('i18next').TFunction) { return t('login.user.placeholder'); }"],
    ['api/core/example.ts', "import type * as I18n from 'i18next'; export function message(t: I18n.TFunction) { return t('login.user.placeholder'); }"],
])('rejects a non-UI runtime dependency in %s', (file, text) => {
    expect(scan(file, text)).toEqual([expect.objectContaining({ rule: 'nonUI' })]);
});

test('allows type-only references, unrelated module names and UI translation imports', () => {
    expect(scan('utils/Chart/types.ts', `
        import type { TFunction } from 'i18next';
        import type en from '@/i18n/locales/en.json';
        import type ko from '@/i18n/locales/ko.json';
        import { type Language } from '../i18n/languages';
        import type Translation = require('react-i18next');
        export type * from '@/i18n';
        export { type Language } from 'i18n/languages';
        type Pack = typeof import('@/i18n');
        import value from './i18nHelpers';
        export * from 'other-i18next';
    `)).toEqual([]);
    for (const file of ['components/Page.tsx', 'utils/Chart/chart.test.ts']) {
        expect(scan(file, "import i18n from '@/i18n'")).toEqual([]);
    }
});

test.each(['components/Page.tsx', 'utils/example.test.ts', 'example.spec.tsx', '__tests__/helper.ts', '__mocks__/module.ts', '__fixtures__/sample.ts'])(
    'rejects standalone initialization in %s', file => {
        const errors = scan(file, "import '@/i18n'; import './i18n'; import '../../i18n'; import '@/i18n/./index'; import {} from '@/i18n';");
        expect(errors.map(error => error.rule)).toEqual(['initialization', 'initialization', 'initialization', 'initialization', 'initialization']);
    }
);

test('requires main.tsx to initialize i18n as its first statement', () => {
    expect(scan('main.tsx', "import './i18n'; import App from './App';")).toEqual([]);
    expect(scan('main.tsx', "import App from './App'; import './i18n';")).toEqual([
        expect.objectContaining({ rule: 'initialization' }),
        expect.objectContaining({ rule: 'initialization' }),
    ]);
    expect(scan('main.tsx', "import App from './App';")).toEqual([expect.objectContaining({ rule: 'initialization' })]);
    expect(scan('main.tsx', "import './i18n?raw';")).toEqual([expect.objectContaining({ rule: 'initialization' })]);
    expect(scan('main.tsx', "import {} from './i18n';")).toEqual([expect.objectContaining({ rule: 'initialization' })]);
    expect(scan('main.tsx', "import './i18n'; import '@/i18n';")).toEqual([expect.objectContaining({ rule: 'initialization' })]);
});

test('allows entry point initialization, named imports and unrelated side effects', () => {
    expect(scan('main.tsx', "import './i18n';")).toEqual([]);
    expect(scan('Page.tsx', "import engine from '@/i18n'; import './styles'; import './i18nHelpers';")).toEqual([]);
    expect(scan('Page.test.tsx', "import ko from '@/i18n/locales/ko.json'; const example = \"import '@/i18n'\";")).toEqual([]);
});

test.each([
    "code === 'en'", "'ko' !== code", "locale == 'en-US'", "'KO-kr' != locale",
    "locale === ('ko-Kore' as const)", "'en-Latn-US' === locale", "locale !== `en-001`",
    "locale === (flag ? 'ko' : 'en')", "locale === ('ko' + '-KR')",
    "locale === ('ko' + '-' + 'KR')", "locale === (('ko') + '-KR')",
    "switch (locale) { case 'ko': return 'a'; default: return 'b'; }",
    "const korean = 'ko'; if (locale === korean) return 'a';",
    "if (i18n.language.startsWith('ko')) return 'a';",
    "if (runtime.language.includes('ko')) return 'a';",
    "if (['ko', 'ko-KR'].includes(i18n.language)) return 'a';",
    "const codes = ['ko']; if (codes.includes(i18n.language)) return 'a';",
    "const ko = 'ko'; if ([ko].includes(i18n.language)) return 'a';",
])('rejects a registered language comparison: %s', text => {
    expect(scan('components/Page.tsx', text)).toEqual([expect.objectContaining({ rule: 'comparison' })]);
});

test('allows locale arguments, defaults, unrelated comparisons and i18n or test code', () => {
    expect(scan('components/Page.tsx', `
        new Intl.DateTimeFormat('en-US', { month: 'short' });
        const locale = preference ?? 'en-US';
        const options = { lng: 'en' };
        type === 'sql' || unit !== 'ns' || unit == 'us' || 'in' != token;
        code === 'fr' || code === 'english' || code !== 'en_US';
    `)).toEqual([]);
    for (const file of ['i18n/index.ts', 'components/Page.test.tsx', '__tests__/helper.ts']) {
        expect(scan(file, "language === 'ko'")).toEqual([]);
    }
});

test('the guard reports each forbidden pattern and permits lazy lookups and stable keys', () => {
    const file = 'components/newBoard/example.tsx';
    const errors = scan(file, `
        import runtime from 'i18next';
        import ko from '@/i18n/locales/ko.json?raw';
        export { default as pack } from './locales/zh-Hant.json';
        require('./locales/fr.json');
        import.meta.glob('./locales/*.json');
        import.meta.glob('./i18n/*/*.json', { eager: true, import: 'login' });
        import pack from './i18n/ko.json.gz?url&inline';
        new URL('./locales/ko.json', import.meta.url);
        new URL('@/i18n/locales/zh-Hans.json?inline', import.meta.url);
        const initial = (() => i18n.t('settings.language.label'))();
        const labels = [1].map(() => i18n.t('settings.language.label'));
        const BAD_KEY = 'missing.const.key' as const;
        function Row() {
            const { t: renamedT, i18n: renamedI18n } = useTranslation();
            React.useState(t('settings.language.label'));
            return <Trans key={i18n.t('settings.language.label')} i18nKey="missing.example">Hello {renamedT('missing.renamed')}{renamedI18n.t('missing.renamedI18n')}{runtime.t('missing.runtime')}{t(BAD_KEY)}{t('login')}</Trans>;
        }
        function label() { return t(flag ? 'missing.alt' : 'settings.language.label'); }
        function aliases(translate: TFunction) {
            const liveT = runtime.t.bind(runtime);
            const tRef = useRef(t);
            return [liveT('missing.live'), tRef.current('missing.ref'), translate('missing.param')];
        }
    `).map(error => error.message);
    expect(errors.filter((e) => e.includes('locale import'))).toHaveLength(8);
    expect(errors.filter((e) => e.includes('module translation'))).toHaveLength(2);
    for (const reason of ['translated React key', 'translated initial state', 'literal JSX']) {
        expect(errors.filter((e) => e.includes(reason))).toHaveLength(1);
    }
    for (const { code } of locales) {
        expect(errors.filter((e) => e.includes('missing ' + code + ':'))).toHaveLength(9);
        expect(errors.filter((e) => e.includes('non-string ' + code + ':'))).toHaveLength(1);
    }
    expect(scan(file, `
        import en from './locales/en.json';
        new URL('./locales/en.json', import.meta.url);
        const Row = () => <Trans key="id" i18nKey={'settings.language.label'}>{t('archive-warnings.header.title', { count: 2 })}{t('timer-reference.hints', { returnObjects: true })}</Trans>;
    `)).toEqual([]);
});

test('catches aliased useTranslation, hook result variables, const templates/shorthand plural options, and glob wildcards/classes', () => {
    const errors = scan('components/Page.tsx', `
        import * as R from 'react-i18next';
        import { useTranslation as useTr } from 'react-i18next';
        const badOpts = { foo: 'bar' };
        const strCount = '1';
        const prefix = 'missing';
        function A() {
            const { t: tr } = useTr();
            const hookObj = useTr();
            const { t: nsT } = R.useTranslation();
            const memberT = useTranslation().t;
            const [arrT] = useTr();
            const count = '1';
            return [
                tr('missing.aliasedHook'),
                hookObj.t('missing.hookObj'),
                nsT('missing.nsHook'),
                memberT('missing.memberHook'),
                arrT('missing.arrayHook'),
                tr(\`\${prefix}.fromConst\`),
                tr(\`missing.\${cond ? 'first' : 'last'}\`),
                tr('sql-ui.rows.label'),
                tr('sql-ui.rows.label', badOpts),
                tr('sql-ui.rows.label', { count: '1' }),
                tr('sql-ui.rows.label', { count: strCount }),
                tr('sql-ui.rows.label', { count }),
                tr('sql-ui.rows.label', { count: 2 }),
            ];
        }
    `).map((error) => error.message);
    for (const { code } of locales) {
        expect(errors).toEqual(expect.arrayContaining([
            expect.stringContaining(`missing ${code}: missing.aliasedHook`),
            expect.stringContaining(`missing ${code}: missing.hookObj`),
            expect.stringContaining(`missing ${code}: missing.nsHook`),
            expect.stringContaining(`missing ${code}: missing.memberHook`),
            expect.stringContaining(`missing ${code}: missing.arrayHook`),
            expect.stringContaining(`missing ${code}: missing.fromConst`),
            expect.stringContaining(`missing ${code}: missing.first`),
            expect.stringContaining(`missing ${code}: missing.last`),
            expect.stringContaining(`missing count for plural ${code}: sql-ui.rows.label`),
        ]));
    }
    expect(errors.filter((e) => e.includes('sql-ui.rows.label'))).toHaveLength(locales.length * 5);

    for (const apiCode of [
        "export * from '/src/utils/messages.ts';",
        "export const msgs = import.meta.glob('/src/utils/messages.ts', { eager: true });",
        "export const msgs = import.meta.glob('/src/utils/*.ts', { eager: true });",
        "export const msgs = import.meta.glob('/src/utils/**/*.ts', { eager: true });",
        "export const msgs = import.meta.glob('/src/utils/*.{ts,tsx}', { eager: true });",
        "export const msgs = import.meta.glob('/src/utils/?essages.ts', { eager: true });",
        "export const msgs = import.meta.glob('/src/utils/[m]essages.ts', { eager: true });",
    ]) {
        const files = new Map<string, string>([
            ['api/core/index.ts', apiCode],
            ['utils/messages.ts', "import i18n from 'i18next'; export const label = () => i18n.t('settings.language.label');"],
        ]);
        expect(findTransitiveNonUiI18nLeaks(files)).toHaveLength(1);
    }
});

test('keeps local notifications live and lets raw server reasons pass through', () => {
    const reports = scan('components/Notice.tsx', `
        function show() {
            Toast.error('Cannot open this file.');
            Toast.error(i18n.t('file-create.failed.error'));
            Toast.error(res.reason || t('file-create.failed.error'), { id: 'save' });
            Toast.error(res.reason);
            Toast.error(t('file-create.failed.error'), { content: <LiveText render={t => t('file-create.failed.error')} /> });
            showTranslatedToast(Toast.error, t => t('file-create.failed.error'));
        }
    `);
    expect(reports.map(report => report.message.substring(report.message.indexOf(' ') + 1))).toEqual(['literal toast', 'fixed toast translation', 'fixed toast translation']);
});
