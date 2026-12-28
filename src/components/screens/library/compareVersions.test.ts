import i18n from '@/i18n';
import { getAvailableLanguages } from '@/i18n/languages';
import { emptySetup, encodeStudio } from '../studio/studioModel';
import { compareVersions, describeChange, describeDiff, markOf, versionChanges, type VersionChange } from './compareVersions';
import { partName } from './documentParts';
import { diffLines, foldRuns } from './diffLines';
import { settingChanges } from './settingChanges';
import { mergeEditedPanel } from '@/components/dashboard/createPanel/editorSession';
import { repairDshPanel } from '@/features/tabs/codecs/dshPanel';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import { buildPanelOptionForType } from '@/utils/dashboardPanelTypeChange';
import { DefaultChartOption, DefaultLineChartOption } from '@/utils/eChartHelper';
import { upgradeDashboardPanel } from '@/utils/version/utils';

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
    compareVersions(aKind, aOld, aNew)?.parts?.map((aChange) => [markOf(aChange), partName(aChange.part, t)]);
/** `Title: A > B` of every part that was changed. */
const set = (aKind: string, aOld: string, aNew: string) =>
    compareVersions(aKind, aOld, aNew)?.parts?.flatMap(({ was, part, isPlaceOnly }) =>
        was && !isPlaceOnly ? settingChanges(was, part, t).map(({ name, from, to }) => [name, [from, to].filter((aText) => aText !== undefined).join(' > ')].filter(Boolean).join(': ')) : [],
    );

it('counts the lines a text gained and lost', () => {
    expect(compareVersions('sql', 'a\nb', 'a\nc\nd')).toEqual({ added: 2, changed: 0, removed: 1, kept: 0 });
    expect(compareVersions('sql', 'a', 'a')).toBeUndefined();
    // only the line ends differ
    expect(compareVersions('sql', 'a\r\nb', 'a\nb')).toBeUndefined();
});

it('tells panels by their id, and the ones that only moved last', () => {
    const [sOne, sTwo, sThree, sFive, sSix] = ['1', '2', '3', '5', '6'].map((aId, i) => panel(aId, { x: i * 7 }));
    // a new panel is the last in the file, wherever it stands
    const sNew = dsh([{ ...sOne, title: 'New' }, { ...sTwo, x: 0, y: 7 }, sFive, { ...sSix, h: 9 }, panel('4', { x: 14 })]);
    // the others in the order they stand on the board, the ones taken out after them
    expect(told('dsh', dsh([sOne, sTwo, sThree, sFive, sSix]), sNew)).toEqual([
        ['changed', 'New'],
        ['added', 'Panel 4'],
        ['removed', 'Panel 3'],
        ['resized', 'Panel 6'],
        ['moved', 'Panel 2'],
    ]);
    expect(compareVersions('dsh', dsh([panel('1'), panel('5')]), dsh([panel('1'), panel('5', { title: 'New' })]))?.kept).toBe(1);
});

it('knows a panel again that the editor gave another id', () => {
    const sLine = { id: 's1', table: 'T', tag: 'a' };
    const sOld = dsh([panel('1', { blockList: [sLine] }), panel('2', { y: 7 })]);
    expect(told('dsh', sOld, dsh([panel('9', { blockList: [sLine], title: 'New', x: 3 }), panel('2', { y: 7 })]))).toEqual([['changed', 'New']]);
    // saved as it was
    expect(told('dsh', sOld, dsh([panel('9', { blockList: [sLine], title: 'Panel 1' }), panel('2')]))).toBeUndefined();
    // every series of it put in anew
    expect(told('dsh', sOld, dsh([panel('9', { blockList: [{ id: 's2', table: 'U', tag: 'z' }], title: 'Panel 1' }), panel('2')]))).toEqual([['changed', 'Panel 1']]);
    // a copy is another panel, and the first is the one that was there
    expect(told('dsh', sOld, dsh([panel('1', { blockList: [sLine] }), panel('9', { blockList: [sLine], title: 'Copy', y: 7 }), panel('2')]))).toEqual([['added', 'Copy']]);
});

