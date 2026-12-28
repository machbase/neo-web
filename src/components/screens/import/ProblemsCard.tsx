import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { formatClock } from '../history/historyModel';
import { leftOutCsv, type Problem } from './importStore';
import { CardTitle } from './parts';
import { count, say } from './text';
import styles from './Import.module.scss';

const columnsOf = (t: TFunction) => [
    { key: 'file', label: t('workspace.import.problems.file.label'), render: ({ file }: Problem) => <span title={file}>{file}</span> },
    {
        key: 'line',
        label: t('workspace.import.problems.line.label'),
        align: 'right' as const,
        render: ({ line }: Problem) => <span className={styles.quiet}>{count(line)}</span>,
    },
    { key: 'column', label: t('workspace.import.problems.column.label'), render: ({ column }: Problem) => column || '–' },
    {
        key: 'value',
        label: t('workspace.import.problems.value.label'),
        render: ({ column, value }: Problem) =>
            value.trim() ? (
                <span title={value}>{value}</span>
            ) : (
                <span className={styles.quiet}>{column ? t('workspace.import.problems.empty.label') : '–'}</span>
            ),
    },
    {
        key: 'reason',
        label: t('workspace.import.problems.reason.label'),
        render: ({ reason }: Problem) => <span className={styles.reason}>{say(reason, t)}</span>,
    },
];

const download = (aBlob: Blob, aName: string) => {
    const sLink = document.createElement('a');
    sLink.href = URL.createObjectURL(aBlob);
    sLink.download = aName;
    sLink.click();
    URL.revokeObjectURL(sLink.href);
};

/** The rows that are not saved, with why (#1610); all of them, whole, as a CSV file. */
export const ProblemsCard = ({ problems, total, isLoaded }: { problems: readonly Problem[]; total: number; isLoaded?: boolean }) => {
    const { t } = useTranslation();
    const [sPending, setPending] = useState(false);
    const sTotal = { count: total, countText: count(total) };
    const save = async () => {
        setPending(true);
        try {
            download(await leftOutCsv(), `left_out_${formatClock(Date.now()).replace(':', '')}.csv`);
        } catch {
            showTranslatedToast(Toast.error, (aT) => aT('workspace.import.file.unreadable.error'));
        }
        setPending(false);
    };
    return (
        <div className={`${styles.part} ${styles.problems}`} data-testid="import-problems">
            <Screen.Card
                flush
                title={
                    <CardTitle
                        note={
                            total > problems.length
                                ? t('workspace.import.problems.first.hint', { count: problems.length, countText: count(problems.length) })
                                : undefined
                        }
                    >
                        {isLoaded ? t('workspace.import.problems.loaded.title', sTotal) : t('workspace.import.problems.title', sTotal)}
                    </CardTitle>
                }
                actions={
                    <button type="button" className={styles.link} disabled={sPending} onClick={() => void save()} data-testid="import-problems-csv">
                        {sPending ? t('workspace.import.problems.preparing.label') : t('workspace.import.problems.download.label')}
                    </button>
                }
            >
                <div className={styles.wide}>
                    <Screen.Table columns={columnsOf(t)} rows={problems} rowKey={(aProblem) => String(problems.indexOf(aProblem))} />
                </div>
            </Screen.Card>
        </div>
    );
};
