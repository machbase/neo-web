import { buildPanelOptionForType } from './dashboardPanelTypeChange';
import { collapsedFilters, collapsedTagCondition, GetFilterWhere } from './dashboardConditions';
import { variableMatcher } from './dashboardVariableText';
import { DefaultChartOption, DefaultCommonOption, DefaultTagTableOption, getDefaultSeriesOption } from './eChartHelper';

/**
 * A panel as CreatePanel seeds it for a brand-new chart: DefaultChartOption plus a block.
 *
 * `aFreeze` reproduces what Recoil does to a panel that has been saved to the board — it deep-freezes
 * state in dev — which is the state the type change used to crash on.
 */
const seedBlock = () => ({ ...structuredClone(DefaultTagTableOption), id: 'b1', table: 'SYS.DEMO_TAG', type: 'tag', tag: 't1' });

const seedPanel = () => {
    const sPanel: any = structuredClone(DefaultChartOption);
    sPanel.id = 'p1';
    sPanel.blockList = [seedBlock()];
    sPanel.chartOptions = structuredClone(getDefaultSeriesOption('line'));
    return sPanel;
};

const deepFreeze = (aValue: any) => {
    if (aValue && typeof aValue === 'object' && !Object.isFrozen(aValue)) {
        Object.freeze(aValue);
        Object.getOwnPropertyNames(aValue).forEach((aKey) => deepFreeze(aValue[aKey]));
    }
    return aValue;
};

describe('Pie to Geomap', () => {
    const hidden = { id: 'first', column: 'NAME', operator: 'in', value: 'OLD', typingValue: 'OLD', useTyping: true, useFilter: false };
    test.each(['tag', 'vir_tag', 'log', 'view', 'transaction'])('expands just the effective %s condition', type => {
        const panel = seedPanel();
        const block = { ...seedBlock(), type, name: 'NAME', useCustom: false, tag: "A,B's", tableInfo: [['NAME', 5]],
            filter: [hidden, { ...hidden, id: 'second', useFilter: true }] };
        const original = deepFreeze({ ...panel, type: 'Pie', blockList: [block] });
        const before = structuredClone(original);
        const [next] = buildPanelOptionForType(original, 'Geomap', 'edit').blockList;
        expect(next.useCustom).toBe(true);
        expect(next.filter).toHaveLength(1);
        expect(next.filter[0]).toMatchObject({ id: 'first', useTyping: false });
        const where = GetFilterWhere(collapsedFilters(block), false, block);
        expect(GetFilterWhere(next.filter, true, next)).toBe(where);
        expect(next.filter[0].typingValue).toBe(where);
        expect(next.filter[0].useFilter).toBe(Boolean(where));
        expect(original).toEqual(before);
    });

    test.each([
        ["'T2'", "'T2'"], ["'A','B'", "'A','B'"], ['{{tag}}', "'T2'"],
        ['T 1', "'T 1'"], ['A-B', "'A-B'"], ["A,B's", "'A,B''s'"],
        ['1,2', '1,2'], ['42', '42'], ["UPPER('a')", "UPPER('a')"],
    ])('keeps the same condition for %s with no column metadata', (tag, expected) => {
        const block = { ...seedBlock(), name: 'DEVICE', useCustom: false, tag, tableInfo: [], filter: [hidden] };
        const panel = deepFreeze({ ...seedPanel(), type: 'Pie', blockList: [block] });
        const before = structuredClone(panel);
        const variables = variableMatcher([{ key: '{{tag}}', value: "'T2'" }]);
        const [next] = buildPanelOptionForType(panel, 'Geomap', 'edit').blockList;
        const where = 'DEVICE in (' + expected + ')';
        expect(GetFilterWhere(collapsedFilters(block), false, block, variables)).toBe(where);
        expect(GetFilterWhere(next.filter, true, next, variables)).toBe(where);
        const preview = tag === '{{tag}}' ? "'{{tag}}'" : expected;
        expect(next.filter[0].typingValue).toBe('DEVICE in (' + preview + ')');
        expect(collapsedTagCondition(block)).toBe('DEVICE IN (' + preview + ')');
        expect(panel).toEqual(before);
    });

    test.each(['', undefined, null])('leaves one blank form row for %p', tag => {
        const panel = deepFreeze({ ...seedPanel(), type: 'Pie', blockList: [{ ...seedBlock(), tag, useCustom: false, filter: [hidden] }] });
        const [next] = buildPanelOptionForType(panel, 'Geomap', 'edit').blockList;
        expect(next.filter).toEqual([expect.objectContaining({ id: 'first', value: '', typingValue: '', useFilter: false, useTyping: false })]);
    });

    test.each(['', '   ', 'NAME like \'old%\''])('keeps expanded SQL %p in charge', typingValue => {
        const filter = [{ ...hidden, typingValue }];
        const panel = deepFreeze({ ...seedPanel(), type: 'Pie', blockList: [{ ...seedBlock(), useCustom: true, filter }] });
        const [next] = buildPanelOptionForType(panel, 'Geomap', 'edit').blockList;
        expect(next.filter).toEqual(filter);
    });
});

