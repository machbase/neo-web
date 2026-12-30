import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import type { WorkspaceDocChange } from '@/api/repository/workspaceDocs';
import { Button } from '@/design-system/components';
import { formatClock, formatCount, formatDay, lastDays } from '../history/historyModel';
import { isParted, partName } from './documentParts';
import { describeChange, markOf, type VersionChange } from './compareVersions';
import styles from './Library.module.scss';

const BAR_WIDTH = 36;

/** What was done, when it was not a plain save. */
export const actionNote = ({ action, source }: WorkspaceDocChange, t: TFunction) => {
    if (action === 'restore') return t('workspace.library.restored.label', { version: source });
    return action === 'rename' ? t('workspace.library.renamed.label') : '';
};

const WORDS: Partial<Record<VersionChange['state'], string>> = {
    first: 'workspace.library.created.label',
    unknown: 'workspace.library.change.unknown.label',
    same: 'workspace.library.change.none.label',
};

const Amount = ({ change, most, isParts }: { change: VersionChange; most: number; isParts: boolean }) => {
    const { t } = useTranslation();
    const sKey = WORDS[change.state];
    const sWord = sKey && t(sKey);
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
    /** The version on screen. */
    revision: number;
    onSelect: (aRevision: number) => void;
    onClose: () => void;
}

/** The versions by day, each with how much it changed. What is the same on every row is left out: a second line says what is not. */
export const VersionList = ({ kind, changes, amounts, revision, onSelect, onClose }: VersionListProps) => {
    const { t } = useTranslation();
    const sDays = lastDays(Date.now(), 2);
    const dayOf = (aAt: number) => Math.min(new Date(aAt).setHours(0, 0, 0, 0), sDays[1]);
    const sMost = Math.max(1, ...[...amounts.values()].map((aChange) => (aChange.state === 'changed' ? aChange.diff.added + aChange.diff.removed : 0)));
    const sGroups: { day: number; rows: WorkspaceDocChange[] }[] = [];
    changes.forEach((aChange) => {
        const sDay = dayOf(aChange.at);
        const sLast = sGroups[sGroups.length - 1];
        if (sLast?.day === sDay) sLast.rows.push(aChange);
        else sGroups.push({ day: sDay, rows: [aChange] });
    });

    return (
        <aside className={styles.versions} aria-label={t('workspace.library.versions.title')} data-testid="library-versions">
            <header>
                <h3>{t('workspace.library.versions.title')}</h3>
                <span>{t('workspace.library.versions.total.label', { countText: formatCount(changes.length) })}</span>
                <Button variant="ghost" size="icon" icon={<LuX size={16} />} aria-label={t('workspace.library.versions.close.aria-label')} onClick={onClose} data-testid="library-versions-close" />
            </header>
            <div>
                {sGroups.map(({ day, rows }) => (
                    <section key={rows[0].revision} aria-label={formatDay(day, sDays)}>
                        <h4>{formatDay(day, sDays)}</h4>
                        {rows.map((aRow) => {
                            const sAmount = amounts.get(aRow.revision) ?? { state: 'pending' };
                            const sNote = actionNote(aRow, t);
                            return (
                                <button
                                    key={aRow.revision}
                                    type="button"
                                    className={isParted(kind) ? styles.named : undefined}
                                    aria-current={aRow.revision === revision || undefined}
                                    aria-label={[
                                        `v${aRow.revision}`,
                                        `${formatDay(day, sDays)} ${formatClock(aRow.at)}`,
                                        sNote,
                                        describeChange(sAmount, t),
                                    ]
                                        .filter(Boolean)
                                        .join(', ')}
                                    onClick={() => onSelect(aRow.revision)}
                                    data-testid={`library-version-${aRow.revision}`}
                                >
                                    <strong>{`v${aRow.revision}`}</strong>
                                    <time>{formatClock(aRow.at)}</time>
                                    <Amount change={sAmount} most={sMost} isParts={isParted(kind)} />
                                    {sNote ? <small>{sNote}</small> : null}
                                </button>
                            );
                        })}
                    </section>
                ))}
            </div>
        </aside>
    );
};
