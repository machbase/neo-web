import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import type { ListFilter } from '@/recoil/library';
import { lastDays } from '../history/historyModel';

/** How the side panel lists My workspace (#1610): as a tree, by day, by kind, a workspace at a time, or as icons. */
export const LIST_VIEWS = ['tree', 'recent', 'kind', 'one', 'icon'] as const;
export type ListView = (typeof LIST_VIEWS)[number];

/** Kept in this browser. One that is not known, or none, is the tree. */
export const VIEW_KEY = 'neo.library.view';
export const keptView = (aKept: unknown): ListView => LIST_VIEWS.find((aView) => aView === aKept) ?? 'tree';

export const isNarrowed = ({ text, kinds }: ListFilter) => !!text.trim() || kinds.length > 0;
export const isListed = ({ name, kind }: Pick<WorkspaceDoc, 'name' | 'kind'>, { text, kinds }: ListFilter) =>
    name.toLowerCase().includes(text.trim().toLowerCase()) && (!kinds.length || kinds.includes(kind));

export type Age = 'today' | 'yesterday' | 'week' | 'earlier';
/** By this browser's days. A server clock a little ahead makes a document today's. */
export const ageOf = (aAt: number, aNow = Date.now()): Age => {
    const [sWeek, , , , , , sYesterday, sToday] = lastDays(aNow, 8);
    return aAt >= sToday ? 'today' : aAt >= sYesterday ? 'yesterday' : aAt >= sWeek ? 'week' : 'earlier';
};
/** The documents, which come newest first, under how long ago they were saved. */
export const byAge = (aDocs: readonly WorkspaceDoc[], aNow = Date.now()): { age: Age; docs: WorkspaceDoc[] }[] =>
    (['today', 'yesterday', 'week', 'earlier'] as const).map((age) => ({ age, docs: aDocs.filter(({ updated }) => ageOf(updated, aNow) === age) })).filter(({ docs }) => docs.length);