it('says how a panel was set and is set, by the names of its settings', () => {
    const sSeries = (aOver: object = {}) => ({ id: 's1', table: 'T', tag: 'a', name: 'NAME', value: 'VALUE', aggregator: 'avg', diff: 'none', alias: 'CPU', color: '#111111', ...aOver });
    const sOld = panel('1', { blockList: [sSeries()], commonOptions: { isLegend: true, legendTop: 'bottom' }, chartOptions: { smooth: false } });
    const now = (aOver: object) => set('dsh', dsh([sOld]), dsh([{ ...sOld, ...aOver }]));
    expect(now({ title: 'Load', commonOptions: { isLegend: false, legendTop: 'top' }, chartOptions: { smooth: true } })).toEqual([
        'Title: Panel 1 > Load',
        'Show legend: On > Off',
        'Legend · Vertical: bottom > top',
        'Smooth line: Off > On',
    ]);
    // one series is told without its name
    expect(now({ blockList: [sSeries({ tag: 'b', color: '#222222' })] })).toEqual(['Filter: NAME = a > NAME = b', 'Color: #111111 > #222222']);
    expect(now({ blockList: [sSeries({ alias: 'Load' }), sSeries({ id: 's2', alias: 'MEM' })] })).toEqual(['Series: MEM added', 'CPU · Alias: CPU > Load']);
    // nothing goes by unsaid
    expect(now({ somethingNew: 1 })).toEqual(['Other settings']);
});

it('says how the axes of a panel are set', () => {
    const sAxis = { position: 'left', scale: true, label: { title: '' }, thresholds: [], useBlockList: [0] };
    const of = (...aAxes: object[]) => dsh([panel('1', { blockList: [{ id: 's1', alias: 'CPU' }], yAxisOptions: aAxes })]);
    expect(set('dsh', of(sAxis), of({ ...sAxis, scale: false, max: '100', label: { title: 'Load' }, thresholds: [{ value: 80, color: '#f00' }] }))).toEqual([
        'yAxis · Name:  > Load',
        'yAxis · Max:  > 100',
        'yAxis · Start at zero: Off > On',
        'yAxis · Thresholds:  > 80 #f00',
    ]);
    expect(set('dsh', of(sAxis), of(sAxis, { ...sAxis, position: 'right' }))).toEqual(['yAxis: yAxis 2 added']);
});

describe('extension settings belong to the package', () => {
    const extension = (settings: unknown, title = 'Panel 1') => dsh([panel('1', {
        type: 'Extension', title, extension: { installName: 'test', typeId: 'gauge', settings },
    })]);

    it.each([
        [{ id: 'A' }, { id: 'B' }],
        [{ nested: [{ dirty: true }] }, { nested: [{ dirty: false }] }],
        [{ value: 1 }, { value: '1' }],
        [{ value: [] }, { value: {} }],
        [{ text: '' }, {}],
        [{ 'a.b': true }, { a: { b: true } }],
        [{ value: [1, 2] }, { value: [2, 1] }],
        [{}, undefined],
    ])('detects JSON changes in both the summary and details (%#)', (before, after) => {
        const oldFile = extension(before);
        const newFile = extension(after);
        expect(told('dsh', oldFile, newFile)).toEqual([['changed', 'Panel 1']]);
        expect(set('dsh', oldFile, newFile)).toEqual(['Other settings']);
    });

    it('ignores only the order of object keys, including objects in arrays', () => {
        const oldFile = extension({ id: 'A', entries: [{ dirty: true, value: [1, '2'] }] });
        const newFile = extension({ entries: [{ value: [1, '2'], dirty: true }], id: 'A' });
        expect(compareVersions('dsh', oldFile, newFile)).toBeUndefined();
    });

    it('shows the package change alongside another named change in the details', () => {
        expect(set('dsh', extension({ id: 'A' }), extension({ id: 'B' }, 'New'))).toEqual(['Title: Panel 1 > New', 'Other settings']);
    });
});

