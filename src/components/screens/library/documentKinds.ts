import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import type { GBoardListType } from '@/features/tabs/runtime';
import { getBoardSaveData } from '@/utils/boardSaveResult';

/** The kinds shown as text, and Monaco's language for each. */
const TEXT_LANGUAGES: Readonly<Record<string, string>> = { sql: 'sql', tql: 'tql', md: 'markdown', json: 'json', txt: 'plaintext', csv: 'plaintext' };

/** The kinds an open tab can be saved as. */
const TAB_KINDS = new Set([...Object.keys(TEXT_LANGUAGES), 'wrk', 'dsh', 'taz']);

export const languageOf = (aKind: string): string | undefined => TEXT_LANGUAGES[aKind];

/** Whether the tab holds a document My workspace can keep. */
export const canSaveTab = (aBoard: Pick<GBoardListType, 'type'>) => TAB_KINDS.has(aBoard.type);

/** The tab's content, as its file would hold it. */
export const tabContent = (aBoard: GBoardListType): string => {
    if (aBoard.type === 'taz') return createTazBoardSnapshot(aBoard as unknown as Parameters<typeof createTazBoardSnapshot>[0]).savedCode;
    const sData = getBoardSaveData(aBoard);
    return typeof sData === 'string' ? sData : JSON.stringify(sData ?? '', null, aBoard.type === 'json' ? 4 : undefined);
};

/** `daily` as `daily.sql`; a name that has the ending already stays. */
export const withKind = (aName: string, aKind: string) => (aName.toLowerCase().endsWith(`.${aKind}`) ? aName : `${aName}.${aKind}`);
