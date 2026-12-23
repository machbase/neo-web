import i18n from '@/i18n';
import { getAvailableLanguages } from '@/i18n/languages';
import { emptySetup, encodeStudio } from '../studio/studioModel';
import { compareVersions, describeChange, describeDiff, noteText, versionChanges, type VersionChange } from './compareVersions';
import { partName } from './documentParts';
import { diffLines, foldRuns } from './diffLines';

const panel = (aId: string, aOver: object = {}) => ({
    id: aId,
    title: `Panel ${aId}`,
    type: 'Line',
    x: 0,
    y: 0,
    w: 7,
    h: 7,
    blockList: [{ table: 'T', tag: 'a' }],
    ...aOver,
});
const dsh = (aPanels: object[], aBoard: object = {}) =>
    JSON.stringify({
        type: 'dsh',
        dashboard: { variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' }, title: 'D', panels: aPanels, ...aBoard },
    });
const wrk = (...aCells: [string, string][]) => JSON.stringify({ data: aCells.map(([type, contents]) => ({ type, contents, height: 200 })) });
const t = i18n.t.bind(i18n);
const told = (aKind: string, aOld: string, aNew: string) =>
    compareVersions(aKind, aOld, aNew)?.parts?.map(({ how, part, note }) => [how, partName(part, t), noteText(note, t)]);

it('counts the lines a text gained and lost', () => {
    expect(compareVersions('sql', 'a\nb', 'a\nc\nd')).toEqual({ added: 2, changed: 0, removed: 1, kept: 0 });
    expect(compareVersions('sql', 'a', 'a')).toBeUndefined();
    // only the line ends differ
    expect(compareVersions('sql', 'a\r\nb', 'a\nb')).toBeUndefined();
});

it('tells panels by their id, and says what of each changed', () => {
    const sNew = dsh([
        panel('1', {
            blockList: [
                { table: 'T', tag: 'a' },
                { table: 'T', tag: 'b' },
            ],
        }),
        panel('2', { x: 7 }),
        panel('4'),
        panel('5'),
    ]);
    // in the order they stand on the board, the ones taken out last
    expect(told('dsh', dsh([panel('1'), panel('2'), panel('3'), panel('5')]), sNew)).toEqual([
        ['changed', 'Panel 1', 'Tag b added'],
        ['added', 'Panel 4', ''],
        ['changed', 'Panel 2', 'Position or size'],
        ['removed', 'Panel 3', ''],
    ]);
    expect(compareVersions('dsh', dsh([panel('1'), panel('5')]), dsh([panel('1'), panel('5', { title: 'New' })]))?.kept).toBe(1);
});

it('says a setting of the board changed when no panel did', () => {
    expect(told('dsh', dsh([panel('1')]), dsh([panel('1')], { timeRange: { start: 'now-2h', end: 'now', refresh: 'Off' } }))).toEqual([
        ['changed', 'Time range', ''],
    ]);
});

const table = { database: 'MACHBASEDB', user: 'SYS', table: 'METER', time: 'STAMP', value: 'POWER' };

it('tells apart columns of the same analysis table and keeps its unchanged column', () => {
    const analysis = (value: string) => encodeStudio({ ...emptySetup(), sources: [table, { ...table, value }] });
    const sDiff = compareVersions('analysis', analysis('VOLTS'), analysis('AMPS'));
    expect(sDiff).toMatchObject({ kept: 1, added: 1, removed: 1, changed: 0 });
    expect(sDiff?.parts?.map(({ how, part }) => [how, part.name])).toEqual([
        ['added', 'METER · AMPS'],
        ['removed', 'METER · VOLTS'],
    ]);
    // Reordering sources changes base and default difference direction, so it must be reported as changed
    const sSwapped = compareVersions(
        'analysis',
        encodeStudio({ ...emptySetup(), sources: [table, { ...table, value: 'VOLTS' }] }),
        encodeStudio({ ...emptySetup(), sources: [{ ...table, value: 'VOLTS' }, table] }),
    );
    expect(sSwapped).toMatchObject({ added: 0, removed: 0, changed: 2, kept: 0 });
});

it('reports all intervals, chart layout and difference settings separately from analysis sources', () => {
    const sSetup = { ...emptySetup(), sources: [table, { stage: 'SYS.RAW', path: 'm.csv' }] };
    const sBefore = encodeStudio({ ...sSetup, missing: 'drop' });
    const sAfter = encodeStudio({ ...sSetup, missing: 'all', layout: 'split', diff: { left: 1, right: 0, metric: 'max' } });
    const sDiff = compareVersions('analysis', sBefore, sAfter);
    expect(sDiff).toMatchObject({ kept: 2, added: 0, removed: 0, changed: 3 });
    expect(sDiff?.parts?.map(({ part }) => part.nameKey)).toEqual([
        'workspace.library.part.missing.label',
        'workspace.library.part.layout.label',
        'workspace.library.part.difference.label',
    ]);
    expect(compareVersions('analysis', sAfter, encodeStudio(sSetup))?.changed).toBe(2);
});

it('finds a worksheet cell by what it holds: one put in does not change the ones after it', () => {
    const sOld = wrk(['mrk', '# Weekly check\nmore'], ['sql', 'SELECT 1']);
    expect(told('wrk', sOld, wrk(['mrk', 'Intro'], ['mrk', '# Weekly check\nmore'], ['sql', 'SELECT 1']))).toEqual([['added', 'Intro', '']]);
    expect(told('wrk', sOld, wrk(['mrk', '# Weekly check\nless'], ['sql', 'SELECT 1']))).toEqual([['changed', 'Weekly check', '']]);
    expect(told('wrk', sOld, wrk(['mrk', '# Weekly check\nmore']))).toEqual([['removed', 'SQL', '']]);
    expect(compareVersions('wrk', wrk(['sql', 'a']), JSON.stringify({ data: [{ type: 'sql', contents: 'a', height: 300 }] }))).toBeUndefined();
});

it('says no more than that a damaged document changed', () => {
    expect(told('dsh', '{', dsh([]))).toEqual([['changed', 'Content', '']]);
});

it('tells what is known of each version, and works each out once', () => {
    const sChanges = [5, 4, 3, 2].map((revision) => ({ revision, action: 'save', author: 'SYS', at: 0 })) as any;
    const sCache = new Map<number, VersionChange>();
    const states = (aContents: Record<number, string>, aUnread: Record<number, string> = {}) =>
        [...versionChanges('sql', sChanges, aContents, aUnread, sCache).values()].map((aChange) => aChange.state);
    expect(states({ 5: 'a' })).toEqual(['pending', 'pending', 'pending', 'cut']);
    expect(states({ 5: 'a', 4: 'a' }, { 3: 'no answer' })).toEqual(['same', 'unknown', 'unknown', 'cut']);
    expect(states({ 5: 'a', 4: 'a', 3: 'b' })).toEqual(['same', 'changed', 'pending', 'cut']);
    expect(sCache.size).toBe(2);
    expect(versionChanges('sql', [{ revision: 1 } as any], {}, {}, new Map()).get(1)).toEqual({ state: 'first' });
});

it('describes a change in words', () => {
    expect(describeDiff('sql', { added: 1, changed: 0, removed: 0, kept: 0 }, t)).toBe('1 line added');
    expect(describeDiff('dsh', { added: 2, changed: 1, removed: 1, kept: 0 }, t)).toBe('2 panels added, 1 changed, 1 removed');
    expect(describeChange('sql', { state: 'same' }, t)).toBe('Nothing changed');
});

it('has words for every count and part, in every language', () => {
    const sHows = ['added', 'changed', 'removed'];
    const sKeys = [
        ...['line', 'panel', 'chart', 'cell', 'source', 'more'].flatMap((aWord) => sHows.map((aHow) => `diff.${aWord}.${aHow}.summary`)),
        ...['panel', 'chart', 'cell', 'source'].map((aWord) => `diff.${aWord}.kept.summary`),
        ...sHows.flatMap((aHow) => [`how.${aHow}.label`, `how.${aHow}-mark.label`, `part.${aHow}.label`]),
    ].map((aKey) => `workspace.library.${aKey}`);
    for (const { code } of getAvailableLanguages())
        expect(sKeys.filter((aKey) => !i18n.exists(aKey, { lng: code, fallbackLng: [], count: 2 }))).toEqual([]);
});

it('folds the lines away from a change, three on each side of it kept', () => {
    const sOld = Array.from({ length: 20 }, (_, i) => String(i));
    const sNew = sOld.map((aLine) => (aLine === '10' ? 'x' : aLine));
    // 10 is taken out at 10 and x added at 11
    expect(foldRuns(diffLines(sOld.join('\n'), sNew.join('\n')))).toEqual([
        [0, 7],
        [15, 21],
    ]);
    // two lines are not worth a button
    expect(foldRuns(diffLines('0\n1\n2\n3\n4\na', '0\n1\n2\n3\n4\nb'))).toEqual([]);
});
