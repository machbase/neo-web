import type { TFunction } from 'i18next';
import { decodeTaz } from '@/features/tabs/codecs/tazCodec';
import { decodeWrk } from '@/features/tabs/codecs/wrkCodec';
import { boardContentError, localizeOpenFileError, readDshContent } from '@/components/newBoard/openFileContent';
import { classifyTazDocumentError, localizeTazDocumentError } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import type { PanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { getGridPanels, toGridPosition } from '@/utils/dashboardGridPosition';
import { shownPositions } from '@/utils/dashboardPanelLayout';
import { sourceKey, type StudioSource } from '@/api/repository/studio';
import { decodeStudio, sourceLabel, studioErrorText, type StudioSetup } from '../studio/studioModel';
import { chartText, panelText, seriesText, type Setting } from './settingChanges';

// What a dashboard, a board of charts and a worksheet are made of (#1610): what their preview draws and
// what two versions of one are compared by.

export type PartedKind = 'dsh' | 'taz' | 'wrk' | 'analysis';
export const isParted = (aKind: string): aKind is PartedKind => aKind === 'dsh' || aKind === 'taz' || aKind === 'wrk' || aKind === 'analysis';

/** One of them, as the keys of the counts name it. */
export const PART_WORDS: Readonly<Record<PartedKind, 'panel' | 'chart' | 'cell' | 'source'>> = { dsh: 'panel', taz: 'chart', wrk: 'cell', analysis: 'source' };

export interface DocumentPart {
    /** The same chart in another version; a cell has none, and is found by what it holds. */
    id: string;
    name: string;
    /** The key of its name, when the document gives it none. */
    nameKey?: string;
    /** What it is, without where it stands: another text is a change. */
    key: string;
    /** Where it stands on a dashboard. */
    place?: Place;
    /** What a panel is known by when its id is another: the editor gives it one each time it is changed. */
    trace?: PanelTrace;
    panel?: any;
    chart?: PanelInfo;
    /** `view` is how its result is shown, and whether it is folded. */
    cell?: { type: string; text: string; view?: string };
    source?: StudioSource;
    /** What it is of the document itself: its time range, its variables… */
    setting?: Setting;
}

export interface PanelTrace {
    /** Which of the file's panels it is: one that is changed keeps its turn, a new one is the last. */
    order: number;
    /** Where the file has it, which may not be where it is shown. */
    saved: string;
    /** The ids of its series. More than one panel may have the same: a copy, or the ones made in one sitting. */
    lines: readonly unknown[];
    series: string;
    type: string;
}

/** In the dashboard's columns and rows. */
export interface Place {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface DocumentParts {
    parts: DocumentPart[];
    /** What the document has besides them. */
    settings: Record<string, unknown>;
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
    period: 'workspace.library.part.period.label',
    interval: 'workspace.library.part.interval.label',
    missing: 'workspace.library.part.missing.label',
    layout: 'workspace.library.part.layout.label',
    difference: 'workspace.library.part.difference.label',
    sources: 'workspace.library.part.source-order.label',
};
/** The key of a setting's name; the ones without a name of their own are told as one. */
export const settingKey = (aName: string) => SETTING_KEYS[aName] ?? 'workspace.library.part.settings.label';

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

const textOf = (aValue: unknown) => (typeof aValue === 'string' ? aValue : aValue == null ? '' : JSON.stringify(aValue, null, 4));

const dashboardParts = (aContent: string): DocumentParts => {
    const { panels, ...sRest } = readDshContent(parseBoard('dsh', aContent)).dashboard;
    const sPlaces = shownPositions(panels);
    // Only the list follows grid order. The first saved time source drives the board clock.
    const sSaved = getGridPanels(panels);
    const sPanels = sSaved
        .map((aPanel, order) => ({ aPanel, order, place: sPlaces[order] }))
        .sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);
    return {
        parts: sPanels.map(({ aPanel, order, place }) => ({
            id: String(aPanel.id),
            name: aPanel.title || '',
            nameKey: aPanel.title ? undefined : 'workspace.library.untitled.label',
            key: panelText(aPanel),
            place,
            trace: {
                order,
                saved: JSON.stringify(toGridPosition(aPanel)),
                lines: (Array.isArray(aPanel.blockList) ? aPanel.blockList : []).map((aBlock: any) => aBlock?.id).filter(Boolean),
                series: seriesText(aPanel),
                type: String(aPanel.type),
            },
            panel: aPanel,
        })),
        settings: sRest,
        dashboard: { ...sRest, panels: sSaved },
    };
};

const boardParts = (aContent: string): DocumentParts => {
    const { panels, boardTimeRange, boardNumericRange, unreadablePanels } = decodeTaz(aContent);
    return {
        parts: panels.map((aPanel) => ({
            id: aPanel.key,
            name: aPanel.title,
            key: chartText(aPanel as PanelInfo),
            chart: aPanel as PanelInfo,
        })),
        settings: { timeRange: boardTimeRange, distanceRange: boardNumericRange, unreadablePanels },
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
        const { type, contents, brief, minimal } = (cell ?? {}) as { type?: unknown; contents?: unknown; brief?: unknown; minimal?: unknown };
        const sCell = { type: typeof type === 'string' ? type : 'cell', text: textOf(contents), view: `${brief !== false} ${!!minimal}` };
        return { id: '', ...cellName(sCell.type, sCell.text), key: JSON.stringify(sCell), cell: sCell };
    }),
    settings: {},
});

const analysisParts = (aContent: string): DocumentParts => {
    const setup = decodeStudio(aContent);
    return {
        parts: setup.sources.map((aSource) => ({
            id: sourceKey(aSource),
            name: sourceLabel(aSource, setup.sources),
            key: JSON.stringify(aSource),
            source: aSource,
        })),
        settings: { period: setup.period, interval: setup.interval, missing: setup.missing, layout: setup.layout },
        setup,
    };
};

/** Throws when the content is not of its kind. */
export const partsOf = (aKind: PartedKind, aContent: string): DocumentParts => {
    if (aKind === 'dsh') return dashboardParts(aContent);
    if (aKind === 'analysis') return analysisParts(aContent);
    return aKind === 'taz' ? boardParts(aContent) : worksheetParts(aContent);
};