describe('changing the type of the same dashboard panel', () => {
    const note = {
        id: 'chart', type: 'Extension', title: 'Pump', theme: 'vintage',
        extension: { installName: 'notes', typeId: 'note', settings: { text: 'initial' } },
    };
    const line = panel('chart', { title: 'Flow', theme: 'dark' });
    const tql = (type: string) => ({ id: 'chart', type, title: 'New chart', tqlInfo: { path: 'before.tql', params: [] } });
    const saved = (aPanel: object) => JSON.stringify(getBoardSaveData({ type: 'dsh', dashboard: { panels: [aPanel] } }));
    const edited = (before: object, draft: object) => set('dsh', saved(before), saved(mergeEditedPanel(before, draft)));

    it('keeps the saved distance window when only the chart type changes to an extension', () => {
        const distance = { useCustomDistance: true, distanceRange: { start: 10, end: 80 } };
        const before = repairDshPanel({
            ...line, ...distance,
            blockList: [{ table: 'SYS.ROUTE', tag: 'car', time: 'ODOMETER', timeType: 20, timeBaseTime: true }],
        }) as object;
        const after = mergeEditedPanel(before, { ...note, title: 'Flow', theme: 'dark' });
        expect(after).toMatchObject(distance);
        expect(set('dsh', saved(before), saved(after))).toEqual(['Chart type: Line > Extension', 'Other settings']);
        expect(set('dsh', saved(before), saved({ ...after, useCustomDistance: false, distanceRange: { start: 20, end: 90 } }))).toEqual([
            'Chart type: Line > Extension', 'Custom distance range: On > Off', 'Distance range: 10 to 80 > 20 to 90', 'Other settings',
        ]);
    });

    it('omits the default axes when a saved extension becomes a TQL chart and reports explicit edits', () => {
        const before = { ...note, childBoard: 'dir/First.dsh' };
        const chart = buildPanelOptionForType(structuredClone(DefaultChartOption), 'Tql chart', 'edit');
        const draft = {
            ...chart, title: before.title, theme: before.theme, childBoard: before.childBoard,
            tqlInfo: { ...chart.tqlInfo, path: 'converted.tql' },
        };
        expect(edited(before, draft)).toEqual(['Chart type: Extension > Tql chart', 'Tql path:  > converted.tql']);
        expect(edited(before, { ...draft, title: 'Flow', theme: 'dark' })).toEqual([
            'Title: Pump > Flow', 'Chart type: Extension > Tql chart', 'Theme: vintage > dark', 'Tql path:  > converted.tql',
        ]);
    });

    it.each(['Line', 'Tql', 'Tql chart'])('shows the linked board separately when %s becomes an extension', (type) => {
        const before = repairDshPanel(type === 'Line' ? line : tql(type)) as object;
        expect(edited(before, { ...note, childBoard: 'dir/Child.DSH' })).toEqual([
            type === 'Line' ? 'Title: Flow > Pump' : 'Title: New chart > Pump',
            type === 'Line' ? 'Chart type: Line > Extension' : 'Chart type: Tql chart > Extension',
            'Theme: dark > vintage', 'Linked board:  > dir/Child.DSH', 'Other settings',
        ]);
    });

    it.each([
        [undefined, 'dir/Child.DSH'],
        ['dir/First.dsh', 'dir/Child.DSH'],
        ['dir/First.dsh', undefined],
    ])('shows just the linked board when the path changes from %s to %s', (from, to) => {
        expect(edited({ ...note, childBoard: from }, { ...note, childBoard: to })).toEqual([`Linked board: ${from ?? ''} > ${to ?? ''}`]);
    });

    it('omits an unchanged linked board even when a package setting named childBoard changes', () => {
        const linked = { ...note, childBoard: 'dir/Child.DSH' };
        expect(edited(linked, linked)).toBeUndefined();
        const extension = { ...note.extension, settings: { ...note.extension.settings, childBoard: 'other.dsh' } };
        expect(edited(linked, { ...linked, extension })).toEqual(['Other settings']);
    });

    it('keeps the legacy Video link separate from a panel link', () => {
        const video = (childBoard: string) => dsh([panel('1', { type: 'Video', chartOptions: { childBoard } })]);
        expect(set('dsh', video('first.dsh'), video('second.dsh'))).toEqual(['Child dashboard: first.dsh > second.dsh']);
    });

    it.each(['Tql', 'Tql chart'])('shows the type and title when %s becomes an extension', (type) => {
        expect(set('dsh', dsh([tql(type)]), dsh([note]))).toEqual([
            'Title: New chart > Pump', 'Chart type: Tql chart > Extension', 'Theme: dark > vintage', 'Other settings',
        ]);
    });

    it('shows the title, type and theme when a line chart becomes an extension', () => {
        expect(set('dsh', dsh([line]), dsh([note]))).toEqual(['Title: Flow > Pump', 'Chart type: Line > Extension', 'Theme: dark > vintage', 'Other settings']);
    });

    it('shows the same fields when an extension becomes a line chart', () => {
        expect(set('dsh', dsh([note]), dsh([line]))).toEqual(expect.arrayContaining(['Title: Pump > Flow', 'Chart type: Extension > Line', 'Theme: vintage > dark']));
    });

    it('detects a change of extension type even with the same settings', () => {
        const alternate = { ...note, extension: { ...note.extension, typeId: 'alt' } };
        expect(set('dsh', dsh([note]), dsh([alternate]))).toEqual(['Other settings']);
    });

    it('still omits generated options when a TQL chart becomes a line chart', () => {
        const before = repairDshPanel(tql('Tql chart')) as object;
        const after = buildPanelOptionForType(before, 'Line', 'edit');
        expect(set('dsh', dsh([before]), dsh([after]))).toEqual(['Chart type: Tql chart > Line']);
    });
});

