import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuArrowRight, LuRefreshCw } from 'react-icons/lu';
import { MdOutlineKeyboardArrowDown } from 'react-icons/md';
import { CodeView } from '@/components/monaco/CodeView';
import type { CatalogTable } from '@/api/repository/catalog';
import { getCurrentDatabaseName } from '@/api/repository/currentDatabase';
import { Checkbox, Combobox, Input, Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { getUserName } from '@/utils';
import { convert, type SourceColumn, type TargetColumn } from './convert';
import {
    goToStep,
    loadColumns,
    mapColumn,
    mappingError,
    newTableNameError,
    newTableSql,
    pickTable,
    resetColumns,
    retryTables,
    setIsNew,
    setKind,
    setNewTable,
    shownTime,
    targetColumns,
    timeOf,
    type ImportState,
} from './importStore';
import { hasKey, NEW_TABLE_KINDS, roleOptions, tableColumns, typeOptions, withRole, type ColumnRole, type NewColumn, type NewTableKind } from './newTable';
import { Action, CardTitle, Pick, Segments, StepFoot } from './parts';
import { rowsText, say } from './text';
import styles from './Import.module.scss';

const keyOf = ({ database, user, name }: CatalogTable) => JSON.stringify([database, user, name]);

/** The table the rows go into, on one line with its name. */
const Target = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { isNew, tables, table, newTable } = state;
    const sIsOwn = ({ database, user }: CatalogTable) => database === getCurrentDatabaseName() && user === String(getUserName()).toUpperCase();
    const sNameError = newTable.name ? newTableNameError(state) : undefined;
    const sHasTables = tables.list.length > 0;
    return (
        <div className={styles.target}>
            <h3>{t('workspace.import.table.into.title')}</h3>
            <Segments
                label={t('workspace.import.table.title')}
                options={[
                    { value: 'existing', label: t('workspace.import.table.existing.label') },
                    { value: 'new', label: t('workspace.import.table.new.label') },
                ]}
                value={isNew ? 'new' : 'existing'}
                onChange={(aValue) => setIsNew(aValue === 'new')}
                testId="import-table"
            />
            {isNew ? (
                <>
                    <div className={`${styles.input} ${styles.tableName}`}>
                        <Input
                            fullWidth
                            autoFocus
                            aria-label={t('workspace.import.table.name.label')}
                            placeholder={t('workspace.import.table.name.label')}
                            aria-invalid={!!sNameError}
                            value={newTable.name}
                            onChange={(aEvent) => setNewTable({ name: aEvent.target.value })}
                            data-testid="import-new-name"
                        />
                    </div>
                    <Pick
                        className={styles.tableKind}
                        options={NEW_TABLE_KINDS.map(({ value }) => ({ value, label: value }))}
                        value={newTable.kind}
                        onChange={(aValue) => setKind(aValue as NewTableKind)}
                        data-testid="import-new-kind"
                    />
                    {sNameError ? (
                        <span className={styles.failed} role="alert">
                            {say(sNameError, t)}
                        </span>
                    ) : (
                        <span className={styles.quiet}>{NEW_TABLE_KINDS.find(({ value }) => value === newTable.kind)!.note(t)}</span>
                    )}
                </>
            ) : tables.status === 'error' ? (
                <span className={styles.failed} role="alert">
                    {t('workspace.import.table.load.error', { reason: say(tables.reason, t) })}{' '}
                    <button type="button" className={styles.link} onClick={retryTables} data-testid="import-tables-retry">
                        {t('new-board.try-again.label')}
                    </button>
                </span>
            ) : (
                <>
                    <Combobox.Root
                        className={`${styles.combo} ${styles.table}`}
                        options={tables.list.map((aTable) => ({
                            value: keyOf(aTable),
                            label: `${aTable.name} (${aTable.kind})`,
                            description: sIsOwn(aTable) ? undefined : `${aTable.database}.${aTable.user}`,
                        }))}
                        value={table ? keyOf(table) : ''}
                        placeholder={tables.status === 'ok' ? t('workspace.import.table.pick.placeholder') : t('workspace.import.table.reading.placeholder')}
                        disabled={!sHasTables}
                        onChange={(aValue) => {
                            const sTable = tables.list.find((aTable) => keyOf(aTable) === aValue);
                            if (sTable && aValue !== (table && keyOf(table))) void pickTable(sTable);
                        }}
                    >
                        <Combobox.Input data-testid="import-table-pick" />
                        <Combobox.Trigger icon={<MdOutlineKeyboardArrowDown size={16} />} />
                        <Combobox.Dropdown width="auto">
                            <Combobox.List />
                        </Combobox.Dropdown>
                    </Combobox.Root>
                    {tables.status === 'ok' && !sHasTables ? <span className={styles.quiet}>{t('workspace.import.table.empty.message')}</span> : null}
                </>
            )}
        </div>
    );
};

