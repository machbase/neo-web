import type { TFunction } from 'i18next';
import type { WorkspaceDocChange } from '@/api/repository/workspaceDocs';
import { diffLines } from './diffLines';
import { formatCount } from '../history/historyModel';
import { isParted, partName, PART_WORDS, partsOf, type DocumentPart, type DocumentParts } from './documentParts';

// How much a version of a document changed (#1610). Only its content is kept, so two are compared when they are
// shown: a text by its lines, a dashboard by its panels, a board by its charts, a worksheet by its cells.

export type ChangeKind = 'added' | 'changed' | 'removed';

/** A panel's or chart's place, its tags, or anything else it is set to. */
export type PartNote = 'place' | 'settings' | { added: string[]; removed: string[] };

export interface PartChange {
    how: ChangeKind;
    /** As the newer version has it, or as the older one had it when it was taken out. */
    part: DocumentPart;
    /** A changed one as it was. */
    was?: DocumentPart;
    /** What of it changed; none when there is no more to say. */
    note?: PartNote;
}

export interface VersionDiff {
    added: number;
    changed: number;
    removed: number;
    /** By part; none for a text, whose numbers are lines. */
    parts?: PartChange[];
    /** Parts that stayed as they were. */
    kept: number;
}

export type VersionChange =
    /** first: nothing before it; cut: the version before it is not kept any more; unknown: one of the two could not be read. */
    { state: 'first' | 'cut' | 'pending' | 'unknown' | 'same' } | { state: 'changed'; diff: VersionDiff };

const plain = (aNameKey: string): DocumentPart => ({ id: '', name: '', nameKey: aNameKey, key: '', place: '', tags: [] });

const tagNote = (aWas: DocumentPart, aPart: DocumentPart): PartNote | undefined => {
    const added = aPart.tags.filter((aTag) => !aWas.tags.includes(aTag));
    const removed = aWas.tags.filter((aTag) => !aPart.tags.includes(aTag));
    return added.length + removed.length ? { added, removed } : undefined;
};

export const noteText = (aNote: PartNote | undefined, t: TFunction): string => {
    if (!aNote) return '';
    if (aNote === 'place') return t('workspace.library.note.place.label');
    if (aNote === 'settings') return t('workspace.library.note.settings.label');
    const { added, removed } = aNote;
    return [
        added.length ? t('workspace.library.note.tags-added.label', { count: added.length, tags: added.join(', ') }) : '',
        removed.length ? t('workspace.library.note.tags-removed.label', { count: removed.length, tags: removed.join(', ') }) : '',
    ]
        .filter(Boolean)
        .join(', ');
};

const changeOf = (aWas: DocumentPart, aPart: DocumentPart): PartChange | undefined => {
    if (aWas.key === aPart.key) return aWas.place === aPart.place ? undefined : { how: 'changed', part: aPart, was: aWas, note: 'place' };
    return { how: 'changed', part: aPart, was: aWas, note: tagNote(aWas, aPart) || (aPart.cell ? undefined : 'settings') };
};

/** Panels and charts keep an id from version to version. */
const diffById = (aOld: DocumentPart[], aNew: DocumentPart[]): PartChange[] => {
    const sOld = new Map(aOld.map((aPart) => [aPart.id, aPart]));
    const sNewIds = new Set(aNew.map((aPart) => aPart.id));
    return [
        ...aNew.flatMap((aPart) => {
            const sWas = sOld.get(aPart.id);
            return (sWas ? changeOf(sWas, aPart) : { how: 'added' as const, part: aPart }) ?? [];
        }),
        ...aOld.filter((aPart) => !sNewIds.has(aPart.id)).map((aPart) => ({ how: 'removed' as const, part: aPart })),
    ];
};

/** Cells keep none: the ones that stayed are found as a text's lines are, and one put in where another went is that one changed. */
const diffInOrder = (aOld: DocumentPart[], aNew: DocumentPart[]): PartChange[] => {
    const sChanges: PartChange[] = [];
    let sGone: DocumentPart[] = [];
    let sCame: DocumentPart[] = [];
    let i = 0;
    let j = 0;
    const flush = () => {
        const sPairs = Math.min(sGone.length, sCame.length);
        sCame.forEach((aPart, aIndex) => sChanges.push(aIndex < sPairs ? (changeOf(sGone[aIndex], aPart) as PartChange) : { how: 'added', part: aPart }));
        sGone.slice(sPairs).forEach((aPart) => sChanges.push({ how: 'removed', part: aPart }));
        sGone = [];
        sCame = [];
    };
    // a key is JSON, so it is one line
    for (const { mark } of diffLines(aOld.map((aPart) => aPart.key).join('\n'), aNew.map((aPart) => aPart.key).join('\n'))) {
        if (mark === '-') sGone.push(aOld[i++]);
        else if (mark === '+') sCame.push(aNew[j++]);
        else {
            flush();
            i++;
            j++;
        }
    }
    flush();
    return sChanges;
};

