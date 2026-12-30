import { parseSqlStringLiteral, sqlIdentifierPath, sqlString } from './queryText';

// Board variables and user text are put into SQL/TQL/chart code with String.replace. Both sides of that
// call read some characters as syntax: the pattern as a regular expression, the replacement's `$&` `$'`
// `$1` `$$` as back-references. A board variable name or value is text the user typed, so neither side
// may read it as syntax (#1558).

const escapeRegExp = (aText: string) => aText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds a board variable name such as `{{a(b}}` as the characters it is, never as a regular expression. */
export const variableKeyRegExp = (aKey: unknown) => new RegExp(escapeRegExp(String(aKey)), 'g');

/** A String.replace/replaceAll replacement that inserts `aValue` as typed: `$&` `$'` `$1` `$$` stay literal. */
export const literalReplacement = (aValue: unknown) => () => String(aValue);

export const VARIABLE_REGEX = /\{\{.*?\}\}/g;
export const VARIABLE_RM_REGEX = /^{+|}+$/g;

type Entry = { key: string; value: unknown };
type Rewrite = (text: string) => string;
const unchanged: Rewrite = text => text;
export const isWordKey = (key: string) => /^[\p{L}\p{N}_$]+$/u.test(key);
export const insideWord = (text: string, key: string, index: number) => {
    // Match offsets count UTF-16 units. A neighboring letter or digit can take two.
    const end = index + key.length;
    return isWordKey(key) && (/[\p{L}\p{N}_$]$/u.test(text.slice(Math.max(0, index - 2), index)) || /^[\p{L}\p{N}_$]/u.test(text.slice(end, end + 2)));
};

export function variablePattern(keys: Iterable<string>) {
    const ordered = Array.from(new Set(keys)).filter(Boolean).sort((a, b) => b.length - a.length);
    return new RegExp(ordered.map(escapeRegExp).join('|') || '(?!)', 'g');
}

export const filterComparison = /^(?:=|!=|<>|<=?|>=?)$/i;
export const negatableFilterOperator = /^(?:I?LIKE|IN|BETWEEN|REGEXP|RLIKE)$/i;

// Legacy filters use double quotes for both identifiers and values. Follow
// source tokens only: comments and inserted variable text cannot change roles.
function typedFilterQuotes() {
    const scopes = [{ values: false, rhs: false, between: false }];
    return (segment: string, kind: 'code' | 'identifier' | 'literal') => {
        if (kind !== 'code') return scopes[scopes.length - 1].rhs;
        for (const [token] of segment.matchAll(/\{\{[^{}]*\}\}|[\w$]+|!=|<>|<=|>=|->>?|\|\||\S/g)) {
            const word = token.toUpperCase();
            const scope = scopes[scopes.length - 1];
            if (word === '(') {
                scopes.push({ values: scope.rhs, rhs: scope.rhs, between: false });
            } else if (word === ')') {
                if (scopes.length > 1) scopes.pop();
            } else if (word === 'AND' || word === 'OR') {
                scope.rhs = word === 'AND' && scope.between;
                scope.between = false;
            } else if (word === ',') {
                scope.rhs = scope.values;
                scope.between = false;
            } else if (filterComparison.test(word) || negatableFilterOperator.test(word)) {
                scope.between = word === 'BETWEEN';
                scope.rhs = true;
            } else if (/^(?:WHERE|HAVING|ON|GROUP|ORDER|LIMIT|UNION|SELECT|FROM|AS)$/.test(word)) {
                scope.rhs = false;
                scope.between = false;
            }
            // Operands, function names and arithmetic stay on the same side.
        }
        return false;
    };
}