const Reset = () => {
    const { t } = useTranslation();
    return (
        <button type="button" className={styles.link} onClick={resetColumns} data-testid="import-reset">
            {t('workspace.import.reset.label')}
        </button>
    );
};

/** The value as the table will hold it, its time in this browser's zone. */
const SavedValue = ({ source, target, state }: { source: SourceColumn; target?: TargetColumn; state: ImportState }) => {
    const { t } = useTranslation();
    if (!target) return <span className={styles.quiet}>–</span>;
    if (!source.sample) return <span className={styles.quiet}>NULL</span>;
    const sSaved = convert(source.sample, target, timeOf(state, state.columns.indexOf(source)));
    if ('reason' in sSaved) return <span className={styles.failed}>{say(sSaved.reason, t)}</span>;
    const sText = target.type === 'DATETIME' ? shownTime(sSaved.value!).text : sSaved.value;
    return <span title={sText ?? undefined}>{sText}</span>;
};

/** What the table uses a column for, by the name the catalog gives it: in the words of a new table's roles. */
const roleText = (aRole: string, t: TFunction) => {
    const sRole = aRole.toLowerCase();
    if (sRole === 'tag name') return t('workspace.import.role.tag.label');
    if (sRole === 'base time') return t('workspace.import.role.time.label');
    if (sRole === 'base distance') return t('workspace.import.role.distance.label');
    if (sRole === 'summarized') return t('workspace.import.role.value.label');
    if (sRole === 'pk') return t('workspace.import.role.key.label');
    if (sRole === 'meta (lsl)') return t('db-column-flag.meta-lsl.label');
    if (sRole === 'meta (usl)') return t('db-column-flag.meta-usl.label');
    return sRole === 'meta' ? t('db-column-flag.meta.label') : sRole;
};