describe('what the editor writes by itself is not told', () => {
    const TYPES = ['Bar', 'Scatter', 'Adv scatter', 'Gauge', 'Pie', 'Liquid fill', 'Tql chart', 'Text', 'Geomap'];
    const line = (aOver: object = {}) => ({ id: 'a', table: 'T', tag: 'temp', alias: 'A', values: [{ id: 'v', value: 'VALUE', aggregator: 'avg' }], color: '#111', isVisible: true, ...aOver });
    // as the editor has it, once the file was read
    const sLine = repairDshPanel(panel('1', { theme: 'dark', blockList: [line()], chartOptions: { ...DefaultLineChartOption } })) as object;

    it.each(TYPES)('another type, %s, with the options it begins with', (aType) => {
        const sNow = buildPanelOptionForType(structuredClone(sLine), aType, 'edit');
        if (aType === 'Text') Object.assign(sNow.chartOptions, { color: [['default', '#eeeeee']], chartColor: '#eeeeee' });
        expect(set('dsh', dsh([sLine]), dsh([sNow]))).toEqual([`Chart type: Line > ${aType}`]);
    });

    it('but what was set after the type was changed is', () => {
        const sNow = buildPanelOptionForType(structuredClone(sLine), 'Gauge', 'edit');
        expect(set('dsh', dsh([sLine]), dsh([{ ...sNow, chartOptions: { ...sNow.chartOptions, max: 500 } }]))).toEqual(['Chart type: Line > Gauge', 'Max: 100 > 500']);
    });

    it('an empty input, a number as a text, and what it finds out of the table', () => {
        const sAxis = { position: 'left', max: 50, label: { title: '' }, useBlockList: [0] };
        const sOld = dsh([panel('1', { blockList: [line()], yAxisOptions: [sAxis], transformBlockList: [{ id: 't', value: 'A', selectedBlockIdxList: [0] }] })]);
        const sNow = panel('1', {
            blockList: [line({ timeType: 6, timeBaseTime: true })],
            yAxisOptions: [{ ...sAxis, min: '', max: '50' }],
            transformBlockList: [{ id: 't', value: 'A', selectedBlockIdxList: [0], valid: true }],
        });
        expect(compareVersions('dsh', sOld, dsh([sNow]))).toBeUndefined();
    });

    it('the numbers of the series after one that was taken out', () => {
        const [sA, sB, sC] = ['A', 'B', 'C'].map((alias) => line({ id: alias, alias }));
        const of = (aLines: object[], aIndex: number) => dsh([panel('1', { blockList: aLines, yAxisOptions: [{ position: 'left', label: {}, useBlockList: [aIndex] }] })]);
        expect(set('dsh', of([sA, sB, sC], 2), of([sB, sC], 1))).toEqual(['Series: A removed']);
    });

    it('the units of a dashboard of an earlier release', () => {
        const sOld = panel('1', { version: '1.0.0', blockList: [line()], commonOptions: { tooltipUnit: '%' }, yAxisOptions: [{ position: 'left', label: { title: '', unit: 'V' } }] });
        const sNow = { ...upgradeDashboardPanel(sOld), title: 'New' };
        expect(set('dsh', dsh([sOld]), dsh([sNow]))).toEqual(['Title: Panel 1 > New']);
    });

    it('the ids of variables that were read in from a file', () => {
        const of = (aIds: string, aUse = 'x') => ({ variables: ['line', 'site'].map((aName) => ({ id: aIds + aName, label: aName, key: `{{${aName}}}`, use: { id: `${aIds}u`, value: aName === 'site' ? aUse : 'x' } })) });
        expect(compareVersions('dsh', dsh([], of('a')), dsh([], of('b')))).toBeUndefined();
        expect(set('dsh', dsh([], of('a')), dsh([], of('b', 'y')))).toEqual(['site changed']);
    });
});

