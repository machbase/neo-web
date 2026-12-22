import i18n from '@/i18n';
import { localizeDataViewerHandoffError } from '@/components/dataViewer/handoffError';
import { TAG_ANALYZER_MAX_JSON_KEY_TEXT, jsonKeyPathLabel, jsonKeyPathToSql, jsonKeyTypeLabel, toTagAnalyzerJsonKeyPath } from './jsonKeyCatalog';

describe('jsonKeyTypeLabel', () => {
    it.each([
        ['n', 'NUMBER'],
        ['s', 'STRING'],
        ['b', 'BOOLEAN'],
    ])('labels %p as %p', (type, label) => {
        expect(jsonKeyTypeLabel(type)).toBe(label);
    });

    // Null or a nested value has nothing worth announcing, and an empty label renders as no badge.
    it('says nothing for a type it cannot name', () => {
        expect(jsonKeyTypeLabel('x')).toBe('');
        expect(jsonKeyTypeLabel(undefined)).toBe('');
    });
});
describe('jsonKeyPathLabel', () => {
    it('shows a plain key as itself and joins a nested path', () => {
        expect(jsonKeyPathLabel('[temp]')).toBe('temp');
        expect(jsonKeyPathLabel('[pos][x]')).toBe('pos.x');
    });

    // An OPC UA node may be called `[TEST] RENAME_1`. The old segment regex stopped at the first
    // `]`, so every such key rendered as `[TEST` and a dozen distinct keys looked identical.
    it('recovers a key that contains brackets of its own', () => {
        expect(jsonKeyPathLabel("['[TEST] RENAME_1']")).toBe("['[TEST] RENAME_1']");
        const labels = ["['[TEST] RENAME_1']", "['[TEST] RENAME_2']"].map(jsonKeyPathLabel);
        expect(new Set(labels).size).toBe(2);
    });

    it('returns nothing for an empty path', () => {
        expect(jsonKeyPathLabel('  ')).toBe('');
    });

    it('distinguishes dotted member names from nesting at every level', () => {
        expect(['[a.b][c]', '[a][b.c]', '[a][b][c]'].map(jsonKeyPathLabel)).toEqual(['[a.b][c]', '[a][b.c]', 'a.b.c']);
        expect(jsonKeyPathLabel("['[a.b][c]']")).toBe("['[a.b][c]']");
        expect(jsonKeyPathLabel("[' a ']")).toBe("[' a ']");
        expect(jsonKeyPathLabel("['']")).toBe("['']");
    });
});

describe('jsonKeyPathToSql', () => {
    // One spelling for both the query and the handoff. A key needing no quoting keeps its historical
    // form, so paths already stored in a .taz or .dsh are untouched.
    it('keeps a plain key plain and quotes only what needs it', () => {
        expect(jsonKeyPathToSql('[temp]')).toBe('$[temp]');
        expect(jsonKeyPathToSql('[pos][x]')).toBe('$[pos][x]');
        expect(jsonKeyPathToSql("['[TEST] RENAME_1']")).toBe("$['[TEST] RENAME_1']");
    });

    it('returns nothing for an empty path', () => {
        expect(jsonKeyPathToSql('')).toBe('');
    });
});

describe('toTagAnalyzerJsonKeyPath', () => {
    // Bracket, not dotted: `$[a.b]` addresses a literal key named `a.b` while `$.a.b` walks two
    // levels, and OPC UA node names routinely contain dots.
    it('hands over the same form the query uses', () => {
        expect(toTagAnalyzerJsonKeyPath('[Plant1.Line1.Temperature]')).toEqual({ ok: true, path: '[Plant1.Line1.Temperature]' });
        expect(toTagAnalyzerJsonKeyPath("['[TEST] RENAME_1']")).toEqual({ ok: true, path: "['[TEST] RENAME_1']" });
    });

    it('refuses a key too long for the handoff field, and an empty one', () => {
        expect(toTagAnalyzerJsonKeyPath(`[${'k'.repeat(TAG_ANALYZER_MAX_JSON_KEY_TEXT)}]`)).toMatchObject({ ok: false });
        expect(toTagAnalyzerJsonKeyPath('')).toMatchObject({ ok: false });
    });

    it('hands over a named empty key without treating it as the whole JSON column', () => {
        expect(toTagAnalyzerJsonKeyPath("['']")).toEqual({ ok: true, path: "['']" });
        expect(toTagAnalyzerJsonKeyPath("[' a ']")).toEqual({ ok: true, path: "[' a ']" });
    });
});

it('translates local JSON key validation while preserving the path and unknown messages', async () => {
    await i18n.changeLanguage('ko');
    try {
        const tooLong = toTagAnalyzerJsonKeyPath(`[${'a'.repeat(257)}]`);
        if (tooLong.ok) throw new Error('expected a long-key error');
        expect(localizeDataViewerHandoffError({ kind: 'json-key', issue: tooLong.issue }, i18n.t)).toBe('JSON 키가 Tag Analyzer에 사용하기에는 너무 깁니다 (최대 254자).');
        expect(tooLong.issue).toEqual({ code: 'too-long', params: { max: 254 } });
        expect(localizeDataViewerHandoffError({ kind: 'bridge', issue: { kind: 'external', message: 'SERVER SQL ERROR' } }, i18n.t)).toBe('SERVER SQL ERROR');
        expect(toTagAnalyzerJsonKeyPath('[SQL.tag]')).toEqual({ ok: true, path: '[SQL.tag]' });
    } finally { await i18n.changeLanguage('en'); }
});
