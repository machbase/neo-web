import { forwardRef, useImperativeHandle, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis, LuHistory } from 'react-icons/lu';
import { FaStop } from 'react-icons/fa';
import { MdOutlineKeyboardArrowDown } from 'react-icons/md';
import { Checkmark, Play, Save, SaveAs } from '@/assets/icons/Icon';
import { IANA_TIMEZONES } from '@/assets/ts/timezones';
import { TargetDatabaseChip } from '@/components/database/targetDatabase';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { Button, Combobox, Dropdown, Menu } from '@/design-system/components';
import type { TabTargetDatabaseValue } from '@/features/tabs/runtime';
import { count } from './sqlResult';
import { ROW_LIMITS, type SqlRuns } from './useSqlRuns';
import styles from './Sql.module.scss';

export interface CursorHandle {
    show: (aPosition: { lineNumber: number; column: number }) => void;
}

/** Where the cursor is. It holds its own state: every key press moves it, and the editor and the results must not be drawn again for that. */
const Cursor = forwardRef<CursorHandle>((_, aRef) => {
    const [sAt, setAt] = useState({ lineNumber: 1, column: 1 });
    useImperativeHandle(aRef, () => ({ show: setAt }), []);
    const { t } = useTranslation();
    return <span className={styles.cursor}>{t('workspace.sql.cursor.label', { line: sAt.lineNumber, column: sAt.column })}</span>;
});
Cursor.displayName = 'Cursor';

export interface SqlToolbarProps {
    tabId: string;
    name: string;
    runs: SqlRuns;
    database: TabTargetDatabaseValue;
    onDatabase: (aDatabase: string | null) => void;
    cursorRef: React.Ref<CursorHandle>;
    /** Saved, and not changed since. */
    isSaved: boolean;
    onSave: () => void;
    onSaveAs: () => void;
    onHistory: () => void;
    onTimeZone: () => void;
}