it('reads out a range of distance, the density of a chart and the series a transform takes', () => {
    const sRange = { distanceRange: { start: 1000, end: 138000 } };
    expect(set('dsh', dsh([], { distanceRange: { start: 'last-5000', end: 'last' } }), dsh([], sRange))).toEqual(['last-5000 to last > 1,000 to 138,000']);
    const sLines = ['A', 'B'].map((alias) => ({ id: alias, table: 'T', alias }));
    const of = (...selectedBlockIdxList: number[]) => dsh([panel('1', { blockList: sLines, transformBlockList: [{ id: 't', value: 'A', selectedBlockIdxList }] })]);
    expect(set('dsh', of(0), of(1, 0))).toEqual(['Series: A > A, B']);
});

describe('which panel is which', () => {
    // a series picked in the panel, of the id every panel made in one sitting has
    const line = (aTag: string, aOver: object = {}) => ({ id: 'first', table: 'T', tag: aTag, color: '#111', ...aOver });
    const of = (aId: string, aTitle: string, aTag: string, aOver: object = {}) => panel(aId, { title: aTitle, blockList: [line(aTag)], ...aOver });
    const sTemp = of('1', 'Temp', 'temp', { y: 0 });
    const sLoad = of('2', 'Load', 'load', { y: 7 });

    it('does not take a new panel for one that was taken out', () => {
        expect(told('dsh', dsh([sTemp, sLoad]), dsh([sLoad, of('9', 'Vibration', 'vib')]))).toEqual([
            ['added', 'Vibration'],
            ['removed', 'Temp'],
        ]);
        // the last one taken out, and a new one put in the place it had in the file
        expect(told('dsh', dsh([sTemp, sLoad]), dsh([sTemp, of('9', 'Vibration', 'vib', { x: 20 })]))?.slice(0, 2)).toEqual([
            ['added', 'Vibration'],
            ['removed', 'Load'],
        ]);
    });

    it('knows the one that was changed from the one that was taken out', () => {
        const sColored = { ...sLoad, id: '9', blockList: [line('load', { color: '#222' })] };
        expect(told('dsh', dsh([sTemp, sLoad]), dsh([sColored]))).toEqual([
            ['changed', 'Load'],
            ['removed', 'Temp'],
        ]);
        expect(set('dsh', dsh([sTemp, sLoad]), dsh([sColored]))).toEqual(['Color: #111 > #222']);
    });

    it.each([
        ['another table and title at once', of('2', 'New chart', ''), panel('9', { title: 'Vibration', blockList: [{ id: 'other', table: 'V', tag: 'vib' }] }), 'Vibration'],
        ['a title, with no series to know it by', panel('2', { type: 'Tql chart', title: 'Spectrum', blockList: [], tqlInfo: { path: 'a.tql' } }), panel('9', { type: 'Tql chart', title: 'FFT', blockList: [], tqlInfo: { path: 'a.tql' } }), 'FFT'],
        ['another file, and another place', panel('2', { type: 'Tql chart', title: 'FFT', blockList: [], tqlInfo: { path: 'a.tql' } }), panel('9', { type: 'Tql chart', title: 'FFT', blockList: [], tqlInfo: { path: 'b.tql' }, x: 9 }), 'FFT'],
    ])('knows one that was given %s', (_name, aWas, aNow, aTitle) => {
        expect(told('dsh', dsh([sTemp, aWas]), dsh([sTemp, aNow]))).toEqual([['changed', aTitle]]);
    });

    it('leaves a video alone when a panel it plays along with was changed', () => {
        const cam = (...aIds: string[]) => panel('5', { type: 'Video', title: 'Cam', blockList: [], x: 20, chartOptions: { dependent: { panels: aIds } } });
        expect(told('dsh', dsh([sTemp, cam('1')]), dsh([{ ...sTemp, id: '9', title: 'Temp 2' }, cam('9')]))).toEqual([['changed', 'Temp 2']]);
        expect(told('dsh', dsh([sTemp, sLoad, cam('1')]), dsh([sTemp, sLoad, cam('2')]))).toEqual([['changed', 'Cam']]);
    });
});

