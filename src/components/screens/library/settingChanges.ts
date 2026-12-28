import type { TFunction } from 'i18next';
import { mergeEditedPanel } from '@/components/dashboard/createPanel/editorSession';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { getPanelSeriesDisplayName, type PanelSeriesDefinition } from '@/components/tagAnalyzer/seriesModel';
import type { PanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { refreshTimeLabel } from '@/i18n/refreshOptions';
import { getBlockLegendName } from '@/utils/DashboardQueryParser';
import { buildPanelOptionForType } from '@/utils/dashboardPanelTypeChange';
import { ChartThemeTextColor } from '@/utils/constants';
import { formatDistanceEdgeLabel } from '@/utils/distanceRange';
import { DefaultChartOption } from '@/utils/eChartHelper';
import { upgradeDashboardPanel } from '@/utils/version/utils';
import { formatDateTime, formatStep, presetLabel, spokenRange, type Preset } from '../catalog/catalogModel';

// What was set differently in two versions of a panel, a chart, a source or the document itself (#1610), named as the
// screen that sets it names it. What is not listed here is told as "other settings", so that nothing changes unseen.

export interface SettingChange {
    /** Empty when the part it belongs to is named already. */
    name: string;
    /** Empty when it had none; undefined when there is no before and after to tell. */
    from?: string;
    to?: string;
    isColor?: boolean;
}

type Show = (aValue: any, t: TFunction, aOwner: any) => string;
/** Where it is kept, the keys of its name from the group down, and how it is read out. */
type Field = readonly [path: string, name: string | readonly string[], show?: Show];

/** Which of the older ones each newer one was: by the first of the rules that finds one, each older one once. */
export const pairUp = <T>(aOld: readonly T[], aNew: readonly T[], ...aRules: ((aWas: T, aNow: T) => boolean)[]): Map<T, T> => {
    const sPairs = new Map<T, T>();
    const sLeft = new Set(aOld);
    for (const isSame of aRules)
        for (const aNow of aNew) {
            const sWas = sPairs.has(aNow) ? undefined : [...sLeft].find((aWas) => isSame(aWas, aNow));
            if (sWas === undefined) continue;
            sPairs.set(aNow, sWas);
            sLeft.delete(sWas);
        }
    return sPairs;
};
const at = (aValue: any, aPath: string) => aPath.split('.').reduce((aNode, aKey) => aNode?.[aKey], aValue);

/** Every value of an object by its path. An input leaves an empty text where there was nothing, and a text of digits where there was a number. */
const leavesOf = (aValue: unknown, aPath = '', aOut = new Map<string, unknown>()) => {
    if (aValue !== null && typeof aValue === 'object')
        for (const [aKey, aChild] of Object.entries(aValue)) leavesOf(aChild, aPath ? `${aPath}.${aKey}` : aKey, aOut);
    else if (aValue !== undefined && aValue !== '') aOut.set(aPath, typeof aValue === 'number' ? String(aValue) : aValue);
    return aOut;
};
/** The same text for the same values, whatever has written them. */
const leavesText = (aValue: unknown, aIsUnset?: RegExp) =>
    JSON.stringify([...leavesOf(aValue)].filter(([aPath]) => !aIsUnset?.test(aPath)).sort(([a], [b]) => (a < b ? -1 : 1)));
const changedPaths = (aWas: unknown, aNow: unknown) => {
    const sWas = leavesOf(aWas);
    const sNow = leavesOf(aNow);
    return [...new Set([...sWas.keys(), ...sNow.keys()])].filter((aPath) => sWas.get(aPath) !== sNow.get(aPath));
};

// ---------- how a value is read out ----------

const plain: Show = (aValue) => (aValue === null || aValue === undefined ? '' : typeof aValue === 'object' ? JSON.stringify(aValue) : String(aValue));
const onOff: Show = (aValue, t) => t(aValue ? 'workspace.library.setting.on.label' : 'workspace.library.setting.off.label');
const offOn: Show = (aValue, t, aOwner) => onOff(!aValue, t, aOwner);
// told from the plain ones by itself: a color is drawn beside its value
const color: Show = (aValue, t, aOwner) => plain(aValue, t, aOwner);
/** One of a list the screen has words for; a value that is not in it is shown as it is saved. */
const choice =
    (aPrefix: string): Show =>
    (aValue, t) =>
        aValue ? t(`${aPrefix}.${aValue}.label`, { defaultValue: String(aValue) }) : '';
const unit: Show = (aValue, t) =>
    aValue?.id ? t(`chart-unit-items.${aValue.id}.label`, { defaultValue: aValue.label ?? aValue.id }) : plain(aValue?.suffix ?? aValue, t, undefined);
const pairs: Show = (aValue) =>
    Array.isArray(aValue) ? aValue.map((aPair) => (Array.isArray(aPair) ? aPair.join(' ') : plain(aPair, undefined as never, undefined))).join(', ') : '';
const thresholds: Show = (aValue) => (Array.isArray(aValue) ? aValue.map(({ value, color: aColor }) => `${value} ${aColor}`).join(', ') : '');
const parameters: Show = (aValue) =>
    Array.isArray(aValue)
        ? aValue
              .filter(({ name }) => name)
              .map(({ name, value }) => `${name}=${value}`)
              .join(', ')
        : '';
const range: Show = (aValue, t) => {
    const [from, to] = [aValue?.start, aValue?.end].map((aEnd) => (typeof aEnd === 'number' ? formatDateTime(aEnd) : (aEnd ?? '')));
    return from || to ? t('workspace.format.range.label', { from, to }) : '';
};
const distance: Show = (aValue, t) => {
    const [from, to] = [aValue?.start, aValue?.end].map((aEnd) => formatDistanceEdgeLabel(aEnd) || String(aEnd ?? ''));
    return from || to ? t('workspace.format.range.label', { from, to }) : '';
};
const seriesNames: Show = (aValue, _t, aPanel) =>
    (Array.isArray(aValue) ? aValue : [])
        .filter((aIndex) => aIndex !== undefined && aIndex !== null)
        .map(
            (aIndex) =>
                // a series that was taken out may still be named here
                (aIndex >= 100
                    ? transformName(aPanel.transformBlockList?.[aIndex - 100], aIndex - 100)
                    : aPanel.blockList?.[aIndex] && getBlockLegendName(aPanel.blockList[aIndex])) || String(aIndex),
        )
        .join(', ');

const transformName = (aBlock: any, aIndex: number) => aBlock?.alias || `TRANSFORM_VALUE(${aIndex})`;

// ---------- a dashboard's panel ----------

const o = (aName: string) => `dashboard-chart-options.${aName}.label`;
const legend = o('legend');
const padding = o('panel-padding');
const tooltip = o('tooltip');
const symbol = o('symbol');
const polar = o('polar-mode');
const anchor = o('anchor');
const value = o('display-value');

const PANEL_FIELDS: readonly Field[] = [
    ['title', 'dashboard-chart-options.header.title'],
    ['titleColor', ['dashboard-chart-options.header.title', o('color')], color],
    ['type', 'create-chart.type.label', choice('chart-type-choice')],
    ['theme', o('theme'), choice('chart-choice.theme')],
    ['childBoard', 'extension-ui.linked.label'],
    ['useCustomTime', 'range-editor.custom-time.label', onOff],
    ['timeRange', 'workspace.library.part.time-range.label', range],
    ['timeRange.refresh', 'public-time-range.refresh.label', (aValue, t) => (aValue ? refreshTimeLabel(aValue, t) : '')],
    ['useCustomDistance', 'range-editor.custom-distance.label', onOff],
    ['distanceRange', 'workspace.library.part.distance-range.label', distance],
    ['tqlInfo.path', 'panel-block.tql-path.label'],
    ['tqlInfo.params', 'panel-block.params.label', parameters],

    ['commonOptions.isLegend', o('show-legend'), onOff],
    ['commonOptions.legendTop', [legend, o('vertical')], choice('chart-choice.position')],
    ['commonOptions.legendLeft', [legend, o('horizontal')], choice('chart-choice.position')],
    ['commonOptions.legendOrient', [legend, o('alignment-type')], choice('chart-choice.orientation')],
    ['commonOptions.gridTop', [padding, o('top')]],
    ['commonOptions.gridBottom', [padding, o('bottom')]],
    ['commonOptions.gridLeft', [padding, o('left')]],
    ['commonOptions.gridRight', [padding, o('right')]],
    ['commonOptions.isTooltip', 'dashboard-chart-options.show-tooltip.tooltip', onOff],
    ['commonOptions.tooltipTrigger', [tooltip, o('type')], choice('chart-choice.trigger')],
    ['commonOptions.tooltipUnit', [tooltip, o('unit')], unit],
    ['commonOptions.tooltipDecimals', [tooltip, o('decimals')]],

    ['axisInterval.IntervalType', o('interval-type'), choice('chart-choice.interval')],
    ['axisInterval.IntervalValue', o('interval-value')],

    ['chartOptions.areaStyle', o('fill-area'), onOff],
    ['chartOptions.fillOpacity', o('opacity-0-1')],
    ['chartOptions.smooth', o('smooth-line'), onOff],
    ['chartOptions.isStep', o('step-line'), onOff],
    ['chartOptions.isStack', o('stack-mode'), onOff],
    ['chartOptions.isSampling', o('large-data-mode'), onOff],
    ['chartOptions.isLarge', o('large-data-mode'), onOff],
    ['chartOptions.isSymbol', symbol, onOff],
    ['chartOptions.symbol', [symbol, o('type')], choice('chart-choice.symbol')],
    ['chartOptions.symbolSize', [symbol, o('size')]],
    ['chartOptions.isPolar', polar, onOff],
    ['chartOptions.maxValue', [polar, o('max')]],
    ['chartOptions.startAngle', o('start-angle')],
    ['chartOptions.polarRadius', o('radius')],
    ['chartOptions.polarSize', o('polar-size')],
    ['chartOptions.polarAxis', o('polar-axis'), choice('chart-choice.axis-type')],
    ['chartOptions.unit', o('unit'), unit],
    ['chartOptions.digit', o('decimals')],
    ['chartOptions.min', o('min')],
    ['chartOptions.max', o('max')],
    ['chartOptions.minData', o('min')],
    ['chartOptions.maxData', o('max')],
    ['chartOptions.axisLabelDistance', o('label-distance')],
    ['chartOptions.isAxisTick', o('show-axis-tick'), onOff],
    ['chartOptions.isAxisLineStyleColor', o('setting-line-colors-0-1'), onOff],
    ['chartOptions.axisLineStyleColor', [o('axis'), o('color')], pairs],
    ['chartOptions.isAnchor', o('show-anchor'), onOff],
    ['chartOptions.anchorSize', [anchor, o('size')]],
    ['chartOptions.valueFontSize', [value, o('font-size')]],
    ['chartOptions.alignCenter', [value, o('offset-form-center')]],
    ['chartOptions.valueAnimation', o('active-animation'), onOff],
    ['chartOptions.shape', o('shape'), choice('chart-choice.symbol')],
    ['chartOptions.fontSize', o('font-size')],
    ['chartOptions.amplitude', o('wave-amplitude')],
    ['chartOptions.backgroundColor', o('background-color'), color],
    ['chartOptions.waveAnimation', o('wave-animation'), onOff],
    ['chartOptions.isOutline', o('outline'), onOff],
    ['chartOptions.doughnutRatio', o('doughnut-ratio')],
    ['chartOptions.roseType', o('nightingale-mode'), onOff],
    ['chartOptions.color', [o('text-option'), o('color')], pairs],
    ['chartOptions.textSeries', [o('text-option'), o('series')], seriesNames],
    ['chartOptions.chartType', [o('chart-option'), o('type')], choice('dashboard-chart-options')],
    ['chartOptions.chartColor', [o('chart-option'), o('color')], color],
    ['chartOptions.chartSeries', [o('chart-option'), o('series')], seriesNames],
    ['chartOptions.tooltipTime', [tooltip, o('time')], onOff],
    ['chartOptions.tooltipCoor', [tooltip, o('latitude-longitude')], onOff],
    ['chartOptions.intervalType', o('interval-type'), choice('chart-choice.interval')],
    ['chartOptions.intervalValue', o('interval-value')],
    ['chartOptions.useZoomControl', o('use-zoom-control'), onOff],
    ['chartOptions.source.camera', 'video-options.camera.label'],
    ['chartOptions.source.liveModeOnStart', 'video-options.live.label', onOff],
    ['chartOptions.source.enableSync', 'video-options.sync.label', onOff],
    ['chartOptions.dependent.color', 'video-options.color.label', color],
    ['chartOptions.childBoard', 'video-options.child.label'],
];

const axisFields = (aPath: string): readonly Field[] => [
    [`${aPath}.label.title`, o('name')],
    [`${aPath}.position`, o('position'), choice('chart-choice.position')],
    [`${aPath}.offset`, o('offset')],
    [`${aPath}.unit`, o('unit'), unit],
    [`${aPath}.label.decimals`, o('decimals')],
    [`${aPath}.min`, o('min')],
    [`${aPath}.max`, o('max')],
    [`${aPath}.scale`, o('start-at-zero'), offOn],
    [`${aPath}.thresholds`, o('thresholds'), thresholds],
    [`${aPath}.useBlockList`, o('series'), seriesNames],
];

/** Kept with a panel, and nothing a person sets: another copy of what is set, or what the editor fills in by itself. */
const UNSET =
    /^(version|x|y|w|h|chartInfo|plg|isAxisInterval|commonOptions\.(title|isInsideTitle))(\.|$)|(^|\.)(id|tableInfo|isValidMath|dirty|useMinMax|timeType|timeBaseTime|valid)(\.|$)/;

// The package owns every key and JSON type under settings. Compare it as one
// value so the editor's input normalization and UNSET never reach inside it.
const comparablePanel = (aPanel: any) => {
    const panel = upgradeDashboardPanel(aPanel);
    if (panel.type !== 'Extension' || panel.extension?.settings === undefined) return panel;
    const settings = JSON.stringify(panel.extension.settings, (_, value: unknown) =>
        isPlainObject(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value,
    );
    return { ...panel, extension: { ...panel.extension, settings } };
};

/** All that is set in a panel, wherever it stands. One of an earlier release is read as the editor writes it when it is next saved. */
export const panelText = (aPanel: any) => leavesText(comparablePanel(aPanel), UNSET);

/** What a panel draws; empty when nothing was picked yet. */
export const seriesText = ({ blockList, tqlInfo }: any) =>
    tqlInfo?.path || (Array.isArray(blockList) && blockList.some((aBlock) => aBlock?.table)) ? leavesText([blockList, tqlInfo?.path], UNSET) : '';

type SeriesText = Record<string, string>;
interface SeriesKind {
    idOf: (aSeries: any) => unknown;
    nameOf: (aSeries: any, aIndex: number, t: TFunction) => string;
    /** Its settings by the key of their name, read out. `aOwner` is what it is a series of. */
    textsOf: (aSeries: any, t: TFunction, aOwner: any) => SeriesText;
    colorKey: string;
}

const conditions = (aBlock: any): string[] =>
    aBlock.useCustom
        ? (aBlock.filter ?? [])
              .filter((aFilter: any) => aFilter?.useFilter)
              .map((aFilter: any) => (aFilter.useTyping ? aFilter.typingValue : `${aFilter.column} ${aFilter.operator} ${aFilter.value}`))
        : aBlock.tag
          ? [`${aBlock.name || 'NAME'} = ${aBlock.tag}`]
          : [];

const BLOCKS: SeriesKind = {
    idOf: (aBlock) => aBlock.id,
    nameOf: (aBlock, _aIndex, t) => (aBlock.customFullTyping?.use ? t('panel-block.custom.label') : getBlockLegendName(aBlock)),
    colorKey: 'panel-block.color.label',
    textsOf: (aBlock, t) => {
        const sShown = { 'panel-block.color.label': aBlock.color ?? '', 'panel-block.visible.label': onOff(aBlock.isVisible !== false, t, aBlock) };
        if (aBlock.customFullTyping?.use) return { 'panel-block.typing.label': aBlock.customFullTyping.text ?? '', ...sShown };
        const sTexts: SeriesText = { 'panel-block.table.label': aBlock.table ?? '', 'panel-editor-ui.filter.label': conditions(aBlock).join(', ') };
        const sValues: any[] = aBlock.useCustom && Array.isArray(aBlock.values) ? aBlock.values : [aBlock];
        for (const [aName, aKey] of [
            ['value', 'panel-block.value.label'],
            ['jsonKey', 'panel-block.json-key.label'],
            ['aggregator', 'panel-block.aggregator.label'],
            ['diff', 'panel-block.diff.label'],
            ['alias', 'panel-block.alias.label'],
        ])
            sTexts[aKey] = sValues.map((aValue) => (aName === 'diff' && aValue?.diff === 'none' ? '' : (aValue?.[aName] ?? ''))).join(', ');
        return {
            ...sTexts,
            'panel-block.time.label': aBlock.time ?? '',
            'panel-help.formula.label': aBlock.math ?? '',
            'panel-block.duration-from.label': aBlock.duration?.from ?? '',
            'panel-block.duration-to.label': aBlock.duration?.to ?? '',
            ...sShown,
        };
    },
};

const TRANSFORMS: SeriesKind = {
    idOf: (aBlock) => aBlock.id,
    nameOf: transformName,
    colorKey: 'panel-block.color.label',
    textsOf: (aBlock, t, aPanel) => ({
        'panel-help.series.label': seriesNames(
            [...(aBlock.selectedBlockIdxList ?? [])].sort((a, b) => a - b),
            t,
            aPanel,
        ),
        'panel-help.formula.label': aBlock.value ?? '',
        'panel-block.alias.label': aBlock.alias ?? '',
        'panel-block.color.label': aBlock.color ?? '',
        'panel-block.visible.label': onOff(aBlock.isVisible !== false, t, aBlock),
    }),
};

const TAGS: SeriesKind = {
    idOf: (aSeries: PanelSeriesDefinition) => aSeries.key,
    nameOf: getPanelSeriesDisplayName,
    colorKey: 'panel-data-editor.color.label',
    textsOf: ({ table, sourceTagName, alias, calculationMode, color: aColor, useSecondaryAxis, sourceColumns }: PanelSeriesDefinition, t) => ({
        'series-editor.table.label': table,
        'series-editor.tag.label': sourceTagName,
        'series-editor.time.label': sourceColumns.time,
        'series-editor.value.label': sourceColumns.arrayIndex === undefined ? sourceColumns.value : `${sourceColumns.value}[${sourceColumns.arrayIndex}]`,
        'series-editor.json-key.label': sourceColumns.jsonKey ?? '',
        'panel-data-editor.calculation.label': calculationMode,
        'panel-data-editor.alias.label': alias,
        'panel-data-editor.color.label': aColor ?? '',
        'tag-editor.right-y.label': onOff(useSecondaryAxis, t, undefined),
    }),
};

const named = (aKeys: string | readonly string[], t: TFunction) =>
    (typeof aKeys === 'string' ? [aKeys] : aKeys).map((aKey) => t(aKey as 'text-editor.edit.label')).join(' · ');
const partSaid = (aHow: 'added' | 'removed', aName: string, t: TFunction) => t(`workspace.library.part.${aHow}.label`, { name: aName });
const unnamed = (t: TFunction): SettingChange => ({ name: t('workspace.library.setting.other.label') });

/** The lines of a panel: which came, which went, and what is set differently in the ones that stayed. */
const seriesChanges = (aWas: any, aNow: any, aList: string, { idOf, nameOf, textsOf, colorKey }: SeriesKind, t: TFunction): SettingChange[] => {
    const [sWas, sNow] = [aWas, aNow].map((aOwner): any[] => (Array.isArray(aOwner[aList]) ? aOwner[aList] : []));
    const nameIn = (aAll: any[], aSeries: any) => nameOf(aSeries, aAll.indexOf(aSeries), t);
    const sPairs = pairUp(
        sWas,
        sNow,
        (a, b) => idOf(a) === idOf(b),
        // one saved without an id is given a new one each time it is read
        (a, b) => nameIn(sWas, a) === nameIn(sNow, b),
    );
    const sKept = new Set(sPairs.values());
    const name = t('panel-editor-ui.series.label');
    return [
        ...sNow.filter((aSeries) => !sPairs.has(aSeries)).map((aSeries) => ({ name, to: partSaid('added', nameIn(sNow, aSeries), t) })),
        ...sWas.filter((aSeries) => !sKept.has(aSeries)).map((aSeries) => ({ name, to: partSaid('removed', nameIn(sWas, aSeries), t) })),
        ...[...sPairs].flatMap(([aLater, aSeries]) => {
            const sFrom = textsOf(aSeries, t, aWas);
            const sTo = textsOf(aLater, t, aNow);
            return [...new Set([...Object.keys(sFrom), ...Object.keys(sTo)])]
                .filter((aKey) => (sFrom[aKey] ?? '') !== (sTo[aKey] ?? ''))
                .map((aKey) => ({
                    name: [sWas.length > 1 || sNow.length > 1 ? nameIn(sWas, aSeries) : '', named(aKey, t)].filter(Boolean).join(' · '),
                    from: sFrom[aKey] ?? '',
                    to: sTo[aKey] ?? '',
                    ...(aKey === colorKey ? { isColor: true } : {}),
                }));
        }),
    ];
};

/** The listed settings two versions of it differ in, and the paths no field speaks for. */
const fieldChanges = (aWas: any, aNow: any, aFields: readonly Field[], aPaths: readonly string[], t: TFunction, aGroup = '') => {
    const sRest = new Set(aPaths);
    const sRows: SettingChange[] = [];
    for (const [path, name, show = plain] of aFields) {
        const sOf = aPaths.filter((aPath) => aPath === path || aPath.startsWith(`${path}.`));
        if (!sOf.length) continue;
        const from = show(at(aWas, path), t, aWas);
        const to = show(at(aNow, path), t, aNow);
        if (from === to) {
            // the same series, after one before them was taken out
            if (show === seriesNames) sOf.forEach((aPath) => sRest.delete(aPath));
            // else a field of this field may be told by its own name
            continue;
        }
        sOf.forEach((aPath) => sRest.delete(aPath));
        sRows.push({ name: [aGroup, named(name, t)].filter(Boolean).join(' · '), from, to, ...(show === color ? { isColor: true } : {}) });
    }
    return { rows: sRows, rest: [...sRest] };
};

const axisChanges = (aWas: any, aNow: any, aKey: 'xAxisOptions' | 'yAxisOptions', aPaths: readonly string[], t: TFunction) => {
    const sWas: any[] = aWas[aKey] ?? [];
    const sNow: any[] = aNow[aKey] ?? [];
    const sLabel = t(aKey === 'xAxisOptions' ? o('x-axis') : o('y-axis'));
    const sMany = Math.max(sWas.length, sNow.length) > 1;
    const sRows: SettingChange[] = [];
    let sRest = aPaths.filter((aPath) => aPath.startsWith(`${aKey}.`));
    for (let i = 0; i < Math.max(sWas.length, sNow.length); i++) {
        const sName = sMany ? `${sLabel} ${i + 1}` : sLabel;
        if (!sWas[i] || !sNow[i]) {
            sRows.push({ name: sLabel, to: partSaid(sWas[i] ? 'removed' : 'added', sName, t) });
            sRest = sRest.filter((aPath) => !aPath.startsWith(`${aKey}.${i}.`));
            continue;
        }
        const { rows, rest } = fieldChanges(aWas, aNow, axisFields(`${aKey}.${i}`), sRest, t, sName);
        sRows.push(...rows);
        sRest = rest;
    }
    return { rows: sRows, rest: sRest };
};

const builtInBaseline = (aWas: any, aType: string) => {
    if (aWas.type !== 'Extension') return buildPanelOptionForType(structuredClone(aWas), aType, 'edit');
    // Reopening an extension leaves no built-in draft. Start with the editor's defaults, including both axes for TQL.
    const sDraft = buildPanelOptionForType({ ...structuredClone(DefaultChartOption), id: aWas.id }, aType, 'edit');
    // Only title and theme would be overwritten by defaults. The merge already retains the board link and layout.
    for (const key of ['title', 'theme']) if (Object.prototype.hasOwnProperty.call(aWas, key)) sDraft[key] = aWas[key];
    return mergeEditedPanel(aWas, sDraft);
};

/** The panel as the editor makes it of its new type, still under the old one's name: only what was set besides is told. */
const panelBaseline = (aWas: any, { type, theme, chartOptions: aSet }: any) => {
    if (aWas.type === type) return aWas;
    // Saving the extension draft keeps fields such as the distance range from the existing panel.
    if (type === 'Extension') return { ...mergeEditedPanel(aWas, { type }), type: aWas.type };
    const sPanel = builtInBaseline(aWas, type);
    const sBegan = { ...sPanel.chartOptions };
    // a text is given the ink of its theme
    const sInk = type === 'Text' && ChartThemeTextColor[theme as keyof typeof ChartThemeTextColor];
    if (sInk) Object.assign(sBegan, { color: [[sBegan.color?.[0]?.[0] ?? 0, sInk]], chartColor: sInk });
    // the unit it begins with is a text, and is saved as one of the list
    if (sBegan.unit && sBegan.unit === aSet?.unit?.suffix) sBegan.unit = aSet.unit;
    return { ...sPanel, type: aWas.type, chartOptions: sBegan };
};

const panelChanges = (aOld: any, aNew: any, t: TFunction): SettingChange[] => {
    const aNow = comparablePanel(aNew);
    const aWas = panelBaseline(comparablePanel(aOld), aNow);
    const sPaths = changedPaths(aWas, aNow).filter((aPath) => !UNSET.test(aPath) && !/^(blockList|transformBlockList)\./.test(aPath));
    const { rows, rest } = fieldChanges(aWas, aNow, PANEL_FIELDS, sPaths, t);
    const sX = axisChanges(aWas, aNow, 'xAxisOptions', rest, t);
    const sY = axisChanges(aWas, aNow, 'yAxisOptions', rest, t);
    const sRest = rest.filter((aPath) => !/^[xy]AxisOptions\./.test(aPath));
    return [
        ...rows,
        ...seriesChanges(aWas, aNow, 'blockList', BLOCKS, t),
        ...seriesChanges(aWas, aNow, 'transformBlockList', TRANSFORMS, t),
        ...sX.rows,
        ...sY.rows,
        ...(sRest.length + sX.rest.length + sY.rest.length ? [unnamed(t)] : []),
    ];
};

// ---------- a tag analyzer's chart ----------

const e = (aName: string) => `tag-editor.${aName}.label`;
const limits: Show = (aValue, t) =>
    aValue?.min === undefined && aValue?.max === undefined ? '' : t('workspace.format.range.label', { from: aValue.min ?? '', to: aValue.max ?? '' });
const sampled: Show = (aValue, t) => (aValue?.enabled ? plain(aValue.sampleCount, t, undefined) : onOff(false, t, undefined));
const controlled: Show = (aValue, t) => (aValue?.enabled ? plain(aValue.value, t, undefined) : onOff(false, t, undefined));
/** Kept as pixels per point, and set as points per pixel. */
const density: Show = (aValue, t) =>
    aValue === undefined || aValue === null
        ? t('tag-editor.automatic-density.label')
        : aValue > 0
          ? t('tag-editor.ratio.label', { value: Number((1 / aValue).toPrecision(6)) })
          : t('tag-editor.invalid-density.label');
const count: Show = (aValue) => String(Array.isArray(aValue) ? aValue.length : 0);
const verticalFields = (aSide: 'leftY' | 'rightY'): readonly Field[] => {
    const sSide = e(aSide === 'leftY' ? 'left-y' : 'right-y');
    return [
        [`axes.${aSide}.zeroBase`, [sSide, e('zeroBase')], onOff],
        [`axes.${aSide}.showTickline`, [sSide, e('y-tick')], onOff],
        [`axes.${aSide}.valueRange`, [sSide, e('valueRange')], limits],
        [`axes.${aSide}.rawValueRange`, [sSide, e('rawValueRange')], limits],
        [`axes.${aSide}.upperControlLimit`, [sSide, e('upperControlLimit')], controlled],
        [`axes.${aSide}.lowerControlLimit`, [sSide, e('lowerControlLimit')], controlled],
    ];
};
const CHART_FIELDS: readonly Field[] = [
    ['title', e('chart-title')],
    ['time.rangeInput', 'tag-range.main.label', range],
    ['time.navigatorRangeInput', 'tag-range.nav.label', range],
    ['time.useLastViewedRange', e('save-range'), onOff],
    ['query.intervalType', 'workspace.library.part.interval.label'],
    ['mode.isRaw', e('raw-mode'), onOff],
    ['mode.isOrderBy', e('order-raw'), onOff],
    ['mode.useNormalize', e('normalize'), onOff],
    [
        'display.chartType',
        e('preset'),
        (aValue, t) => t(e(aValue === 'Custom' ? 'custom' : aValue) as 'tag-editor.custom.label', { defaultValue: String(aValue ?? '') }),
    ],
    ['display.showLegend', e('showLegend'), onOff],
    ['display.showPoint', e('showPoint'), onOff],
    ['display.pointRadius', e('pointRadius')],
    ['display.fill', e('fill')],
    ['display.stroke', e('stroke')],
    ['display.connectNulls', e('connectNulls'), onOff],
    ['display.useZoom', e('zoom'), onOff],
    ['display.pixelsPerTick.calculated', e('main-density'), density],
    ['display.pixelsPerTick.calculatedNavigator', e('nav-density'), density],
    ['display.mainChartSampling', e('main-sampling'), sampled],
    ['display.rawNavigatorSampling', e('nav-sampling'), sampled],
    ['axes.x.showTickline', e('x-tick'), onOff],
    ...verticalFields('leftY'),
    ['axes.rightY.enabled', e('enable-right'), onOff],
    ...verticalFields('rightY'),
    ['highlights', 'panel-actions.highlight.label', count],
    ['annotations', 'panel-actions.annotation.label', count],
];
/** All that is set in a chart: which are picked for the overlap chart is not. */
export const chartText = (aChart: PanelInfo) => leavesText(aChart, /^isOverlapSelected$/);

const chartChanges = (aWas: PanelInfo, aNow: PanelInfo, t: TFunction): SettingChange[] => {
    // a preset brings its own points, fill and line
    const sIsPreset = aWas.display.chartType !== aNow.display.chartType && aNow.display.chartType !== 'Custom';
    const sPaths = changedPaths(aWas, aNow).filter(
        (aPath) => !/^(key|isOverlapSelected|query\.tagSet)(\.|$)/.test(aPath) && !(sIsPreset && /^display\.(showPoint|pointRadius|fill|stroke)$/.test(aPath)),
    );
    const { rows, rest } = fieldChanges(aWas, aNow, CHART_FIELDS, sPaths, t);
    return [...rows, ...seriesChanges(aWas.query, aNow.query, 'tagSet', TAGS, t), ...(rest.length ? [unnamed(t)] : [])];
};

// ---------- the document's own settings ----------

/** What the document sets, without the ids: the variables of a file that is read in again are given new ones. */
export const settingText = (aValue: unknown) => JSON.stringify(aValue, (aKey, aChild) => (aKey === 'id' ? undefined : aChild));

/** Which of its variables came, went and are another. */
const variableChanges = (aWas: any, aNow: any, t: TFunction): SettingChange[] => {
    const [sWas, sNow] = [aWas, aNow].map((aList): any[] => (Array.isArray(aList) ? aList.filter(Boolean) : []));
    const sPairs = pairUp(
        sWas,
        sNow,
        (a, b) => a.key === b.key,
        // one that was given another name
        (a, b) => a.id === b.id,
    );
    const sKept = new Set(sPairs.values());
    const nameOf = (aVariable: any) => aVariable.label || aVariable.key || '';
    return [
        ...sNow.filter((aVariable) => !sPairs.has(aVariable)).map((aVariable) => partSaid('added', nameOf(aVariable), t)),
        ...[...sPairs]
            .filter(([aLater, aVariable]) => settingText(aLater) !== settingText(aVariable))
            .map(([aLater]) => t('workspace.library.part.changed.label', { name: nameOf(aLater) })),
        ...sWas.filter((aVariable) => !sKept.has(aVariable)).map((aVariable) => partSaid('removed', nameOf(aVariable), t)),
    ].map((to) => ({ name: '', to }));
};

const documentChanges = (aName: string, aWas: any, aNow: any, t: TFunction): SettingChange[] => {
    if (aName === 'variables') return variableChanges(aWas, aNow, t);
    const told = (aShow: Show): SettingChange[] => [{ name: '', from: aShow(aWas, t, undefined), to: aShow(aNow, t, undefined) }];
    if (aName === 'timeRange' || aName === 'distanceRange') {
        const sRefresh = [aWas, aNow].map((aRange) => (aRange?.refresh ? refreshTimeLabel(aRange.refresh, t) : ''));
        return [
            ...told(aName === 'distanceRange' ? distance : range).filter(({ from, to }) => from !== to),
            ...(sRefresh[0] === sRefresh[1] ? [] : [{ name: t('public-time-range.refresh.label'), from: sRefresh[0], to: sRefresh[1] }]),
        ];
    }
    if (aName === 'title' || aName === 'sources') return told(plain);
    if (aName === 'period') return told((aValue) => (Array.isArray(aValue) ? spokenRange('time', aValue as [number, number]) : presetLabel(aValue as Preset)));
    if (aName === 'interval') return told((aValue) => (aValue ? formatStep('time', aValue) : t('tag-editor.auto.label')));
    if (aName === 'missing') return told((aValue) => t(`workspace.studio.missing-${aValue}.label`));
    if (aName === 'layout') return told((aValue) => t(aValue ? `workspace.studio.layout-${aValue}.label` : 'workspace.catalog.auto.label'));
    if (aName === 'difference')
        return told((aValue) =>
            aValue
                ? t('workspace.studio.diff-baseline-preview.label', {
                      name: aValue.base,
                      metric: t(aValue.metric === 'max' ? 'workspace.catalog.maximum.label' : 'workspace.catalog.average.label'),
                  })
                : '',
        );
    return [];
};

export interface Setting {
    name: string;
    value: unknown;
}

interface SetPart {
    panel?: any;
    chart?: PanelInfo;
    source?: object;
    cell?: { type: string; text: string };
    setting?: Setting;
}

const SOURCE_FIELDS: readonly Field[] = [
    ['value', 'series-editor.value.label'],
    ['time', 'series-editor.time.label'],
];

const changesOf = (aWas: SetPart, aNow: SetPart, t: TFunction): SettingChange[] => {
    if (aWas.setting && aNow.setting) return documentChanges(aNow.setting.name, aWas.setting.value, aNow.setting.value, t);
    let sRows: SettingChange[] = [];
    if (aWas.panel && aNow.panel) sRows = panelChanges(aWas.panel, aNow.panel, t);
    else if (aWas.chart && aNow.chart) sRows = chartChanges(aWas.chart, aNow.chart, t);
    else if (aWas.source && aNow.source) sRows = fieldChanges(aWas.source, aNow.source, SOURCE_FIELDS, changedPaths(aWas.source, aNow.source), t).rows;
    // what a cell says is told by its lines
    else if (!aWas.cell || !aNow.cell || aWas.cell.type !== aNow.cell.type || aWas.cell.text !== aNow.cell.text) return [];
    return sRows.length ? sRows : [unnamed(t)];
};

/** What of a part is set differently, as `aWas` had it and as `aNow` has it. */
export const settingChanges = (aWas: SetPart, aNow: SetPart, t: TFunction): SettingChange[] => {
    try {
        return changesOf(aWas, aNow, t);
    } catch {
        // a panel damaged in the file: that it is another is all there is to say
        return [unnamed(t)];
    }
};
