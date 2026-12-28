import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuUsers } from 'react-icons/lu';
import type { WorkspaceDocChange } from '@/api/repository/workspaceDocs';
import { formatClock, formatCount, formatDay, lastDays } from '../history/historyModel';
import { isParted, partName } from './documentParts';
import { describeChange, markOf, type VersionChange } from './compareVersions';
import styles from './Library.module.scss';

const BAR_WIDTH = 36;

/** What was done, when it was not a plain save. */
export const actionNote = ({ action, source }: WorkspaceDocChange, t: TFunction) => {
    if (action === 'restore') return t('workspace.library.restored.label', { version: source });
    if (action === 'publish') return t('workspace.library.same-as.label', { version: source });
    return action === 'rename' ? t('workspace.library.renamed.label') : '';
};

const WORDS: Partial<Record<VersionChange['state'], string>> = {
    first: 'workspace.library.created.label',
    unknown: 'workspace.library.change.unknown.label',
    same: 'workspace.library.change.none.label',
};

/** `said`: what to say in place of `No change`. */
const Amount = ({ change, most, isParts, said }: { change: VersionChange; most: number; isParts: boolean; said?: string }) => {
    const { t } = useTranslation();
    const sKey = WORDS[change.state];
    const sWord = said ?? (sKey && t(sKey));
    const sDiff = change.state === 'changed' ? change.diff : undefined;
    if (isParts) {
        const [sFirst, ...sRest] = sDiff?.parts ?? [];
        if (!sFirst) return <em>{sWord ?? (change.state === 'pending' || change.state === 'cut' ? <i className={styles.unsaid} /> : '')}</em>;
        return (
            <em title={describeChange(change, t)}>
                <span>{partName(sFirst.part, t)}</span>
                <b data-how={sFirst.how}>{t(`workspace.library.how.${markOf(sFirst)}-mark.label`)}</b>
                {sRest.length ? ` +${sRest.length}` : ''}
            </em>
        );
    }
    const width = (aLines: number) => ({ width: aLines ? Math.max(2, Math.round((aLines / most) * BAR_WIDTH)) : 0 });
    return (
        <>
            <u>
                {sDiff ? (
                    <>
                        {sDiff.added ? <i data-how="added" style={width(sDiff.added)} /> : null}
                        {sDiff.removed ? <i data-how="removed" style={width(sDiff.removed)} /> : null}
                    </>
                ) : change.state === 'same' ? null : (
                    <i className={styles.unsaid} />
                )}
            </u>
            <em>
                {sDiff?.added ? <b data-how="added">{`+${formatCount(sDiff.added)}`}</b> : null}
                {sDiff?.removed ? <b data-how="removed">{`−${formatCount(sDiff.removed)}`}</b> : null}
                {sWord}
            </em>
        </>
    );
};

export interface VersionListProps {
    kind: string;
    /** Newest first. */
    changes: readonly WorkspaceDocChange[];
    amounts: Map<number, VersionChange>;
    /** The version the accounts it is shared with see; undefined when it is shared with none, or that is not known. */
    shared?: number;
    /** The version on screen. */
    revision: number;
    onSelect: (aRevision: number) => void;
}

/** The versions by day, each with how much it changed. What is the same on every row is left out: a second line says what is not. */
export const VersionList = ({ kind, changes, amounts, shared, revision, onSelect }: VersionListProps) => {
    const { t } = useTranslation();
    const sDays = lastDays(Date.now(), 2);
    const dayOf = (aAt: number) => Math.min(new Date(aAt).setHours(0, 0, 0, 0), sDays[1]);
    const sMost = Math.max(1, ...[...amounts.values()].map((aChange) => (aChange.state === 'changed' ? aChange.diff.added + aChange.diff.removed : 0)));
    const sOwner = changes[changes.length - 1]?.author;
    const sGroups: { day: number; rows: WorkspaceDocChange[] }[] = [];
    changes.forEach((aChange) => {
        const sDay = dayOf(aChange.at);
        const sLast = sGroups[sGroups.length - 1];
        if (sLast?.day === sDay) sLast.rows.push(aChange);
        else sGroups.push({ day: sDay, rows: [aChange] });
    });

    return (
        <aside className={styles.versions} aria-label={t('workspace.library.versions.title')} data-testid="library-versions">
            {sGroups.map(({ day, rows }) => (
                <section key={rows[0].revision} aria-label={formatDay(day, sDays)}>
                    <h4>{formatDay(day, sDays)}</h4>
                    {rows.map((aRow) => {
                        const sAmount = amounts.get(aRow.revision) ?? { state: 'pending' };
                        const sDone = actionNote(aRow, t);
                        // which version it is the same as takes the place of `No change`
                        const sSaid = aRow.action === 'publish' && sAmount.state === 'same' ? sDone : undefined;
                        const sNote = [sSaid ? '' : sDone, aRow.author === sOwner ? '' : t('workspace.library.saved-by.label', { name: aRow.author })].filter(Boolean);
                        const sIsShared = aRow.revision === shared;
                        return (
                            <button
                                key={aRow.revision}
                                type="button"
                                className={isParted(kind) ? styles.named : undefined}
                                aria-current={aRow.revision === revision || undefined}
                                aria-label={[
                                    `v${aRow.revision}`,
                                    sIsShared ? t('workspace.library.shared-now.label') : '',
                                    `${formatDay(day, sDays)} ${formatClock(aRow.at)}`,
                                    ...sNote,
                                    sSaid ?? describeChange(sAmount, t),
                                ]
                                    .filter(Boolean)
                                    .join(', ')}
                                onClick={() => onSelect(aRow.revision)}
                                data-testid={`library-version-${aRow.revision}`}
                            >
                                <strong>{`v${aRow.revision}`}</strong>
                                <time>{formatClock(aRow.at)}</time>
                                <Amount change={sAmount} most={sMost} isParts={isParted(kind)} said={sSaid} />
                                {sNote.length || sIsShared ? (
                                    <small>
                                        {sNote.join(' · ')}
                                        {sIsShared ? (
                                            <span className={styles.sharedNow}>
                                                <LuUsers size={13} aria-hidden />
                                                {t('workspace.library.shared-now.label')}
                                            </span>
                                        ) : null}
                                    </small>
                                ) : null}
                            </button>
                        );
                    })}
                </section>
            ))}
        </aside>
    );
};