it('tells where panels are shown, not where the file has them', () => {
    // never dragged: all of them saved at the corner, and shown one under another
    const sStack = ['A', 'B', 'C', 'D'].map((aId) => panel(aId, { title: aId, w: 17 }));
    const shown = (aDsh: string) => compareVersions('dsh', dsh([]), aDsh)!.layout!.to.map(({ name, place }) => [name, place!.x, place!.y]);
    expect(shown(dsh(sStack))).toEqual([
        ['A', 0, 0],
        ['B', 0, 7],
        ['C', 0, 14],
        ['D', 0, 21],
    ]);
    // one dragged beside the first writes down where all of them are
    const sDragged = [sStack[0], { ...sStack[1], y: 7 }, { ...sStack[2], y: 14 }, { ...sStack[3], x: 17 }];
    expect(told('dsh', dsh(sStack), dsh(sDragged))).toEqual([['moved', 'D']]);
    // past the edge
    expect(shown(dsh([panel('A', { title: 'A', x: 30, w: 17 })]))).toEqual([['A', 19, 0]]);
});

it('says no more than that a damaged panel was set otherwise', () => {
    const sOld = panel('1', { blockList: [{ id: 's1', table: 'T', alias: 'CPU' }], yAxisOptions: [{ thresholds: [], useBlockList: [0] }] });
    expect(set('dsh', dsh([sOld]), dsh([{ ...sOld, blockList: [null] }]))).toEqual(['Other settings']);
    expect(set('dsh', dsh([sOld]), dsh([{ ...sOld, yAxisOptions: [{ thresholds: [null], useBlockList: [0] }] }]))).toEqual(['Other settings']);
    // a series that is not there any more, named by its number
    expect(set('dsh', dsh([{ ...sOld, chartOptions: { chartSeries: [1] } }]), dsh([{ ...sOld, chartOptions: { chartSeries: [0] } }]))?.join()).toMatch(/1 > CPU$/);
});

it('says how the board itself was set', () => {
    const now = (aBoard: object) => {
        const sOf = [dsh([panel('1')]), dsh([panel('1')], aBoard)] as const;
        return [told('dsh', ...sOf), set('dsh', ...sOf)];
    };
    expect(now({ timeRange: { start: 'now-2h', end: 'now', refresh: 'Off' } })).toEqual([[['changed', 'Time range']], ['now-1h to now > now-2h to now']]);
    expect(now({ timeRange: { start: 'now-1h', end: 'now', refresh: '10 seconds' } })[1]).toEqual(['Refresh: Off > 10 seconds']);
    expect(now({ variables: [{ id: 'v1', label: 'line', key: '{{line}}' }] })).toEqual([[['changed', 'Variables']], ['line added']]);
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
    // the first is the one the others are compared with, so another order is a change of its own
    const sSwapped = compareVersions(
        'analysis',
        encodeStudio({ ...emptySetup(), sources: [table, { ...table, value: 'VOLTS' }] }),
        encodeStudio({ ...emptySetup(), sources: [{ ...table, value: 'VOLTS' }, table] }),
    );
    expect(sSwapped).toMatchObject({ added: 0, removed: 0, changed: 1, kept: 2 });
});

it('reports all intervals, chart layout and difference settings separately from analysis sources', () => {
    const sSetup = { ...emptySetup(), sources: [table, { stage: 'SYS.RAW', path: 'm.csv' }] };
    const sBefore = encodeStudio({ ...sSetup, missing: 'drop' });
    const sAfter = encodeStudio({ ...sSetup, missing: 'all', layout: 'split', diff: { base: 1, metric: 'max' } });
    const sDiff = compareVersions('analysis', sBefore, sAfter);
    expect(sDiff).toMatchObject({ kept: 2, added: 0, removed: 0, changed: 3 });
    expect(sDiff?.parts?.map(({ part }) => part.nameKey)).toEqual([
        'workspace.library.part.missing.label',
        'workspace.library.part.layout.label',
        'workspace.library.part.difference.label',
    ]);
    expect(compareVersions('analysis', sAfter, encodeStudio(sSetup))?.changed).toBe(2);
    expect(set('analysis', sBefore, sAfter)).toEqual(['Leave out > Keep all', 'Auto > Split', 'vs. METER (Average) > vs. m.csv (Maximum)']);
    // the same base in another place among them
    const sBase = encodeStudio({ ...sSetup, diff: { base: 1, metric: 'avg' } });
    expect(told('analysis', sBase, encodeStudio({ ...sSetup, sources: [...sSetup.sources].reverse() }))).toEqual([['changed', 'Order of sources']]);
});

