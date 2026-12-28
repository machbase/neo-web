import { useTranslation } from 'react-i18next';
import { Fragment, useLayoutEffect, useRef } from 'react';
import { LuChevronDown, LuChevronRight } from 'react-icons/lu';
import { Button } from '@/design-system/components';
import { getLanguage } from '@/i18n/languages';
import { useShortTime } from '@/utils/shortTime';
import catalog from '../catalog/Catalog.module.scss';
import { count } from '../import/text';
import { LoadDetail } from './LoadDetail';
import { LOOKS, shortNote, sourceText } from './loadLook';
import { formatSpan, groupOf, progressOf, tableText, type ShownLoad } from './loadsModel';
import styles from './Loads.module.scss';

export interface LoadsTableProps {
    loads: readonly ShownLoad[];
    openId: string | null;
    /** A load another screen asked for: it is brought into view once it is in the list. */
    aimId: string | null;
    onAimed: () => void;
    onToggle: (aId: string) => void;
    onStop: (aLoad: ShownLoad) => void;
    onOpenTable: (aLoad: ShownLoad) => void;
    onAgain: (aLoad: ShownLoad) => void;
    /** What stands under the last row. */
    more?: React.ReactNode;
}

const Going = ({ load }: { load: ShownLoad }) => {
    const { t, i18n } = useTranslation();
    const sDone = progressOf(load);
    const sPercent = Math.floor(sDone * 100);
    const { speed, msLeft, look } = load;
    const sSpeed = speed ? t('workspace.import.load.speed.message', { rows: count(Math.round(speed)) }) : '';
    const sNote = !load.isMine
        ? t('workspace.loads.elsewhere.label')
        : load.isClearing
          ? t('workspace.import.load.clearing.label')
          : look === 'stopping'
            ? t('workspace.stages.last-load.stopping.label')
            : msLeft !== undefined
              ? t('workspace.loads.time-left.label', {
                    time: formatSpan(msLeft, getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US'),
                })
              : '';
    return (
        <span className={styles.going}>
            <span role="progressbar" aria-label={t('workspace.import.load.aria-label')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={sPercent}>
                <i style={{ width: `${sPercent}%` }} />
            </span>
            <b>{sPercent}%</b>
            <small title={[sSpeed, sNote].filter(Boolean).join(' · ') || undefined}>
                {sSpeed ? <i>{sSpeed} · </i> : null}
                {sNote}
            </small>
        </span>
    );
};

/** The loads, newest first (#1610). A row opens where it stands. */
export const LoadsTable = ({ loads, openId, aimId, onAimed, onToggle, onStop, onOpenTable, onAgain, more }: LoadsTableProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const sList = useRef<HTMLDivElement>(null);
    const sPressed = useRef<{ id: string; top: number } | null>(null);
    const rowOf = (aId: string) => document.getElementById(`loads-job-${aId}`)?.closest('tr');
    const toggle = (aId: string) => {
        sPressed.current = { id: aId, top: rowOf(aId)?.getBoundingClientRect().top ?? 0 };
        onToggle(aId);
    };

    const bringIntoView = (aId: string, aPressedTop?: number) => {
        const sScroller = sList.current;
        const sRow = rowOf(aId);
        // a tab that is not shown has no places yet
        if (!sScroller?.clientHeight || !sRow) return false;
        if (aPressedTop !== undefined) sScroller.scrollTop += sRow.getBoundingClientRect().top - aPressedTop;
        const sTop = sScroller.getBoundingClientRect().top + (sScroller.querySelector('thead')?.offsetHeight ?? 0);
        const sBox = sRow.getBoundingClientRect();
        const sEnd = (aId === openId && sRow.nextElementSibling ? sRow.nextElementSibling : sRow).getBoundingClientRect().bottom;
        const sCut = Math.min(sBox.top - sTop, sEnd - sScroller.getBoundingClientRect().bottom);
        if (sCut > 0) sScroller.scrollTop += sCut;
        else if (sBox.top < sTop) sScroller.scrollTop += sBox.top - sTop;
        return true;
    };
    // The pressed row stays where it was when one above it closes, and what opened under it is brought into view.
    useLayoutEffect(() => {
        const sPress = sPressed.current;
        sPressed.current = null;
        if (sPress) bringIntoView(sPress.id, sPress.top);
    }, [openId]);
    useLayoutEffect(() => {
        if (aimId && bringIntoView(aimId)) onAimed();
    });

    return (
        <div ref={sList} className={styles.list} data-testid="loads-list">
            <table>
                <thead>
                    <tr>
                        <th className={styles.status}>{t('workspace.loads.status.label')}</th>
                        <th>{t('workspace.loads.file.label')}</th>
                        <th className={styles.source}>{t('workspace.loads.source.label')}</th>
                        <th className={styles.table}>{t('workspace.loads.table.label')}</th>
                        <th className={styles.number}>{t('workspace.loads.saved.label')}</th>
                        <th className={`${styles.number} ${styles.total}`}>{t('workspace.loads.total.label')}</th>
                        <th className={`${styles.number} ${styles.started}`}>{t('workspace.loads.started.label')}</th>
                        <th className={styles.end} aria-label={t('workspace.loads.detail.title')} />
                    </tr>
                </thead>
                <tbody>
                    {loads.map((aLoad) => {
                        const { id, look, files, stage, isMine, canStop } = aLoad;
                        const { label, Icon, className } = LOOKS[look];
                        const sIsOpen = id === openId;
                        const sIsGoing = groupOf(aLoad) === 'going';
                        const sNote = sIsGoing ? '' : shortNote(aLoad, t);
                        const sTable = tableText(aLoad);
                        const sNames = files.map(({ name }) => name).join(', ');
                        const sName = files.length > 1 ? t('workspace.loads.files.label', { file: files[0].name, more: files.length - 1 }) : (files[0]?.name ?? '');
                        return (
                            <Fragment key={id}>
                                <tr className={sIsOpen ? styles.open : undefined} onClick={() => toggle(id)} data-testid="loads-row" data-status={look}>
                                    <td>
                                        <span className={`${styles.look} ${className}`}>
                                            <Icon size={14} aria-hidden />
                                            {label(t)}
                                        </span>
                                    </td>
                                    <td>
                                        <span className={styles.file}>
                                            {/* the row takes the click; from the keyboard it is this button's, which reaches the row */}
                                            <button type="button" id={`loads-job-${id}`} aria-expanded={sIsOpen} title={sNames}>
                                                {sName}
                                            </button>
                                            {sNote ? <small title={sNote}>{sNote}</small> : null}
                                        </span>
                                        {sIsGoing ? <Going load={aLoad} /> : null}
                                    </td>
                                    <td className={styles.source}>
                                        {sourceText(stage, t)}
                                    </td>
                                    <td title={sTable}>{sTable}</td>
                                    <td className={styles.number}>{count(aLoad.saved)}</td>
                                    <td className={`${styles.number} ${styles.total}`}>{count(aLoad.rows)}</td>
                                    <td className={`${styles.number} ${styles.started}`}>{shortTime(aLoad.createdAt)}</td>
                                    <td className={styles.end}>
                                        {sIsGoing && isMine ? (
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                className={`${catalog.button} ${catalog.low}`}
                                                disabled={!canStop}
                                                onClick={(aEvent: React.MouseEvent) => {
                                                    aEvent.stopPropagation();
                                                    onStop(aLoad);
                                                }}
                                                data-testid="loads-stop"
                                            >
                                                {t('workspace.import.stop.label')}
                                            </Button>
                                        ) : sIsOpen ? (
                                            <LuChevronDown size={14} aria-hidden />
                                        ) : (
                                            <LuChevronRight size={14} aria-hidden />
                                        )}
                                    </td>
                                </tr>
                                {sIsOpen ? (
                                    <tr className={styles.opened}>
                                        <td colSpan={8}>
                                            <LoadDetail load={aLoad} onOpenTable={() => onOpenTable(aLoad)} onAgain={() => onAgain(aLoad)} />
                                        </td>
                                    </tr>
                                ) : null}
                            </Fragment>
                        );
                    })}
                </tbody>
            </table>
            {more}
        </div>
    );
};
