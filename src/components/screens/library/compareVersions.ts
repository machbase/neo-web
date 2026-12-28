import type { TFunction } from 'i18next';
import type { WorkspaceDocChange } from '@/api/repository/workspaceDocs';
import { diffLines } from './diffLines';
import { formatCount } from '../history/historyModel';
import { effectiveDiff, sourceLabel } from '../studio/studioModel';
import { isParted, partName, partsOf, settingKey, type DocumentPart, type DocumentParts, type Place } from './documentParts';
import { pairUp, panelText, settingChanges, settingText } from './settingChanges';

// How much a version of a document changed (#1610). Only its content is kept, so two are compared when they are
// shown: a text by its lines, a dashboard by its panels, a board by its charts, a worksheet by its cells.

export type ChangeKind = 'added' | 'changed' | 'removed';

export interface PartChange {
    how: ChangeKind;
    /** As the newer version has it, or as the older one had it when it was taken out. */
    part: DocumentPart;
    /** A changed one as it was. */
    was?: DocumentPart;
    /** What became of its place on the dashboard. */
    place?: 'moved' | 'resized';
    /** Only its place is another. */
    isPlaceOnly?: boolean;
}

export interface VersionDiff {
    added: number;
    changed: number;
    removed: number;
    /** By part; none for a text, whose numbers are lines. */
    parts?: PartChange[];
    /** All the panels of a dashboard, the changed ones being those of `parts`. */
    layout?: Readonly<Record<'from' | 'to', DocumentPart[]>>;
    /** Parts that stayed as they were. */
    kept: number;
}

export type VersionChange =
    /** first: nothing before it; cut: the version before it is not kept any more; unknown: one of the two could not be read. */
    { state: 'first' | 'cut' | 'pending' | 'unknown' | 'same' } | { state: 'changed'; diff: VersionDiff };

const plain = (aNameKey: string): DocumentPart => ({ id: '', name: '', nameKey: aNameKey, key: '' });

const placeChange = (aWas?: Place, aNow?: Place): PartChange['place'] => {
    if (!aWas || !aNow) return undefined;
    if (aWas.w !== aNow.w || aWas.h !== aNow.h) return 'resized';
    return aWas.x !== aNow.x || aWas.y !== aNow.y ? 'moved' : undefined;
};

const changeOf = (was: DocumentPart, part: DocumentPart): PartChange | undefined => {
    const place = placeChange(was.place, part.place);
    if (was.key !== part.key) return { how: 'changed', part, was, place };
    return place && { how: 'changed', part, was, place, isPlaceOnly: true };
};

type Pairs = Map<DocumentPart, DocumentPart>;

/** What moved comes last: a panel put in or taken out moves the ones around it. */
const changesIn = (aOld: DocumentPart[], aNew: DocumentPart[], aPairs: Pairs): PartChange[] => {
    const sKept = new Set(aPairs.values());
    const sChanges: PartChange[] = [
        ...aNew.flatMap((part): PartChange | PartChange[] => {
            const sWas = aPairs.get(part);
            return (sWas ? changeOf(sWas, part) : { how: 'added', part }) ?? [];
        }),
        ...aOld.filter((aPart) => !sKept.has(aPart)).map((part) => ({ how: 'removed' as const, part })),
    ];
    return [...sChanges.filter((aChange) => !aChange.isPlaceOnly), ...sChanges.filter((aChange) => aChange.isPlaceOnly)];
};

const pairById = (aOld: DocumentPart[], aNew: DocumentPart[]): Pairs => pairUp(aOld, aNew, (a, b) => a.id === b.id);

/** The panel before it in the file that was found again, as the older version has it. */
const panelBefore = (aPart: DocumentPart, aFound: readonly [aPart: DocumentPart, aWas: DocumentPart][]) =>
    aFound.reduce<[number, DocumentPart | undefined]>(
        (aLast, [aOther, aWas]) => (aOther.trace!.order < aPart.trace!.order && aOther.trace!.order > aLast[0] ? [aOther.trace!.order, aWas] : aLast),
        [-1, undefined],
    )[1];

