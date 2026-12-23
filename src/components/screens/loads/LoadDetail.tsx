import { useTranslation } from 'react-i18next';
import { LuCircleMinus, LuDatabase, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { Button } from '@/design-system/components';
import { getLanguage } from '@/i18n/languages';
import { useShortTime } from '@/utils/shortTime';
import catalog from '../catalog/Catalog.module.scss';
import { count, rowsText } from '../import/text';
import { useFileActions } from '../stages/useFileActions';
import { fullNote, leftOut, sourceText } from './loadLook';
import { formatSpan, groupOf, loadSpecOf, tableText, type ShownLoad } from './loadsModel';
import styles from './Loads.module.scss';

export interface LoadDetailProps {
    load: ShownLoad;
    onOpenTable: () => void;
    onAgain: () => void;
}

/** A row opened where it stands: what came of the load, its files, and where they went. */
export const LoadDetail = ({ load, onOpenTable, onAgain }: LoadDetailProps) => {
    const { t, i18n } = useTranslation();
    const shortTime = useShortTime();
    const { showInStages } = useFileActions();
    const { look, stage, files, saved, unknown, message, createdAt, updatedAt, finishedAt } = load;
    const sGroup = groupOf(load);
    const sSpec = loadSpecOf(load);
    const sIsClosed = look === 'closed';
    const sUnknownClear = sSpec.cleared === 'unknown';
    const sMustLook = look === 'review' || sIsClosed || sUnknownClear;
    const sPath = files.length === 1 ? files[0].path : undefined;
    const sFrom = sourceText(stage, t);
    const sCanRepeat = look === 'failed' || sMustLook;
    // with no row in it there is nothing to see there, unless replace cleared or may have cleared existing rows
    const sShowsTable = look !== 'failed' || saved > 0 || sSpec.cleared === 'yes' || sUnknownClear;
    const sTable = tableText(load);
    const sNote = fullNote(load, t);
    const sTableFact = sSpec.newTable
        ? t('workspace.loads.into-new.label', { table: sTable })
        : sSpec.writeMode === 'replace'
          ? t('workspace.loads.into-replace.label', { table: sTable })
          : t('workspace.loads.into.label', { table: sTable });
    const facts: [string, React.ReactNode][] = [
        [t('workspace.loads.table.label'), sTableFact],
        [
            t('workspace.loads.source.label'),
            stage && sPath ? (
                <button type="button" className={catalog.link} onClick={() => showInStages({ stage, path: sPath })} data-testid="loads-open-file">
                    {sFrom}
                </button>
            ) : (
                sFrom
            ),
        ],
        [t('workspace.loads.started.label'), shortTime(createdAt)],
        [
            sGroup === 'going' ? t('workspace.loads.so-far.label') : t('workspace.import.load.time-taken.label'),
            // when it ended is not known of one whose page went away
            sIsClosed ? '–' : formatSpan((finishedAt ?? updatedAt) - createdAt, getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US'),
        ],
    ];

    return (
        <div className={styles.detail} data-testid="loads-detail">
            <div>
                {sGroup === 'check' || sGroup === 'cancelled' ? (
                    <div className={`${styles.note} ${look === 'failed' && !sUnknownClear ? styles.noteFailed : sGroup === 'cancelled' ? styles.noteQuiet : ''}`}>
                        {sGroup === 'cancelled' ? <LuCircleMinus aria-hidden /> : <LuTriangleAlert aria-hidden />}
                        <div>
                            <p>{sNote}</p>
                            {message ? <p className={styles.reason}>{message}</p> : null}
                        </div>
                    </div>
                ) : (
                    <p className={styles.quiet}>{sNote}</p>
                )}
                <dl className={styles.figures}>
                    {(
                        [
                            [t('workspace.loads.saved-rows.label'), count(saved)],
                            [t('workspace.loads.left-rows.label'), count(leftOut(load))],
                            [t('workspace.loads.unknown.label'), sIsClosed || sUnknownClear ? '–' : count(unknown)],
                        ] as const
                    ).map(([aName, aValue]) => (
                        <div key={aName}>
                            <dt>{aName}</dt>
                            <dd>{aValue}</dd>
                        </div>
                    ))}
                </dl>
                <div className={styles.actions}>
                    {sShowsTable ? (
                        <Button
                            variant={sMustLook ? 'primary' : 'secondary'}
                            size="sm"
                            className={`${catalog.button} ${sMustLook ? catalog.filled : ''}`}
                            icon={<LuDatabase size={15} />}
                            onClick={onOpenTable}
                            data-testid="loads-open-table"
                        >
                            {t('workspace.import.load.open-table.label')}
                        </Button>
                    ) : null}
                    {sCanRepeat ? (
                        <Button
                            variant={sShowsTable ? 'secondary' : 'primary'}
                            size="sm"
                            className={`${catalog.button} ${sShowsTable ? '' : catalog.filled}`}
                            icon={<LuRefreshCw size={15} />}
                            onClick={onAgain}
                            data-testid="loads-again"
                        >
                            {t('workspace.loads.again.label')}
                        </Button>
                    ) : null}
                </div>
            </div>
            <div>
                <h4>{t('workspace.import.files.label', { count: files.length })}</h4>
                <ul className={styles.files}>
                    {files.map(({ name, rows }, i) => (
                        <li key={i}>
                            <span title={name}>{name}</span>
                            <b>{rowsText(rows, t)}</b>
                        </li>
                    ))}
                </ul>
            </div>
            <div>
                <h4>{t('workspace.loads.detail.title')}</h4>
                <dl className={styles.facts}>
                    {facts.map(([aName, aValue]) => (
                        <div key={aName}>
                            <dt>{aName}</dt>
                            <dd>{aValue}</dd>
                        </div>
                    ))}
                </dl>
            </div>
        </div>
    );
};