// Only scan the source. Neither generated code nor an inserted value is input to another replacement.
export function variableMatcher(entries: readonly Entry[]) {
    const values = new Map<string, string>();
    for (const { key, value } of entries) if (key && !values.has(key)) values.set(key, String(value));
    const pattern = variablePattern(values.keys());
    // Even an unregistered {{name}} is a whole SQL token. Its contents
    // must never match a shorter bare CSV name.
    const sqlPattern = new RegExp(`${VARIABLE_REGEX.source}|${pattern.source}`, 'g');
    // Sticky matching checks just this cursor. Keep the boundary in the
    // pattern so a longer, partial name can still yield a shorter whole key.
    let atCursor: RegExp | undefined;
    function matchAt(source: string, index: number) {
        if (!values.size) return;
        atCursor ??= new RegExp(String.raw`(?<![\p{L}\p{N}_$.])(?:${pattern.source})(?![\p{L}\p{N}_$.]|\s*\()`, 'uy');
        atCursor.lastIndex = index;
        const key = atCursor.exec(source)?.[0];
        if (key) return { key, value: values.get(key)!, end: atCursor.lastIndex };
    }

    function replace(text: string, plain: Rewrite = unchanged, reserved?: RegExp) {
        if (typeof text !== 'string') return text;
        if (!reserved && plain === unchanged) return identifier(text);
        let start = 0;
        let result = '';
        for (const match of text.matchAll(pattern)) {
            const key = match[0];
            if (reserved?.test(key) || insideWord(text, key, match.index!)) continue;
            result += plain(text.slice(start, match.index)) + values.get(key)!;
            start = match.index! + key.length;
        }
        return result + plain(text.slice(start));
    }
    function identifier(source: string) {
        return source.replace(pattern, (key, index) => insideWord(source, key, index) ? key : values.get(key)!);
    }
    // A CSV key named "max" or "in" must never change a selected SQL operation.
    function explicit(source: string) {
        return source.replace(VARIABLE_REGEX, key => values.get(key) ?? key);
    }
    // A registered {{key}} is one SQL token, even when its spelling includes
    // a quote or comment delimiter. Scan with the same offsets as the original
    // so the visitor always receives the exact name, never a rewritten key.
    const syntax = (text: string) => text.replace(/\{\{[^{}]*\}\}/g, key =>
        values.has(key) ? '{{' + '_'.repeat(key.length - 4) + '}}' : key);
    const decode = (text: string, plain: Rewrite) => text.split(/(\{\{[^{}]*\}\})/g)
        .map((part, i) => i % 2 && values.has(part) ? part : plain(part)).join('');

    // Distance checks need only the roles of tokens. Keep offsets intact
    // even when quoting the real value later changes its length.
    function filterSyntax(text: string, fullSql = false) {
        const source = syntax(text);
        if (fullSql) return source;
        const readPosition = typedFilterQuotes();
        return sqlSegments(source, (segment, kind) =>
            readPosition(segment, kind) && kind === 'identifier' ? "'" + ' '.repeat(segment.length - 2) + "'" : segment);
    }

    // Distance lookups allow text selections only inside non-tag literals.
    // Keep the operator and quotes together when choosing how to expand them.
    function sql(text: string, typedFilter = false, replaceLiteral: Rewrite = replace) {
        const readPosition = typedFilter ? typedFilterQuotes() : undefined;
        return sqlSegments(text, (segment, kind) => {
            const valuePosition = readPosition?.(segment, kind);
            if (kind === 'code') return segment.replace(sqlPattern, (key, index) => {
                if (!values.has(key) || insideWord(segment, key, index)) return key;
                // Generated SELECTs also pass through here. A function name
                // is SQL syntax unless it was written as a placeholder.
                if (isWordKey(key) && /^\s*\(/.test(segment.slice(index + key.length))) return key;
                const value = values.get(key)!;
                return /\b(?:FROM|JOIN)\s+(?:[\w$]+\.)*$/i.test(segment.slice(0, index)) ? sqlIdentifierPath(value) : value;
            });
            if (kind === 'identifier') {
                const name = decode(segment.slice(1, -1), part => part.replaceAll('""', valuePosition ? "'" : '"'));
                if (valuePosition) return sqlString(replaceLiteral(name));
                const resolved = identifier(name);
                return resolved === name ? segment : '"' + resolved.replace(/"/g, '""') + '"';
            }
            // Legacy typed filters spell an apostrophe as two double quotes.
            // Normalize the old source only, before inserting a variable's value.
            const source = typedFilter ? decode(segment, part => part.replace(/\\[\s\S]|""/g, pair => pair === '""' ? "''" : pair)) : segment;
            const literal = decode(source.slice(1, -1), part => parseSqlStringLiteral("'" + part + "'") ?? part);
            const resolved = replaceLiteral(literal);
            return resolved === literal ? source : sqlString(resolved);
        }, syntax(text));
    }
    return { replace, identifier, explicit, sql, matchAt, filterSyntax };
}
export type VariableMatcher = ReturnType<typeof variableMatcher>;

// Resolve the legacy quoting convention before looking for a tag column.
// Only ordinary typed filters use this convention, never full SQL.
const noVariables = variableMatcher([]);
export const normalizeTypedFilterSql = (text: string, fullSql = false) => fullSql ? text : noVariables.sql(text, true);

// Keep comments opaque and quotes paired, including doubled quotes and escaped apostrophes.
export function sqlSegments(text: string, visit: (part: string, kind: 'code' | 'identifier' | 'literal') => string, syntax = text) {
    const tokens = /(--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"]|"")*")/g;
    let result = '', cursor = 0;
    for (const match of syntax.matchAll(tokens)) {
        const start = match.index!;
        result += visit(text.slice(cursor, start), 'code');
        cursor = start + match[0].length;
        const part = text.slice(start, cursor);
        if (part.startsWith("'")) result += visit(part, 'literal');
        else if (part.startsWith('"')) result += visit(part, 'identifier');
        else result += part;
    }
    return result + visit(text.slice(cursor), 'code');
}
