import { atom } from 'recoil';

/** A file of a stage, as far as is needed to find it: `stage` is OWNER.NAME, `path` starts from the stage's folder. */
export interface StageFileRef {
    stage: string;
    path: string;
}

/** A folder of a stage has a slash at the end of its path; the stage's own has none at all. */
export const isStageFolder = ({ path }: Pick<StageFileRef, 'path'>) => !path || path.endsWith('/');

/** What Stages (#1610) shows, a file or a folder: picked in its side panel, or asked for by another screen before it opens the tab. */
export const gStageTarget = atom<StageFileRef | null>({ key: 'gStageTarget', default: null });
/** Files of one stage another screen hands to Import data before it opens the tab. Import data takes them and empties the list. */
export const gImportStageFiles = atom<readonly StageFileRef[]>({ key: 'gImportStageFiles', default: [] });
/** A source handed to Analysis studio (#1610): a stage file, a tag of a TAG table, or a time-ordered table. */
export type StudioSourceRef = (
    | StageFileRef
    | { database: string; user: string; table: string; tag: string }
    | { database: string; user: string; table: string }
) & { value?: string; time?: string };

/** What another screen hands to Analysis studio before it opens the tab. The studio takes them and empties the list. */
export const gStudioSources = atom<readonly StudioSourceRef[]>({
    key: 'gStudioSources',
    default: [],
});
/** What Load history is asked to show before its tab is opened: one job open, or the jobs of a table. */
export const gLoadsTarget = atom<{ job: string } | { database: string; user: string; table: string } | null>({ key: 'gLoadsTarget', default: null });
