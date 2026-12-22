import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import { createTemplateBaseline } from '@/features/tabs/core/unions';
import type { GBoardListType } from '@/features/tabs/runtime';
import { applyBoardSaveResult, getBoardSaveData } from '@/utils/boardSaveResult';

// A tab that holds a document of My workspace (#1610). It is on no file: its template key names the document and the
// version its content was taken from, so saving it makes the next version. A tab saved as a file loses the key.

export interface DocLink {
    id: string;
    version: number;
}

const LINK = /^workspace:(.+)@(\d+)$/;

/** The document a tab holds; undefined for any other tab. */
export const docLinkOf = (aBoard: Pick<GBoardListType, 'path' | 'templateKey'> | undefined): DocLink | undefined => {
    const [, sId, sVersion] = (!aBoard?.path && LINK.exec(aBoard?.templateKey ?? '')) || [];
    return sId ? { id: sId, version: Number(sVersion) } : undefined;
};

/** The tab as the document's at that version. What it was opened from before no longer names it. */
export const linkToDoc = (aBoard: GBoardListType, { id, name, version }: DocLink & { name: string }): GBoardListType => {
    const sBoard = { ...aBoard, name, path: '', templateKey: `workspace:${id}@${version}` };
    delete sBoard.template;
    return sBoard;
};

/** The tab with what was saved as its saved content: `aSaved` is the tab when it was sent, and may be edited since. */
export const markSaved = (aBoard: GBoardListType, aSaved: GBoardListType): GBoardListType => {
    const sSubmitted =
        aSaved.type === 'taz' ? createTazBoardSnapshot(aSaved as unknown as Parameters<typeof createTazBoardSnapshot>[0]) : getBoardSaveData(aSaved);
    const sBoard = applyBoardSaveResult(aBoard as GBoardListType & { savedCode: unknown }, aSaved.type, sSubmitted) as GBoardListType;
    return { ...sBoard, savedBaseline: createTemplateBaseline(sBoard.savedCode) };
};