/** The ids of series that only one of the panels has. */
const ownLines = (aParts: readonly DocumentPart[]) => {
    const sCounts = new Map<unknown, number>();
    for (const { trace } of aParts) for (const aLine of new Set(trace!.lines)) sCounts.set(aLine, (sCounts.get(aLine) ?? 0) + 1);
    return new Set([...sCounts].filter(([, aCount]) => aCount === 1).map(([aLine]) => aLine));
};

/** How much two panels must have in common to be one that was changed. */
const SAME_PANEL = 5;

/** By their ids; the ones that have another, being changed since, by all that is left of what they were. */
const pairPanels = (aOld: DocumentPart[], aNew: DocumentPart[]): Pairs => {
    const sPairs = pairById(aOld, aNew);
    const sFound = [...sPairs];
    const sTaken = new Set(sPairs.values());
    const sOwnWas = ownLines(aOld);
    const sOwnNow = ownLines(aNew);
    const alike = (aWas: DocumentPart, aNow: DocumentPart) => {
        const [sWas, sNow] = [aWas.trace!, aNow.trace!];
        const sShared = sWas.lines.filter((aLine) => sNow.lines.includes(aLine));
        const sIsOwn = sShared.some((aLine) => sOwnWas.has(aLine) && sOwnNow.has(aLine));
        const sIsNamed = !!aNow.name && aWas.name === aNow.name;
        const sIsInTurn =
            panelBefore(
                aWas,
                sFound.map(([, aPart]) => [aPart, aPart]),
            ) === panelBefore(aNow, sFound);
        // a new panel is like any other new one
        if (!sIsOwn && !sIsNamed && !sIsInTurn) return 0;
        return (
            (sIsOwn ? 4 : sShared.length ? 1 : 0) +
            (sIsNamed ? 3 : 0) +
            (sIsInTurn ? 2 : 0) +
            (sWas.saved === sNow.saved ? 2 : 0) +
            (sNow.series && sWas.series === sNow.series ? 2 : 0) +
            (sWas.type === sNow.type ? 1 : 0)
        );
    };
    const sLikely = aNew
        .filter((aNow) => !sPairs.has(aNow))
        .flatMap((aNow) => aOld.filter((aWas) => !sTaken.has(aWas)).map((aWas) => ({ aWas, aNow, points: alike(aWas, aNow) })))
        .filter(({ points }) => points >= SAME_PANEL)
        .sort((a, b) => b.points - a.points || a.aNow.trace!.order - b.aNow.trace!.order || a.aWas.trace!.order - b.aWas.trace!.order);
    for (const { aWas, aNow } of sLikely) {
        if (sPairs.has(aNow) || sTaken.has(aWas)) continue;
        sPairs.set(aNow, aWas);
        sTaken.add(aWas);
    }
    return sPairs;
};

/** A video names the panels it plays along with by their ids: the ones that got another are named as they were. */
const withOldIds = (aPart: DocumentPart, aIds: ReadonlyMap<string, string>): DocumentPart => {
    const sOptions = aPart.panel?.chartOptions;
    const sPanels = sOptions?.dependent?.panels;
    if (!Array.isArray(sPanels) || !sPanels.some((aId) => aIds.has(aId))) return aPart;
    const panel = { ...aPart.panel, chartOptions: { ...sOptions, dependent: { ...sOptions.dependent, panels: sPanels.map((aId) => aIds.get(aId) ?? aId) } } };
    return { ...aPart, panel, key: panelText(panel) };
};

