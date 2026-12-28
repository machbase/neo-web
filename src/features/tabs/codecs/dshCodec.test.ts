import { CheckDataCompatibility, getPanelLoadError } from '@/utils/CheckDataCompatibility';
import { FileDshDfltVal } from '@/utils/FileExtansion';
import { DEFAULT_VARIABLE_LIST, VARIABLE_DEFAULT_TYPE } from '@/components/dashboard/variable';
import * as defaults from '@/components/dashboard/variable/defaultVariables';
import { createEmptyDshDocument, decodeDsh, encodeDsh, isDshContentEqual } from './dshCodec';

it('keeps the original variable exports and produces independent empty dashboards', () => {
    expect(DEFAULT_VARIABLE_LIST).toBe(defaults.DEFAULT_VARIABLE_LIST);
    expect(VARIABLE_DEFAULT_TYPE).toBe(defaults.VARIABLE_DEFAULT_TYPE);
    const document = createEmptyDshDocument();
    expect(FileDshDfltVal).toStrictEqual({ dashboard: document });
    expect(document.variables).not.toBe(createEmptyDshDocument().variables);
    expect(document.panels).not.toBe(createEmptyDshDocument().panels);
});

it('saves only the dashboard and preserves its title, extensions and panel data', () => {
    const dashboard = {
        ...createEmptyDshDocument(),
        title: 'Overview',
        extra: { revision: 3 },
        panels: [{ id: 'panel', type: 'future', name: 'keep', h: 1 }],
    };
    const raw = JSON.stringify({
        ...FileDshDfltVal, dashboard, panelHeader: true, isSaved: true, selected: true,
        id: 'tab', type: 'dsh', name: 'a.dsh', path: '/', savedCode: 'old', injected: 1,
    });
    const { document, rawDashboardJson } = decodeDsh(raw);
    expect(rawDashboardJson).toBe(JSON.stringify(dashboard));
    expect(isDshContentEqual(document, rawDashboardJson)).toBe(true);
    expect(JSON.parse(encodeDsh(document))).toEqual({ dashboard });
    expect(decodeDsh(encodeDsh(document)).document).toEqual(document);
    expect(isDshContentEqual({ ...document, title: 'Edited' }, rawDashboardJson)).toBe(false);
});

it('keeps unreadable panels intact while the viewer obtains structured validation issues', () => {
    const panels = [{ id: 0, title: 'Keep' }, { id: 'p', type: 'SQL_custom', extra: [1, 2] }];
    const raw = JSON.stringify({ dashboard: { ...createEmptyDshDocument(), panels } });
    const { document, rawDashboardJson } = decodeDsh(raw);
    expect(getPanelLoadError(document.panels[0])).toEqual({ kind: 'validation', issues: [{ code: 'missing-type' }] });
    expect(getPanelLoadError(document.panels[1])).toEqual({
        kind: 'validation', issues: [{ code: 'unknown-chart', params: { value: 'SQL_custom' } }],
    });
    expect(encodeDsh(document)).toBe(raw);
    expect(isDshContentEqual(document, rawDashboardJson)).toBe(true);
});

it('takes the baseline before repairs, then compares against the submitted dashboard', () => {
    const raw = '{ "dashboard": { "title": "old", "panels": null } }';
    const { document, rawDashboardJson } = decodeDsh(raw);
    expect(rawDashboardJson).toBe('{"title":"old","panels":null}');
    expect(document).toEqual({ ...createEmptyDshDocument(), title: 'old' });
    expect(isDshContentEqual(document, rawDashboardJson)).toBe(false);
    const reopened = decodeDsh(encodeDsh(document));
    expect(isDshContentEqual(reopened.document, reopened.rawDashboardJson)).toBe(true);
});

it('does not serialize tab fields accidentally merged into a dashboard by a caller', () => {
    const document = {
        ...createEmptyDshDocument(),
        title: 'Keep',
        variables: [{ name: 'host', type: 'custom', value: 'edge-1' }] as any,
        panels: [{ id: 'panel', name: 'Panel 1', type: 'Video' }],
    };
    const withTabFields = {
        ...document, id: 'tab', name: 'a.dsh', type: 'dsh', path: '/secret/', code: 'other editor',
        savedCode: 'prior version', savedBaseline: { status: 'confirmed', value: '{}', fileRef: { path: '/', name: 'a.dsh' } },
        templateKey: 'starter/a.dsh', template: { canonicalKey: 'starter/a.dsh', origin: 'starter' },
        documentId: 'doc-1', versionFloor: '2.1.0', isSaved: true, panelHeader: true, shell: {}, sheet: [], autoRun: true,
    };
    expect(JSON.parse(encodeDsh(withTabFields))).toEqual({ dashboard: document });
    expect(isDshContentEqual(withTabFields, JSON.stringify(document))).toBe(true);
    const decodedPolluted = decodeDsh(JSON.stringify({
        dashboard: {
            ...createEmptyDshDocument(),
            savedBaseline: withTabFields.savedBaseline,
            templateKey: withTabFields.templateKey,
        },
    }));
    expect(isDshContentEqual(decodedPolluted.document, decodedPolluted.rawDashboardJson)).toBe(true);
    expect(withTabFields.id).toBe('tab');
});