describe('a chart type change never writes through to the shared defaults', () => {
    /**
     * The crash, end to end. CreatePanel used to seed a new panel with a shallow spread of
     * DefaultChartOption, so the panel's `commonOptions` WAS the module singleton; saving that panel
     * put the singleton into Recoil, which deep-freezes state in dev, and the next Adv scatter threw
     * `Cannot assign to read only property 'tooltipTrigger'`.
     *
     * Freezing the real singleton is a one-way door, so this runs against a private copy of the module
     * registry — otherwise every later test in this file would inherit the frozen defaults.
     */
    test('a saved panel that carried the shared defaults into Recoil does not break the next type change', () => {
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const sIsolated = require('./dashboardPanelTypeChange');
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const sHelper = require('./eChartHelper');
            const sSaved = { ...sHelper.DefaultChartOption, id: 'p1', blockList: [{ ...sHelper.DefaultTagTableOption, id: 'b1', table: 'SYS.DEMO_TAG', type: 'tag', tag: 't1' }] };
            deepFreeze(sSaved);
            expect(() => sIsolated.buildPanelOptionForType(sSaved, 'Adv scatter', 'create')).not.toThrow();
        });
    });

    // Adv scatter is the only type that sets a common option of its own, so it was the only one that
    // wrote to whatever object `commonOptions` happened to point at.
    test('Adv scatter leaves DefaultCommonOption.tooltipTrigger alone', () => {
        buildPanelOptionForType(seedPanel(), 'Adv scatter', 'create');
        expect(DefaultCommonOption.tooltipTrigger).toBe('axis');
        expect(DefaultChartOption.commonOptions.tooltipTrigger).toBe('axis');
    });

    // The leak was only visible one panel later: the next chart created in the same session inherited
    // the mutated default, so a plain Line panel came up with an Adv scatter's tooltip trigger.
    test('a Line panel created after an Adv scatter still gets the axis trigger', () => {
        buildPanelOptionForType(seedPanel(), 'Adv scatter', 'create');
        const sNext = buildPanelOptionForType(seedPanel(), 'Line', 'create');
        expect(sNext.commonOptions.tooltipTrigger).toBe('axis');
    });

    test('Adv scatter still gets its own item trigger', () => {
        const sPanel = buildPanelOptionForType(seedPanel(), 'Adv scatter', 'create');
        expect(sPanel.commonOptions.tooltipTrigger).toBe('item');
    });

    test('Pie still gets its own legend placement', () => {
        const sPanel = buildPanelOptionForType(seedPanel(), 'Pie', 'create');
        expect(sPanel.commonOptions.legendTop).toBe('top');
        expect(sPanel.commonOptions.legendLeft).toBe('right');
        expect(sPanel.commonOptions.legendOrient).toBe('vertical');
    });

    test('the new commonOptions is a fresh object, not the shared singleton', () => {
        const sPanel = buildPanelOptionForType(seedPanel(), 'Bar', 'create');
        expect(sPanel.commonOptions).not.toBe(DefaultCommonOption);
        expect(sPanel.commonOptions).toEqual(DefaultCommonOption);
    });

    // Editing an existing panel keeps whatever the user configured; only a brand-new panel is reset.
    test('edit mode leaves commonOptions untouched', () => {
        const sPanel = seedPanel();
        sPanel.commonOptions = { ...DefaultCommonOption, tooltipTrigger: 'none', isLegend: false };
        const sNext = buildPanelOptionForType(sPanel, 'Adv scatter', 'edit');
        expect(sNext.commonOptions.tooltipTrigger).toBe('none');
        expect(sNext.commonOptions.isLegend).toBe(false);
    });
});