const diffSettings = (aOld: DocumentParts['settings'], aNew: DocumentParts['settings']): PartChange[] => {
    const sNames = [...new Set([...Object.keys(aOld), ...Object.keys(aNew)])].filter((aName) => aOld[aName] !== aNew[aName]);
    return sNames.map((aName) => ({ how: 'changed', part: plain(aName) }));
};

const count = (aChanges: PartChange[], aHow: ChangeKind) => aChanges.filter((aChange) => aChange.how === aHow).length;

/** What turns `aOld` into `aNew`; undefined when nothing does. */
export const compareVersions = (aKind: string, aOld: string, aNew: string): VersionDiff | undefined => {
    if (aOld === aNew) return undefined;
    if (!isParted(aKind)) {
        const sLines = diffLines(aOld, aNew);
        const sAdded = sLines.filter((aLine) => aLine.mark === '+').length;
        const sRemoved = sLines.filter((aLine) => aLine.mark === '-').length;
        return sAdded + sRemoved ? { added: sAdded, changed: 0, removed: sRemoved, kept: 0 } : undefined;
    }
    let sParts: PartChange[];
    let sTotal = 0;
    try {
        const sOld = partsOf(aKind, aOld);
        const sNew = partsOf(aKind, aNew);
        sParts = [...(aKind === 'wrk' ? diffInOrder : diffById)(sOld.parts, sNew.parts), ...diffSettings(sOld.settings, sNew.settings)];
        sTotal = sNew.parts.length;
    } catch {
        // one of them is damaged: that they differ is all there is to say
        sParts = [{ how: 'changed', part: plain('workspace.library.part.content.label') }];
    }
    // the same parts written another way: a cell's height, a file saved by another release
    if (!sParts.length) return undefined;
    const sTouched = sParts.filter((aChange) => aChange.how !== 'removed' && aChange.part.key).length;
    return {
        added: count(sParts, 'added'),
        changed: count(sParts, 'changed'),
        removed: count(sParts, 'removed'),
        parts: sParts,
        kept: Math.max(0, sTotal - sTouched),
    };
};

/** Each version against the one before it. `aChanges` is newest first; `aCache` keeps what was worked out, by version. */
export const versionChanges = (
    aKind: string,
    aChanges: readonly WorkspaceDocChange[],
    aContents: Readonly<Record<number, string>>,
    aUnread: Readonly<Record<number, unknown>>,
    aCache: Map<number, VersionChange>,
): Map<number, VersionChange> =>
    new Map(
        aChanges.map(({ revision }, aIndex) => {
            const sBefore = aChanges[aIndex + 1]?.revision;
            if (sBefore === undefined) return [revision, { state: revision === 1 ? 'first' : 'cut' }];
            const sKnown = aCache.get(revision);
            if (sKnown) return [revision, sKnown];
            const sOld = aContents[sBefore];
            const sNew = aContents[revision];
            if (sOld === undefined || sNew === undefined) {
                const sIsUnread = (sOld === undefined && sBefore in aUnread) || (sNew === undefined && revision in aUnread);
                return [revision, { state: sIsUnread ? 'unknown' : 'pending' }];
            }
            const sDiff = compareVersions(aKind, sOld, sNew);
            const sChange: VersionChange = sDiff ? { state: 'changed', diff: sDiff } : { state: 'same' };
            aCache.set(revision, sChange);
            return [revision, sChange];
        }),
    );

/** `2 lines added, 1 removed`. */
export const describeDiff = (aKind: string, { added, changed, removed }: VersionDiff, t: TFunction): string => {
    const sWord = isParted(aKind) ? PART_WORDS[aKind] : 'line';
    return (
        [
            [added, 'added'],
            [changed, 'changed'],
            [removed, 'removed'],
        ] as const
    )
        .filter(([aNumber]) => aNumber)
        .map(([aNumber, aHow], aIndex) =>
            t(`workspace.library.diff.${aIndex ? 'more' : sWord}.${aHow}.summary`, { count: aNumber, countText: formatCount(aNumber) }),
        )
        .join(', ');
};

const STATE_KEYS = {
    first: 'workspace.library.created.label',
    cut: 'workspace.library.change.cut.label',
    pending: 'workspace.library.working-out.label',
    unknown: 'workspace.library.change.not-known.label',
    same: 'workspace.library.change.nothing.label',
} as const;

/** A version's change in whole words. */
export const describeChange = (aKind: string, aChange: VersionChange, t: TFunction): string => {
    if (aChange.state !== 'changed') return t(STATE_KEYS[aChange.state]);
    if (!aChange.diff.parts) return describeDiff(aKind, aChange.diff, t);
    return aChange.diff.parts.map(({ part, how }) => t(`workspace.library.part.${how}.label`, { name: partName(part, t) })).join(', ');
};
