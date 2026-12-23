import type { TFunction } from 'i18next';
import { decodeTaz } from '@/features/tabs/codecs/tazCodec';
import { decodeWrk } from '@/features/tabs/codecs/wrkCodec';
import { boardContentError, localizeOpenFileError, readDshContent } from '@/components/newBoard/openFileContent';
import { classifyTazDocumentError, localizeTazDocumentError } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import type { PanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { pickBlockNameFilterValue } from '@/utils/dashboardTimeMinMax';
import { getGridPanels, toGridPosition } from '@/utils/dashboardGridPosition';
import { sourceKey, type StudioSource } from '@/api/repository/studio';
import { decodeStudio, sourceLabel, studioErrorText, type StudioSetup } from '../studio/studioModel';

// What a dashboard, a board of charts and a worksheet are made of (#1610): what their preview draws and
// what two versions of one are compared by.

export type PartedKind = 'dsh' | 'taz' | 'wrk' | 'analysis';
export const isParted = (aKind: string): aKind is PartedKind => aKind === 'dsh' || aKind === 'taz' || aKind === 'wrk' || aKind === 'analysis';

/** One of them, as the keys of the counts name it. */
export const PART_WORDS: Readonly<Record<PartedKind, 'panel' | 'chart' | 'cell' | 'source'>> = { dsh: 'panel', taz: 'chart', wrk: 'cell', analysis: 'source' };

export interface DocumentPart {
    /** The same panel or chart in another version; a cell has none, and is found by what it holds. */
    id: string;
    name: string;
    /** The key of its name, when the document gives it none. */
    nameKey?: string;
    /** What it is, without where it stands: another text is a change. */
    key: string;
    /** Where it stands on a dashboard. */
    place: string;
    tags: string[];
    panel?: any;
    chart?: PanelInfo;
    cell?: { type: string; text: string };
    source?: StudioSource;
}

export interface DocumentParts {
    parts: DocumentPart[];
    /** What the document has besides them, by the key of its name: its time range, its variables… */
    settings: Record<string, string>;
    /** A dashboard's own part of the file, for drawing its panels. */
    dashboard?: any;
    /** An analysis, whole. */
    setup?: StudioSetup;
}

const SETTING_KEYS: Readonly<Record<string, string>> = {
    timeRange: 'workspace.library.part.time-range.label',
    distanceRange: 'workspace.library.part.distance-range.label',
    variables: 'workspace.library.part.variables.label',
    title: 'workspace.library.part.title.label',
};
const OTHER_SETTINGS = 'workspace.library.part.settings.label';

export const partName = ({ name, nameKey }: Pick<DocumentPart, 'name' | 'nameKey'>, t: TFunction) => (nameKey ? t(nameKey) : name);

/** A content that is not of its kind, for the words it is told in. */
class ShapeError extends Error {
    constructor(readonly issue: NonNullable<ReturnType<typeof boardContentError>>) {
        super(issue.error);
    }
}
const parseBoard = (aKind: PartedKind, aContent: string) => {
    const sParsed = JSON.parse(aContent);
    const sIssue = boardContentError(aKind, sParsed);
    if (sIssue) throw new ShapeError(sIssue);
    return sParsed;
};

/** Why `partsOf` could not read it. */
export const partsErrorText = (aError: unknown, t: TFunction): string => {
    if (aError instanceof ShapeError) return localizeOpenFileError(aError.issue, t);
    const sTaz = classifyTazDocumentError(aError);
    if (sTaz) return localizeTazDocumentError(sTaz, t);
    return studioErrorText(aError, t);
};

const unique = (aValues: unknown[]) => [...new Set(aValues.filter((aValue): aValue is string => typeof aValue === 'string' && aValue !== ''))];
const textOf = (aValue: unknown) => (typeof aValue === 'string' ? aValue : aValue == null ? '' : JSON.stringify(aValue, null, 4));

/** Without the ids: the reader makes new ones each time for what was saved without. */
const panelKey = (aPanel: any) => JSON.stringify({ ...aPanel, x: 0, y: 0, w: 0, h: 0 }, (aName, aValue) => (aName === 'id' ? undefined : aValue));

const dashboardParts = (aContent: string): DocumentParts => {
    const { panels, ...sRest } = readDshContent(parseBoard('dsh', aContent)).dashboard;
    const sPanels = getGridPanels(panels)
        .map((aPanel) => ({ aPanel, ...toGridPosition(aPanel) }))
        .sort((a, b) => a.y - b.y || a.x - b.x);
    return {
        parts: sPanels.map(({ aPanel, x, y, w, h }) => ({
            id: String(aPanel.id),
            name: aPanel.title || '',
            nameKey: aPanel.title ? undefined : 'workspace.library.untitled.label',
            key: panelKey(aPanel),
            place: [x, y, w, h].join(),
            tags: unique((Array.isArray(aPanel.blockList) ? aPanel.blockList : []).map((aBlock: any) => pickBlockNameFilterValue(aBlock) ?? aBlock?.tag)),
            panel: aPanel,
        })),
        settings: Object.fromEntries(Object.entries(sRest).map(([aName, aValue]) => [SETTING_KEYS[aName] ?? OTHER_SETTINGS, JSON.stringify(aValue)])),
        dashboard: { ...sRest, panels: sPanels.map(({ aPanel }) => aPanel) },
    };
};

const boardParts = (aContent: string): DocumentParts => {
    const { panels, boardTimeRange, boardNumericRange, unreadablePanels } = decodeTaz(aContent);
    return {
        parts: panels.map((aPanel) => ({
            id: aPanel.key,
            name: aPanel.title,
            key: JSON.stringify(aPanel),
            place: '',
            tags: unique(aPanel.query.tagSet.map((aSeries) => aSeries.sourceTagName)),
            chart: aPanel as PanelInfo,
        })),
        settings: {
            [SETTING_KEYS.timeRange]: JSON.stringify(boardTimeRange),
            [SETTING_KEYS.distanceRange]: JSON.stringify(boardNumericRange),
            [OTHER_SETTINGS]: JSON.stringify(unreadablePanels),
        },
        dashboard: { boardTimeRange, boardNumericRange },
    };
};

/** A cell goes by its first line: a heading or a sentence of a text, the language of a query. */
const cellName = (aType: string, aText: string): Pick<DocumentPart, 'name' | 'nameKey'> => {
    if (aType !== 'mrk') return aType === 'shell' ? { name: '', nameKey: 'workspace.library.part.shell.label' } : { name: aType.toUpperCase() };
    const sLine = aText.split(/\r\n|\r|\n/).find((aLine) => aLine.trim());
    const sName = sLine?.replace(/^\s*#+\s*/, '').trim();
    return sName ? { name: sName } : { name: '', nameKey: 'workspace.library.part.text.label' };
};

const worksheetParts = (aContent: string): DocumentParts => ({
    parts: decodeWrk(parseBoard('wrk', aContent), { experimentEnabled: true }).map(({ cell }) => {
        const { type, contents } = (cell ?? {}) as { type?: unknown; contents?: unknown };
        const sCell = { type: typeof type === 'string' ? type : 'cell', text: textOf(contents) };
        return { id: '', ...cellName(sCell.type, sCell.text), key: JSON.stringify(sCell), place: '', tags: [], cell: sCell };
    }),
    settings: {},
});

const analysisParts = (aContent: string): DocumentParts => {
    const setup = decodeStudio(aContent);
    return {
        parts: setup.sources.map((aSource, aIndex) => ({
            id: sourceKey(aSource),
            name: sourceLabel(aSource, setup.sources),
            key: JSON.stringify(aSource),
            place: String(aIndex),
            tags: [],
            source: aSource,
        })),
        settings: {
            'workspace.library.part.period.label': JSON.stringify(setup.period),
            'workspace.library.part.interval.label': String(setup.interval),
            'workspace.library.part.missing.label': setup.missing,
            ...(setup.layout ? { 'workspace.library.part.layout.label': setup.layout } : {}),
            ...(setup.diff ? { 'workspace.library.part.difference.label': JSON.stringify(setup.diff) } : {}),
        },
        setup,
    };
};

/** Throws when the content is not of its kind. */
export const partsOf = (aKind: PartedKind, aContent: string): DocumentParts => {
    if (aKind === 'dsh') return dashboardParts(aContent);
    if (aKind === 'analysis') return analysisParts(aContent);
    return aKind === 'taz' ? boardParts(aContent) : worksheetParts(aContent);
};