it('matches the editor’s structural and semantic repairs and retains a failed panel unchanged', () => {
    const broken = { id: 'broken', type: 'Text', blockList: [7] };
    const panels = [
        { id: 'line', type: 'Line', h: 1, xAxisOptions: [{ type: 'category' }], yAxisOptions: [{}],
          blockList: [{ table: 'TAG', values: [], aggregator: 'bad' }], transformBlockList: [{}] },
        broken,
        { id: 'unit', type: 'Text', chartOptions: { unit: { id: 'bytes_SI', outFormat: 'old' } } },
        { id: 'pie', type: 'Pie', blockList: [{ table: 'V$TABLES', useCustom: true, values: [{}] }] },
        { id: 'tql', type: 'Tql' },
    ];
    const raw = JSON.stringify({ dashboard: { panels } });
    const { document, rawDashboardJson } = decodeDsh(raw);
    expect(document.panels[1]).toEqual(broken);
    expect(rawDashboardJson).toBe(JSON.stringify({ panels }));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const legacy = CheckDataCompatibility(raw, 'dsh');
        expect(encodeDsh(document)).toBe(JSON.stringify({ dashboard: legacy.dashboard }));
    } finally {
        log.mockRestore();
    }
});

it.each(['{', '[]', '{}', '{"dashboard":[]}', '{"dashboard":{"panels":{}}}'])(
    'refuses invalid dashboard input %s', (raw) => expect(() => decodeDsh(raw)).toThrow(),
);

it('keeps the raw panel baseline and distinguishes missing empty editor defaults from real edits', () => {
    const panel = {
        id: 'p', type: 'Line',
        blockList: [{ customFullTyping: { use: false, text: '' } }], yAxisOptions: [{ type: 'value' }],
    };
    const baseline = JSON.stringify({ ...createEmptyDshDocument(), panels: [panel] });
    const hydrated = {
        ...panel, distanceRange: { start: '', end: '' }, useCustomDistance: false,
        blockList: [{ customFullTyping: { use: false, text: '', dirty: false } }],
        yAxisOptions: [{ type: 'value', axisLabel: { offset: '' } }],
    };
    const equal = (value: unknown) => isDshContentEqual({ ...createEmptyDshDocument(), panels: [value] }, baseline);
    expect(equal(hydrated)).toBe(true);
    expect(equal({ ...hydrated, useCustomDistance: true })).toBe(false);
    expect(equal({ ...hydrated, distanceRange: { start: '1', end: '' } })).toBe(false);
    expect(equal({ ...hydrated, yAxisOptions: [{ type: 'value', axisLabel: { offset: 2 } }] })).toBe(false);
    expect(equal({ ...hydrated, blockList: [{ customFullTyping: { use: false, text: 'EDIT', dirty: true } }] })).toBe(false);
    expect(equal({ ...hydrated, title: 'real change' })).toBe(false);
    expect(JSON.stringify({ ...createEmptyDshDocument(), panels: [panel] })).toBe(baseline);
});

it('keeps extension data opaque when another panel is edited and saved', () => {
    const panel = { id: 'e', type: 'Extension', extension: { installName: 'notes', typeId: 'note',
        settings: { nested: [{ id: 'bytes_SI', outFormat: 'package format', text: 'keep' }] } } };
    const dashboard = { ...createEmptyDshDocument(), panels: [panel, { id: 'other', type: 'future' }] };
    const { document, rawDashboardJson } = decodeDsh({ dashboard });
    expect(isDshContentEqual(document, rawDashboardJson)).toBe(true);
    const saved = encodeDsh({ ...document, panels: [document.panels[0], { ...dashboard.panels[1], title: 'edited' }] });
    expect(decodeDsh(saved).document.panels[0]).toStrictEqual(panel);
});

it('preserves legacy Video settings when another part of the board is saved', () => {
    const video = { id: 'v', type: 'Video', title: 'Bridge', x: 1, y: 3, w: 7, h: 7,
        chartOptions: { source: { camera: 'west' }, event: { offset: 3 }, sync: true }, useCustomTime: true,
        timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' } };
    const { document } = decodeDsh({ dashboard: { ...createEmptyDshDocument(), panels: [video] } });
    const saved = encodeDsh({ ...document, title: 'Another title' });
    expect(decodeDsh(saved).document.panels).toEqual([video]);
});

it('keeps every non-null extension id and settings, generating ids only when missing', () => {
    const panels = [{ x: 1 }, [1], 0, 7, false, '', null, undefined].map(id => ({ type: 'Extension', id, extension: { settings: { original: id } } }));
    const { document } = decodeDsh({ dashboard: { panels } });
    const saved = JSON.parse(encodeDsh(document)).dashboard.panels;
    expect(saved.slice(0, 6)).toEqual(panels.slice(0, 6));
    expect(saved[6].id).toEqual(expect.any(String));
    expect(saved[7].id).toEqual(expect.any(String));
    expect(saved[6].id).not.toBe(saved[7].id);
});