export const SqlToolbar = ({ tabId, name, runs, database, onDatabase, cursorRef, isSaved, onSave, onSaveAs, onHistory, onTimeZone }: SqlToolbarProps) => {
    const { t } = useTranslation();
    const { databases, targetDatabase, sessionDatabase } = database;
    // Only where there is a choice to make: an empty catalogue is every pre-v8.7 server.
    const sHasDatabases = databases.length > 1;
    const sDatabase = targetDatabase ?? sessionDatabase;
    const setZone = (timeZone: string) => runs.changeTime({ ...runs.time, timeZone });
    const check = (aIsOn: boolean) => (aIsOn ? <Checkmark size={14} /> : null);
    return (
        <header className={styles.toolbar}>
            <h2 title={name}>{name}</h2>
            <DocumentVersion tabId={tabId} />
            <i className={styles.rule} />
            {/* the one button that starts and stops a run */}
            <Button
                size="sm"
                variant="primary"
                className={styles.button}
                icon={runs.running ? <FaStop size={12} /> : <Play size={14} />}
                title={runs.running ? undefined : 'Ctrl+Enter'}
                onClick={() => (runs.running ? runs.stop() : void runs.run())}
                data-testid="sql-run"
            >
                {runs.running ? t('app-card.stop.label') : t('workspace.sql.run-statement.label')}
            </Button>
            <Button
                size="sm"
                variant="secondary"
                className={`${styles.button} ${styles.outline}`}
                disabled={!!runs.running}
                onClick={() => void runs.run(true)}
                data-testid="sql-run-all"
            >
                {t('workspace.sql.run-all.label')}
            </Button>
            <div className={styles.settings}>
                <i className={styles.rule} />
                {sHasDatabases ? (
                    <label>
                        {t('workspace.sql.database.label')}
                        <TargetDatabaseChip
                            sessionDatabase={sessionDatabase}
                            databases={databases}
                            value={targetDatabase}
                            onChange={onDatabase}
                            onOpen={database.reload}
                        />
                    </label>
                ) : null}
                <label>
                    {t('workspace.sql.row-limit.label')}
                    <Dropdown.Root
                        className={styles.limit}
                        options={ROW_LIMITS.map((aLimit) => ({ value: String(aLimit), label: count(aLimit) }))}
                        value={String(runs.limit)}
                        onChange={(aValue) => runs.setLimit(Number(aValue))}
                    >
                        <Dropdown.Trigger data-testid="sql-row-limit" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                </label>
                <label>
                    {t('timezone.zone.label')}
                    <Combobox.Root className={styles.zone} options={IANA_TIMEZONES} value={runs.time.timeZone} onChange={(aValue) => aValue && setZone(aValue)}>
                        <Combobox.Input data-testid="sql-time-zone" />
                        <Combobox.Trigger icon={<MdOutlineKeyboardArrowDown size={16} />} />
                        <Combobox.Dropdown width="auto">
                            <Combobox.List emptyMessage={t('workspace.sql.zone-no-match.message')} />
                        </Combobox.Dropdown>
                    </Combobox.Root>
                </label>
            </div>
            <span className={styles.space} />
            <Cursor ref={cursorRef} />
            <Button
                size="icon"
                variant="ghost"
                className={`${styles.square} ${styles.wide}`}
                isToolTip
                toolTipContent={t('workspace.history.title')}
                aria-label={t('workspace.history.title')}
                icon={<LuHistory size={16} />}
                onClick={onHistory}
                data-testid="sql-history"
            />
            <div className={styles.narrow}>
                <Menu.Root>
                    <Menu.Trigger>
                        {(aIsOpen) => (
                            <Button
                                size="icon"
                                variant="ghost"
                                className={styles.square}
                                aria-label={t('panel-header.more.label')}
                                title={t('panel-header.more.label')}
                                aria-haspopup="menu"
                                aria-expanded={aIsOpen}
                                icon={<LuEllipsis size={16} />}
                                data-testid="sql-more"
                            />
                        )}
                    </Menu.Trigger>
                    <Menu.Content align="right" keyboard className={styles.menu}>
                        {sHasDatabases ? (
                            <>
                                <h4>{t('workspace.sql.database.label')}</h4>
                                {databases.map(({ name: aName }) => (
                                    <Menu.Item
                                        key={aName}
                                        aria-pressed={aName === sDatabase}
                                        rightIcon={check(aName === sDatabase)}
                                        onClick={() => onDatabase(aName === sessionDatabase ? null : aName)}
                                    >
                                        {aName}
                                    </Menu.Item>
                                ))}
                            </>
                        ) : null}
                        <h4>{t('workspace.sql.row-limit.label')}</h4>
                        {ROW_LIMITS.map((aLimit) => (
                            <Menu.Item
                                key={aLimit}
                                aria-pressed={aLimit === runs.limit}
                                rightIcon={check(aLimit === runs.limit)}
                                onClick={() => runs.setLimit(aLimit)}
                            >
                                {count(aLimit)}
                            </Menu.Item>
                        ))}
                        <h4>{t('timezone.zone.label')}</h4>
                        <Menu.Item onClick={onTimeZone}>{runs.time.timeZone}…</Menu.Item>
                        <hr />
                        <Menu.Item onClick={onHistory}>{t('workspace.history.title')}</Menu.Item>
                    </Menu.Content>
                </Menu.Root>
            </div>
            <Button
                size="icon"
                variant="ghost"
                className={styles.square}
                isToolTip
                toolTipContent={t('sql-ui.save-as.label')}
                data-testid="sql-save-as"
                icon={<SaveAs size={16} />}
                onClick={onSaveAs}
            />
            <Button
                size="sm"
                variant="secondary"
                className={`${styles.button} ${styles.outline}`}
                icon={<Save size={15} />}
                disabled={isSaved}
                title={isSaved ? t('workspace.sql.save-unchanged.tooltip') : undefined}
                onClick={onSave}
                data-testid="sql-save"
            >
                {t('save-dialog.save.label')}
            </Button>
        </header>
    );
};
