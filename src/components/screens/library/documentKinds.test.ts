import type { GBoardListType } from '@/features/tabs/runtime';
import { copyName, freeName, isNameless, suggestName } from './documentKinds';

const tab = (aRest: object) => ({ type: 'sql', name: 'SQL', path: '', code: '', ...aRest }) as unknown as GBoardListType;

it.each([
    ['its first comment', { code: '\n-- Line A: current\nSELECT 1;' }, 'Line A current.sql'],
    ['a comment of a TQL', { type: 'tql', name: 'TQL', code: '// Shift report\nSQL()' }, 'Shift report.tql'],
    ['the comment after the lines that say how it runs', { code: '-- env: tz=UTC\n-- env: timeformat=ms\n-- Daily\nSELECT 1;' }, 'Daily.sql'],
    ['its editor, with only such lines', { code: '-- env: tz=UTC\nSELECT 1;\n-- Daily' }, 'SQL.sql'],
    ['its editor, with an empty comment', { code: '--\nSELECT 1;' }, 'SQL.sql'],
    ['its own name', { name: 'daily.sql', code: '-- other' }, 'daily.sql'],
    ['its file', { name: 'shift.sql', path: '/a/', code: '-- other' }, 'shift.sql'],
])('offers a tab %s', (_aCase, aTab, aName) => expect(suggestName(tab(aTab))).toBe(aName));

it('numbers a name that is taken, before its ending', () => {
    const docs = (...aNames: string[]) => aNames.map((name) => ({ name }));
    expect(freeName('SQL.sql', docs('other.sql'))).toBe('SQL.sql');
    expect(freeName('SQL.sql', docs('SQL.sql', 'SQL 2.sql'))).toBe('SQL 3.sql');
    expect(freeName('a.b $1.sql', docs('a.b $1.sql'))).toBe('a.b $1 2.sql');
    expect(freeName(copyName('daily.sql'), docs('daily copy.sql'))).toBe('daily copy 2.sql');
});

it.each([
    ['', true],
    ['.sql', true],
    [' .SQL', true],
    ['a', false],
    ['.tql', false],
])('%p has no name to save under: %p', (aName, aIsNameless) => expect(isNameless(aName, 'sql')).toBe(aIsNameless));