it('finds a worksheet cell by what it holds: one put in does not change the ones after it', () => {
    const sOld = wrk(['mrk', '# Weekly check\nmore'], ['sql', 'SELECT 1']);
    expect(told('wrk', sOld, wrk(['mrk', 'Intro'], ['mrk', '# Weekly check\nmore'], ['sql', 'SELECT 1']))).toEqual([['added', 'Intro']]);
    expect(told('wrk', sOld, wrk(['mrk', '# Weekly check\nless'], ['sql', 'SELECT 1']))).toEqual([['changed', 'Weekly check']]);
    expect(told('wrk', sOld, wrk(['mrk', '# Weekly check\nmore']))).toEqual([['removed', 'SQL']]);
    // one put in before a changed one of another kind
    expect(told('wrk', wrk(['sql', 'SELECT 1']), wrk(['mrk', '# Weekly'], ['sql', 'SELECT 2']))).toEqual([
        ['added', 'Weekly'],
        ['changed', 'SQL'],
    ]);
    // another language for the same words
    expect(told('wrk', wrk(['sql', 'a']), wrk(['tql', 'a']))).toEqual([['changed', 'TQL']]);
    // how its result is shown is kept too
    expect(set('wrk', wrk(['sql', 'a']), JSON.stringify({ data: [{ type: 'sql', contents: 'a', brief: false }] }))).toEqual(['Other settings']);
    expect(compareVersions('wrk', wrk(['sql', 'a']), JSON.stringify({ data: [{ type: 'sql', contents: 'a', height: 300 }] }))).toBeUndefined();
});

it('says no more than that a damaged document changed', () => {
    expect(told('dsh', '{', dsh([]))).toEqual([['changed', 'Content']]);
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
    // the published version is kept past the ones that followed it: the next one is not compared with it
    expect(versionChanges('sql', [{ revision: 9 }, { revision: 8 }, { revision: 2 }] as any, { 9: 'a', 8: 'b', 2: 'c' }, {}, new Map()).get(8)).toEqual({ state: 'cut' });
});

it('describes a change in words', () => {
    expect(describeDiff({ added: 1, changed: 0, removed: 2, kept: 0 }, t)).toBe('1 line added, 2 removed');
    expect(describeChange({ state: 'same' }, t)).toBe('Nothing changed');
    // what the document itself is set to is no panel, and is told by its name
    const sDiff = compareVersions('dsh', dsh([panel('1')]), dsh([panel('1'), ...['2', '3', '4'].map((aId) => panel(aId))], { timeRange: { start: 'now-2h', end: 'now', refresh: 'Off' } }))!;
    expect(describeDiff(sDiff, t)).toBe('Panel 2 added, Panel 3 added, Panel 4 added +1');
    expect(describeDiff(compareVersions('dsh', dsh([panel('1')]), dsh([panel('1')], { title: 'E' }))!, t)).toBe('Title changed');
});

it('has words for every count and part, in every language', () => {
    const sHows = ['added', 'changed', 'removed'];
    const sKeys = [
        ...['line', 'more'].flatMap((aWord) => ['added', 'removed'].map((aHow) => `diff.${aWord}.${aHow}.summary`)),
        ...['panel', 'chart', 'cell', 'source'].map((aWord) => `diff.${aWord}.kept.summary`),
        ...[...sHows, 'moved', 'resized'].flatMap((aHow) => [`how.${aHow}.label`, `how.${aHow}-mark.label`, `part.${aHow}.label`]),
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

it('tells an analysis whose sources stand in another order', () => {
    const study = (...aTags: string[]) =>
        JSON.stringify({ version: 1, sources: aTags.map((tag) => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag })), period: '1h', interval: 0, missing: 'keep' });
    expect(set('analysis', study('a', 'b'), study('b', 'a'))).toEqual(['a, b > b, a']);
    expect(told('analysis', study('a', 'b'), study('b', 'a'))).toEqual([['changed', 'Order of sources']]);
    expect(told('analysis', study('a', 'b'), study('b'))).toEqual([['removed', 'a']]);
});
