import type { TFunction } from 'i18next';
import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import { EDITABLE_FILE_EXTENSIONS, type EditableTextKind } from '@/features/tabs/core/fileCapabilities';
import type { GBoardListType } from '@/features/tabs/runtime';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import { formatCount } from '../history/historyModel';

/** The kinds shown as text, and Monaco's language for each. */
const TEXT_LANGUAGES: Readonly<Record<EditableTextKind, string>> = {
    sql: 'sql',
    tql: 'tql',
    json: 'json',
    csv: 'plaintext',
    md: 'markdown',
    txt: 'plaintext',
    html: 'html',
    css: 'css',
    js: 'jsh',
};

/** The kinds an open tab can be saved as: every kind an editor opens. */
const TAB_KINDS: ReadonlySet<string> = new Set(EDITABLE_FILE_EXTENSIONS);

export const languageOf = (aKind: string): string | undefined => (TEXT_LANGUAGES as Readonly<Record<string, string>>)[aKind];

/** Whether the tab holds a document My workspace can keep. */
export const canSaveTab = (aBoard: Pick<GBoardListType, 'type'>) => TAB_KINDS.has(aBoard.type);

/** The tab's content, as its file would hold it. */
export const tabContent = (aBoard: GBoardListType): string => {
    if (aBoard.type === 'taz') return createTazBoardSnapshot(aBoard as unknown as Parameters<typeof createTazBoardSnapshot>[0]).savedCode;
    const sData = getBoardSaveData(aBoard);
    return typeof sData === 'string' ? sData : JSON.stringify(sData ?? '', null, aBoard.type === 'json' ? 4 : undefined);
};

/** What the names of a kind's documents end in: an analysis is a `.studio`. */
export const endingOf = (aKind: string) => (aKind === 'analysis' ? 'studio' : aKind);
/** `daily` as `daily.sql`; a name that has the ending already stays. */
export const withKind = (aName: string, aKind: string) => (aName.toLowerCase().endsWith(`.${endingOf(aKind)}`) ? aName : `${aName}.${endingOf(aKind)}`);

/** What the tab starts with, in one line. */
export const tabSummary = (aBoard: GBoardListType, t: TFunction): string => {
    if (aBoard.type === 'dsh' || aBoard.type === 'taz') {
        const sCount = (aBoard.type === 'dsh' ? aBoard.dashboard?.panels : aBoard.panels)?.length ?? 0;
        return t(aBoard.type === 'dsh' ? 'workspace.library.tab-panels.summary' : 'workspace.library.tab-charts.summary', { count: sCount, countText: formatCount(sCount) });
    }
    const sText = aBoard.type === 'wrk' ? (aBoard.sheet ?? []).map((aCell) => aCell?.contents ?? '').join('\n') : aBoard.code;
    const sLine = typeof sText === 'string' ? sText.split('\n').map((aLine) => aLine.replace(/^\s*(--|\/\/)\s*/, '').trim()).find(Boolean) : '';
    return sLine || t('workspace.library.tab-empty.summary');
};

/** The name a tab is offered: its own, or the comment it starts with while it has none but its editor's. */
export const suggestName = (aBoard: GBoardListType): string => {
    const sIsNamed = !!aBoard.path || aBoard.name.toLowerCase().endsWith(`.${aBoard.type}`);
    const sComment = !sIsNamed && typeof aBoard.code === 'string' ? /^\s*(?:--|\/\/)\s*(\S.*)/.exec(aBoard.code)?.[1] : undefined;
    const sName = sComment?.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
    return withKind(sName || aBoard.name, aBoard.type);
};

const KIND_KEYS: Readonly<Record<string, string>> = {
    wrk: 'new-board.card.wrk.title',
    dsh: 'new-board.card.dsh.title',
    taz: 'new-board.card.taz.title',
    analysis: 'workspace.library.kind.analysis.label',
};
const FORMAT_NAMES: Readonly<Record<string, string>> = { md: 'Markdown', js: 'JavaScript' };
export const kindName = (aKind: string, t: TFunction) => (KIND_KEYS[aKind] ? t(KIND_KEYS[aKind]) : (FORMAT_NAMES[aKind] ?? aKind.toUpperCase()));
/** The icon set's name for a document's kind. */
export const kindIcon = endingOf;