/** An existing table: which of its columns each column of the file goes to. */
const MappingCard = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { columns, mapping, schema } = state;
    const sTargets = targetColumns(schema!);
    const sLoad = loadColumns(state);
    const sOptions = [
        { value: '', label: t('workspace.import.columns.skip.label') },
        ...sTargets.map(({ name, role }) => ({ value: name, label: role ? `${name} (${roleText(role, t)})` : name })),
    ];
    return (
        <div className={styles.part}>
            <Screen.Card
                flush
                title={<CardTitle note={t('workspace.import.columns.mapping.hint')}>{t('workspace.import.step.columns.label')}</CardTitle>}
                actions={<Reset />}
            >
                <div className={styles.wide}>
                    <table className={`${styles.mapping} ${styles.matched}`} data-testid="import-mapping">
                        <thead>
                            <tr>
                                <th>{t('workspace.import.columns.file-column.label')}</th>
                                <th>{t('workspace.import.columns.file-value.label')}</th>
                                <th aria-hidden />
                                <th>{t('workspace.import.columns.table-column.label')}</th>
                                <th>{t('workspace.import.columns.saved-value.label', { zone: shownTime('0').zone })}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {columns.map((aSource, i) => (
                                <tr key={aSource.name} className={mapping[i] ? undefined : styles.off}>
                                    <td className={styles.source} title={aSource.name}>
                                        {aSource.name}
                                    </td>
                                    <td className={styles.sample} title={aSource.sample}>
                                        {aSource.sample || '–'}
                                    </td>
                                    <td className={styles.arrow}>
                                        <LuArrowRight size={16} aria-hidden />
                                    </td>
                                    <td>
                                        <div className={styles.pair}>
                                            <Pick
                                                className={styles.column}
                                                options={sOptions}
                                                value={mapping[i]}
                                                onChange={(aValue) => {
                                                    const sHad = mapColumn(i, aValue);
                                                    if (sHad)
                                                        showTranslatedToast(
                                                            Toast.info,
                                                            (aT) => aT('workspace.import.columns.moved.message', { column: sHad, target: aValue }),
                                                            { id: 'import-mapping' },
                                                        );
                                                }}
                                                data-testid={`import-map-${aSource.name}`}
                                            />
                                            <small>{sTargets.find(({ name }) => name === mapping[i])?.type}</small>
                                        </div>
                                    </td>
                                    <td>
                                        <SavedValue source={aSource} target={sLoad.find(({ source }) => source === i)} state={state} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Screen.Card>
        </div>
    );
};

const NewColumnRow = ({ state, column, order }: { state: ImportState; column: NewColumn; order: number }) => {
    const { t } = useTranslation();
    const { newTable, columns } = state;
    const { name: sSource, sample } = columns[column.source];
    const sIsSaved = column.role !== 'skip';
    const change = (aChange: Partial<NewColumn>) =>
        setNewTable({ columns: newTable.columns.map((aColumn) => (aColumn.source === column.source ? { ...aColumn, ...aChange } : aColumn)) });
    const size = (aLabel: string, aField: 'size' | 'scale') => (
        <div className={`${styles.input} ${styles.size}`}>
            <Input
                fullWidth
                inputMode="numeric"
                aria-label={aLabel}
                value={String(column[aField])}
                onChange={(aEvent) => change({ [aField]: Number(aEvent.target.value.replace(/\D/g, '').slice(0, 5)) })}
                data-testid={`import-new-${aField}-${sSource}`}
            />
        </div>
    );
    return (
        <tr className={sIsSaved ? undefined : styles.off}>
            <td className={styles.number}>{sIsSaved ? order : '–'}</td>
            <td className={styles.source} title={sSource}>
                {sSource}
            </td>
            <td className={styles.sample} title={sample}>
                {sample || '–'}
            </td>
            <td className={styles.arrow}>
                <LuArrowRight size={16} aria-hidden />
            </td>
            <td>
                {sIsSaved ? (
                    <div className={`${styles.input} ${styles.name}`}>
                        <Input
                            fullWidth
                            aria-label={t('workspace.import.columns.name.aria-label', { column: sSource })}
                            value={column.name}
                            onChange={(aEvent) => change({ name: aEvent.target.value })}
                            data-testid={`import-new-column-${sSource}`}
                        />
                    </div>
                ) : (
                    '–'
                )}
            </td>
            <td>
                <Pick
                    className={styles.role}
                    options={roleOptions(newTable, t)}
                    value={column.role}
                    onChange={(aValue) => setNewTable(withRole(newTable, column.source, aValue as ColumnRole))}
                    data-testid={`import-new-role-${sSource}`}
                />
            </td>
            <td>
                {sIsSaved ? (
                    <div className={styles.pair}>
                        <Pick
                            className={styles.type}
                            options={typeOptions(newTable.kind, column.role)}
                            value={column.type}
                            onChange={(type) => change({ type, size: type === 'DECIMAL' ? 20 : column.type === 'DECIMAL' ? 100 : column.size })}
                            data-testid={`import-new-type-${sSource}`}
                        />
                        {column.type === 'VARCHAR' ? size(t('workspace.import.columns.size.aria-label', { column: column.name }), 'size') : null}
                        {column.type === 'DECIMAL' ? (
                            <>
                                {size(t('workspace.import.columns.digits.aria-label', { column: column.name }), 'size')}
                                {size(t('workspace.import.columns.scale.aria-label', { column: column.name }), 'scale')}
                            </>
                        ) : null}
                    </div>
                ) : (
                    '–'
                )}
            </td>
        </tr>
    );
};

/** A new table: what each column of the file is saved as, and the statement that makes it. */
const NewTableCards = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { newTable } = state;
    const sOrder = tableColumns(newTable);
    const orderOf = (aSource: number) => sOrder.findIndex(({ source }) => source === aSource) + 1;
    const setFixed = (aIsOn: boolean, aRole: ColumnRole, aChange: Parameters<typeof setNewTable>[0]) =>
        setNewTable({
            ...aChange,
            columns: aIsOn ? newTable.columns.map((aColumn) => (aColumn.role === aRole ? { ...aColumn, role: 'data' } : aColumn)) : newTable.columns,
        });
    return (
        <>
            <div className={styles.part}>
                <Screen.Card
                    flush
                    title={<CardTitle note={t('workspace.import.columns.new.hint')}>{t('workspace.import.columns.title')}</CardTitle>}
                    actions={
                        <div className={styles.choices}>
                            {newTable.kind === 'TAG' ? (
                                <Checkbox
                                    label={t('workspace.import.columns.fixed-tag.label')}
                                    checked={newTable.tagName !== null}
                                    onChange={(aEvent) => setFixed(aEvent.target.checked, 'tag', { tagName: aEvent.target.checked ? '' : null })}
                                    data-testid="import-tag-fixed"
                                />
                            ) : null}
                            {hasKey(newTable.kind) ? (
                                <Checkbox
                                    label={t('workspace.import.columns.auto-id.label')}
                                    checked={newTable.autoId}
                                    onChange={(aEvent) => setFixed(aEvent.target.checked, 'key', { autoId: aEvent.target.checked })}
                                    data-testid="import-auto-id"
                                />
                            ) : null}
                            <Reset />
                        </div>
                    }
                >
                    <div className={styles.wide}>
                        <table className={`${styles.mapping} ${styles.newColumns}`} data-testid="import-new-columns">
                            <thead>
                                <tr>
                                    <th className={styles.number}>{t('workspace.import.columns.order.label')}</th>
                                    <th>{t('workspace.import.columns.file-column.label')}</th>
                                    <th>{t('workspace.import.columns.file-value.label')}</th>
                                    <th aria-hidden />
                                    <th>{t('workspace.import.columns.name.label')}</th>
                                    <th>{t('workspace.import.columns.role.label')}</th>
                                    <th>{t('workspace.import.columns.type.label')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {newTable.autoId ? (
                                    <tr>
                                        <td className={styles.number}>1</td>
                                        <td colSpan={3} className={styles.sample}>
                                            {t('workspace.import.columns.auto-id.hint')}
                                        </td>
                                        <td>{sOrder[0].name}</td>
                                        <td>{t('workspace.import.role.key.label')}</td>
                                        <td>{'LONG'}</td>
                                    </tr>
                                ) : null}
                                {newTable.tagName !== null ? (
                                    <tr>
                                        <td className={styles.number}>1</td>
                                        <td colSpan={3}>
                                            <div className={`${styles.input} ${styles.fixed}`}>
                                                <Input
                                                    fullWidth
                                                    autoFocus
                                                    aria-label={t('workspace.import.columns.fixed-tag.placeholder')}
                                                    placeholder={t('workspace.import.columns.fixed-tag.placeholder')}
                                                    value={newTable.tagName}
                                                    onChange={(aEvent) => setNewTable({ tagName: aEvent.target.value })}
                                                    data-testid="import-tag-name"
                                                />
                                            </div>
                                        </td>
                                        <td>{sOrder[0].name}</td>
                                        <td>{t('workspace.import.role.tag.label')}</td>
                                        <td>{`VARCHAR(${sOrder[0].size})`}</td>
                                    </tr>
                                ) : null}
                                {newTable.columns.map((aColumn) => (
                                    <NewColumnRow key={aColumn.source} state={state} column={aColumn} order={orderOf(aColumn.source)} />
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Screen.Card>
            </div>
            <div className={`${styles.part} ${styles.natural}`}>
                <Screen.Card flush title={<CardTitle note={t('workspace.import.columns.sql.hint')}>{t('workspace.import.columns.sql.title')}</CardTitle>}>
                    <div className={styles.code}>
                        <CodeView language="sql" text={newTableSql(newTable)} data-testid="import-sql" />
                    </div>
                </Screen.Card>
            </div>
        </>
    );
};

/** The second step (#1610): the table, and which column each value goes to. */
export const ColumnsStep = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { isNew, table, schema, schemaError, files, newTable } = state;
    const sError = mappingError(state);
    const sNameError = isNew ? newTableNameError(state) : undefined;
    const sIsReady = isNew ? !sError && !sNameError : !!schema && !sError;
    const sRows = files.reduce((aSum, { rows }) => aSum + rows, 0);
    return (
        <>
            <Screen.Body>
                <div className={styles.cards}>
                    <Target state={state} />
                    {isNew ? (
                        <NewTableCards state={state} />
                    ) : schema ? (
                        <MappingCard state={state} />
                    ) : schemaError && table ? (
                        <Screen.State
                            variant="error"
                            title={t('workspace.import.columns.load.error', { table: table.name })}
                            actions={
                                <Action icon={<LuRefreshCw size={15} />} onClick={() => void pickTable(table)} data-testid="import-columns-retry">
                                    {t('new-board.try-again.label')}
                                </Action>
                            }
                        >
                            {say(schemaError, t)}
                        </Screen.State>
                    ) : null}
                </div>
            </Screen.Body>
            <StepFoot
                message={
                    sError && (schema || (isNew && newTable.name)) ? (
                        <span className={styles.failed}>{say(sError, t)}</span>
                    ) : sNameError ? (
                        newTable.name ? (
                            t('workspace.import.columns.rename.message')
                        ) : (
                            say(sNameError, t)
                        )
                    ) : !isNew && !table ? (
                        t('workspace.import.columns.pick.message')
                    ) : !isNew && schemaError ? (
                        t('workspace.import.checking.failed.message')
                    ) : (
                        t('workspace.import.columns.next.message', { rows: rowsText(sRows, t) })
                    )
                }
            >
                <Action onClick={() => goToStep(0)} data-testid="import-back">
                    {t('workspace.import.back.label')}
                </Action>
                <Action primary disabled={!sIsReady} onClick={() => goToStep(2)} data-testid="import-next">
                    {t('workspace.import.check.label')}
                </Action>
            </StepFoot>
        </>
    );
};