/** The panels as they are told of, and what became of them. */
const diffPanels = (aOld: DocumentPart[], aNew: DocumentPart[]) => {
    const sPairs = pairPanels(aOld, aNew);
    const sIds = new Map([...sPairs].filter(([aNow, aWas]) => aNow.id !== aWas.id).map(([aNow, aWas]) => [aNow.id, aWas.id]));
    const sNew = new Map(aNew.map((aPart) => [aPart, withOldIds(aPart, sIds)]));
    const to = [...sNew.values()];
    return { layout: { from: aOld, to }, changes: changesIn(aOld, to, new Map([...sPairs].map(([aNow, aWas]) => [sNew.get(aNow)!, aWas]))) };
};

/** Cells keep none: the ones that stayed are found as a text's lines are, and one put in where another of its kind went is that one changed. */
const diffInOrder = (aOld: DocumentPart[], aNew: DocumentPart[]): PartChange[] => {
    const sChanges: PartChange[] = [];
    let sGone: DocumentPart[] = [];
    let sCame: DocumentPart[] = [];
    let i = 0;
    let j = 0;
    const flush = () => {
        const sLeft = new Set(sGone);
        let sFrom = 0;
        for (const part of sCame) {
            const sAt = sGone.findIndex((aPart, aIndex) => aIndex >= sFrom && (aPart.cell?.type === part.cell?.type || aPart.cell?.text === part.cell?.text));
            if (sAt < 0) sChanges.push({ how: 'added', part });
            else {
                sChanges.push({ how: 'changed', part, was: sGone[sAt] });
                sLeft.delete(sGone[sAt]);
                sFrom = sAt + 1;
            }
        }
        for (const part of sLeft) sChanges.push({ how: 'removed', part });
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

/** The sources both have, in another order: the first is the one the others are compared with. */
const orderSettings = (aOld: DocumentParts, aNew: DocumentParts): [DocumentParts['settings'], DocumentParts['settings']] => {
    const namesIn = ({ parts }: DocumentParts, { parts: aOthers }: DocumentParts) =>
        parts.filter(({ id }) => aOthers.some((aPart) => aPart.id === id)).map(({ name }) => name).join(', ');
    return [{ sources: namesIn(aOld, aNew) }, { sources: namesIn(aNew, aOld) }];
};

/** What the difference is taken from. The file has the base by its place, which another order or a source more changes without another base. */
const differenceSettings = (aOld: DocumentParts, aNew: DocumentParts): [DocumentParts['settings'], DocumentParts['settings']] => {
    const told = ({ setup }: DocumentParts): DocumentParts['settings'] => {
        const sDiff = setup && effectiveDiff(setup.diff, setup.sources.length);
        return sDiff ? { difference: { base: sourceLabel(setup.sources[sDiff.base], setup.sources), metric: sDiff.metric } } : {};
    };
    return aOld.setup?.diff || aNew.setup?.diff ? [told(aOld), told(aNew)] : [{}, {}];
};

const diffSettings = (aOld: DocumentParts['settings'], aNew: DocumentParts['settings']): PartChange[] => {
    const sNames = [...new Set([...Object.keys(aOld), ...Object.keys(aNew)])].filter((aName) => settingText(aOld[aName]) !== settingText(aNew[aName]));
    const partOf = (name: string, aSettings: DocumentParts['settings']): DocumentPart => ({ ...plain(settingKey(name)), setting: { name, value: aSettings[name] } });
    // the ones without a name of their own are one
    return [...new Map(sNames.map((aName) => [settingKey(aName), aName])).values()].map((aName) => ({ how: 'changed', part: partOf(aName, aNew), was: partOf(aName, aOld) }));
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
    let layout: VersionDiff['layout'];
    try {
        const sOld = partsOf(aKind, aOld);
        const sNew = partsOf(aKind, aNew);
        const sPanels = aKind === 'dsh' ? diffPanels(sOld.parts, sNew.parts) : undefined;
        layout = sPanels?.layout;
        sParts = [
            ...(sPanels?.changes ?? (aKind === 'wrk' ? diffInOrder(sOld.parts, sNew.parts) : changesIn(sOld.parts, sNew.parts, pairById(sOld.parts, sNew.parts)))),
            ...(aKind === 'analysis' ? diffSettings(...orderSettings(sOld, sNew)) : []),
            ...diffSettings(sOld.settings, sNew.settings),
            ...(aKind === 'analysis' ? diffSettings(...differenceSettings(sOld, sNew)) : []),
        ];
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
        layout,
        kept: Math.max(0, sTotal - sTouched),
    };
};

/** The version just before, while it is kept: a published one may be kept long after the ones that followed it. */
export const versionBefore = (aChanges: readonly WorkspaceDocChange[], aRevision: number) => aChanges.find(({ revision }) => revision === aRevision - 1)?.revision;

/** Whether it was made of the version before it, to be shared: the two hold the same. */
export const repeatsBefore = ({ revision, action, source }: WorkspaceDocChange) => action === 'publish' && source === revision - 1;

/** Each version against the one before it. `aChanges` is newest first; `aCache` keeps what was worked out, by version. */
export const versionChanges = (
    aKind: string,
    aChanges: readonly WorkspaceDocChange[],
    aContents: Readonly<Record<number, string>>,
    aUnread: Readonly<Record<number, unknown>>,
    aCache: Map<number, VersionChange>,
): Map<number, VersionChange> =>
    new Map(
        aChanges.map((aChange) => {
            const { revision } = aChange;
            // known without reading either
            if (repeatsBefore(aChange)) return [revision, { state: 'same' }];
            const sBefore = versionBefore(aChanges, revision);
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
const describeLines = ({ added, removed }: VersionDiff, t: TFunction): string =>
    (
        [
            [added, 'added'],
            [removed, 'removed'],
        ] as const
    )
        .filter(([aNumber]) => aNumber)
        .map(([aNumber, aHow], aIndex) => t(`workspace.library.diff.${aIndex ? 'more' : 'line'}.${aHow}.summary`, { count: aNumber, countText: formatCount(aNumber) }))
        .join(', ');

const STATE_KEYS = {
    first: 'workspace.library.created.label',
    cut: 'workspace.library.change.cut.label',
    pending: 'workspace.library.working-out.label',
    unknown: 'workspace.library.change.not-known.label',
    same: 'workspace.library.change.nothing.label',
} as const;

/** The key of what happened to it: `added`, `changed`, `removed`, or `moved` and `resized` when nothing else did. */
export const markOf = ({ how, place, isPlaceOnly }: PartChange) => (isPlaceOnly && place ? place : how);

const partText = (aChange: PartChange, t: TFunction) => t(`workspace.library.part.${markOf(aChange)}.label`, { name: partName(aChange.part, t) });

/** `CPU changed (Title, Color)`. */
const describePart = (aChange: PartChange, t: TFunction) => {
    const sText = partText(aChange, t);
    const sNames = aChange.was && !aChange.isPlaceOnly ? settingChanges(aChange.was, aChange.part, t).map(({ name }) => name) : [];
    const sSaid = [...new Set(sNames.filter(Boolean))].join(', ');
    return sSaid ? `${sText} (${sSaid})` : sText;
};

/** A version's change in whole words. */
export const describeChange = (aChange: VersionChange, t: TFunction): string => {
    if (aChange.state !== 'changed') return t(STATE_KEYS[aChange.state]);
    if (!aChange.diff.parts) return describeLines(aChange.diff, t);
    return aChange.diff.parts.map((aPart) => describePart(aPart, t)).join(', ');
};

/** As many of its parts as a line holds: `CPU changed, Press moved, Pump moved +2`. */
export const describeDiff = (aDiff: VersionDiff, t: TFunction): string => {
    if (!aDiff.parts) return describeLines(aDiff, t);
    const sMore = aDiff.parts.length - 3;
    return `${aDiff.parts.slice(0, 3).map((aPart) => partText(aPart, t)).join(', ')}${sMore > 0 ? ` +${formatCount(sMore)}` : ''}`;
};
