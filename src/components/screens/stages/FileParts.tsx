import { useTranslation } from 'react-i18next';
import { LuCloudUpload, LuCodeXml, LuFileText, LuMicroscope, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { isLocalTime, stageFileQuery, type StageColumn } from '@/api/repository/stages';
import { Button, Screen } from '@/design-system/components';
import { ServerWords } from '../shared/ServerWords';
import { useOpenEditor } from '../shared/useOpenInTool';
import { Waiting } from '../shared/Waiting';
import catalog from '../catalog/Catalog.module.scss';
import type { KnownFile } from './FileGate';
import { queryName, typeText } from './stageModel';
import { useFileActions } from './useFileActions';
import { isZeroFile, type FileRows } from './useFileRows';
import styles from './Stages.module.scss';

// What the Stages screen and a file in the Data explorer (#1610) show alike.

export interface FileButtonsProps {
    file: KnownFile;
    /** The file could not be read, or not yet. */
    disabled: boolean;
    /** The query to open, in place of the file's first rows. */
    sql?: string;
    /** Loading it is what the screen is for. */
    isMain?: boolean;
}
export const FileButtons = ({ file, disabled, sql, isMain }: FileButtonsProps) => {
    const { t } = useTranslation();
    const openEditor = useOpenEditor();
    const { addToStudio, load } = useFileActions();
    // the Stages screen's buttons keep their words: they go under the title instead
    const button = isMain ? catalog.button : `${catalog.button} ${catalog.shrinks}`;
    return (
        <>
            <Button
                variant="secondary"
                size="sm"
                className={catalog.button}
                icon={<LuCodeXml size={15} />}
                aria-label={t('workspace.stages.open-sql.label')}
                title={t('workspace.stages.open-sql.label')}
                disabled={disabled}
                onClick={() => openEditor('sql', { name: queryName(file.path), code: sql ?? stageFileQuery(file) })}
                data-testid="stage-file-sql"
            >
                <span>{t('workspace.stages.open-sql.label')}</span>
            </Button>
            <Button
                variant="secondary"
                size="sm"
                className={button}
                icon={<LuMicroscope size={15} />}
                aria-label={t('workspace.stages.add-studio.label')}
                title={t('workspace.stages.add-studio.label')}
                disabled={disabled}
                onClick={() => addToStudio(file)}
                data-testid="stage-file-studio"
            >
                <span>{t('workspace.stages.add-studio.label')}</span>
            </Button>
            <Button
                variant={isMain ? 'primary' : 'secondary'}
                size="sm"
                className={isMain ? `${button} ${catalog.filled} ${styles.main}` : button}
                icon={<LuCloudUpload size={15} />}
                aria-label={t('workspace.stages.load.label')}
                title={t('workspace.stages.load.label')}
                disabled={disabled}
                onClick={() => load(file)}
                data-testid="stage-file-import"
            >
                <span>{t('workspace.stages.load.label')}</span>
            </Button>
        </>
    );
};

/** What each column is read as, and what it is used for here. */
export const FileColumns = ({ columns, uses }: { columns: readonly StageColumn[]; uses?: Readonly<Record<string, string>> }) => {
    const { t } = useTranslation();
    return (
        <div className={catalog.flatTable} data-testid="stage-file-columns">
            <Screen.Table
                columns={[
                    { key: 'name', label: t('workspace.stages.columns.name.label') },
                    {
                        key: 'type',
                        label: t('workspace.stages.columns.type.label'),
                        render: (aColumn) => (
                            <>
                                {typeText(aColumn)}
                                {isLocalTime(aColumn) ? <span className={styles.stored}>{t('workspace.stages.columns.local.label')}</span> : null}
                            </>
                        ),
                    },
                    ...(uses
                        ? [
                              {
                                  key: 'use',
                                  label: t('workspace.stages.columns.use.label'),
                                  render: ({ name }: StageColumn) => uses[name] ?? <span className={catalog.quiet}>–</span>,
                              },
                          ]
                        : []),
                ]}
                rows={columns}
                rowKey={({ name }) => name}
            />
        </div>
    );
};

/** Why the file's rows are not here. */
export const FileUnread = ({ file, rows }: { file: KnownFile; rows: FileRows }) => {
    const { t } = useTranslation();
    if (isZeroFile(file))
        return (
            <Screen.State variant="empty" icon={<LuFileText size={22} />} title={t('workspace.stages.file.zero.title')}>
                {t('workspace.stages.file.zero.body')}
            </Screen.State>
        );
    return rows.error ? (
        <Screen.State
            variant="error"
            icon={<LuTriangleAlert size={22} />}
            title={t('workspace.stages.file.read.error')}
            actions={<Button icon={<LuRefreshCw size={15} />} onClick={rows.reload}>{t('new-board.try-again.label')}</Button>}
        >
            {rows.reason ? t('workspace.stages.file.refused.hint', { format: file.format }) : t('workspace.stages.no-answer.hint')}
            <ServerWords>{rows.reason}</ServerWords>
        </Screen.State>
    ) : (
        <Waiting label={t('workspace.stages.file.reading.message')} className={styles.reading} />
    );
};
