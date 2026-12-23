import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import { listCatalogTables, listTags, readExtent, readSchema, valueColumns, type CatalogRange, type CatalogTable } from '@/api/repository/catalog';
import { Dropdown, Modal } from '@/design-system/components';
import icons from '@/utils/icons';
import { formatRange, MAX_TAGS, PRESETS, periodRange, type Preset } from '../catalog/catalogModel';

import { useRead } from '../catalog/useRead';
import { AddTag } from './AddTag';
import { TOOL_LABELS, type OpenTool } from './openInTool';
import { useOpenInTool } from './useOpenInTool';
import dialog from './Dialog.module.scss';
import styles from './OpenInTool.module.scss';

export interface OpenInToolSource {
    database: string;
    user: string;
    table: string;
    /** From the SQL editor: texts of the statement, of which those that are tags are taken. */
    tags: readonly string[];
    value?: string;
    /** On the table's axis: epoch ms, or a distance. */
    from?: number;
    to?: number;
    /** No period could be told from the SQL it comes from: it is set to the last hour, and says so. */
    noPeriod?: boolean;
}

export interface OpenInToolModalProps {
    isOpen: boolean;
    onClose: () => void;
    source: OpenInToolSource;
    /** Where it is asked from: that tool is left out. */
    from: 'catalog' | 'sql';
}

/** The keys of the periods' names. */
const PRESET_LABELS: Readonly<Record<Preset, string>> = {
    '1h': 'workspace.shared.open-in.last-1h.label',
    '6h': 'workspace.shared.open-in.last-6h.label',
    '24h': 'workspace.shared.open-in.last-24h.label',
    '7d': 'workspace.shared.open-in.last-7d.label',
};
const TOOLS: readonly OpenTool[] = ['sql', 'taz', 'wrk', 'dsh'];

export const OpenInToolModal = (aProps: OpenInToolModalProps) => (aProps.isOpen ? <OpenInTool {...aProps} /> : null);

/** The table, tags, value and period to open in another tool, to look over and change first (#1610). */
const OpenInTool = ({ onClose, source, from }: OpenInToolModalProps) => {
    const { t } = useTranslation();
    const openInTool = useOpenInTool();
    const sTools = TOOLS.filter((aTool) => aTool !== from);
    const [sTool, setTool] = useState<OpenTool>(from === 'sql' ? 'taz' : 'sql');
    const sTables = useRead('tables', async () => (await listCatalogTables()).filter(({ kind, readable }) => kind === 'TAG' && readable));
    const [sTableId, setTableId] = useState('');
    const sTable = sTables.data?.find((aTable) =>
        sTableId ? tableKey(aTable) === sTableId : aTable.database === source.database && aTable.user === source.user && aTable.name === source.table,
    );
    const sIsSource = !sTableId || sTableId === tableKey({ database: source.database, user: source.user, name: source.table });

    const sAbout = useRead(sTable ? tableKey(sTable) : null, async () => {
        const schema = await readSchema(sTable!);
        const [extent, sListed, sNamed] = await Promise.all([
            readExtent(sTable!, schema.axis),
            listTags(sTable!, schema),
            from === 'sql' && sIsSource && source.tags.length ? listTags(sTable!, schema, '', source.tags) : [],
        ]);
        const sIsNamed = new Set(sNamed.map(({ name }) => name));
        return { table: sTable!, schema, extent, named: [...sIsNamed], tags: [...sNamed, ...sListed.filter(({ name }) => !sIsNamed.has(name))] };
    });
    // while another table's is read, the last one's does not stand in for it
    const sKnown = sAbout.data && sTable && tableKey(sAbout.data.table) === tableKey(sTable) ? sAbout.data : undefined;
    const sValues = sKnown ? valueColumns(sKnown.schema) : [];
    const sKept: CatalogRange | undefined = sIsSource && source.from !== undefined && source.to !== undefined ? [source.from, source.to] : undefined;

    const [sTags, setTags] = useState<readonly string[]>(from === 'sql' ? [] : source.tags.slice(0, MAX_TAGS));
    const [sValue, setValue] = useState(source.value ?? '');
    const [sPeriod, setPeriod] = useState<'kept' | 'all' | Preset>(source.from === undefined ? '1h' : 'kept');
    // another table has its own tags
    useEffect(() => {
        if (sKnown && !sIsSource) setTags(sKnown.tags.slice(0, 1).map(({ name }) => name));
        else if (sKnown && from === 'sql') setTags((sKnown.named.length ? sKnown.named : sKnown.tags.map(({ name }) => name)).slice(0, MAX_TAGS));
        else if (sKnown) setTags(source.tags.slice(0, MAX_TAGS));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sKnown]);

    const sIsDistance = sKnown?.schema.axis?.kind === 'distance';
    const sPeriodNow = sPeriod === 'kept' && !sKept ? (sIsDistance ? 'all' : '1h') : sIsDistance && sPeriod !== 'kept' ? 'all' : sPeriod;
    const sPeriods = [
        ...(sKept && sKnown?.schema.axis ? [{ value: 'kept', label: formatRange(sKnown.schema.axis.kind, sKept) }] : []),
        ...(sIsDistance
            ? [{ value: 'all', label: t('workspace.shared.open-in.whole-range.label') }]
            : PRESETS.map(({ value }) => ({ value: value as string, label: t(PRESET_LABELS[value]) }))),
    ];
    const sValueNow = sValues.some(({ name }) => name === sValue) ? sValue : (sValues[0]?.name ?? '');
    const sRange = sPeriodNow === 'kept' ? sKept : periodRange(sPeriodNow, sKnown?.extent.range);
    const sError =
        sTables.error ?? sAbout.error ?? (sTables.data && !sTable ? t('workspace.shared.open-in.not-readable.error', { table: source.table }) : undefined);
    const canOpen = !!sKnown && !!sTags.length && !!sValueNow && !!sRange;

    const handleOpen = () => {
        openInTool(sTool, {
            table: sKnown!.table,
            schema: sKnown!.schema,
            tags: sTags,
            value: sValueNow,
            range: sRange!,
            known: sTags.map((aTag) => sKnown!.tags.find(({ name }) => name === aTag)),
        });
        onClose();
    };
    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${dialog.typeface}`} data-testid="open-in-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.shared.open-in.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={styles.tools} role="group" aria-label={t('workspace.shared.open-in.tool.aria-label')}>
                    {sTools.map((aTool) => (
                        <button key={aTool} type="button" aria-pressed={sTool === aTool} onClick={() => setTool(aTool)} data-testid={`open-in-${aTool}`}>
                            {icons(aTool)}
                            <span>{t(TOOL_LABELS[aTool])}</span>
                        </button>
                    ))}
                </div>
                <div className={styles.fields}>
                    <span>{t('series-editor.table.label')}</span>
                    <Picker
                        label={t('series-editor.table.label')}
                        options={(sTables.data ?? []).map((aTable) => ({ value: tableKey(aTable), label: tableLabel(aTable, sTables.data!) }))}
                        value={sTable ? tableKey(sTable) : ''}
                        onChange={setTableId}
                        testId="open-in-table"
                    />
                    <span>{t('hierarchy-ui.tags-tab.label')}</span>
                    <div className={styles.tags} data-testid="open-in-tags">
                        {sTags.map((aTag) => (
                            <span key={aTag} className={styles.chip}>
                                <span title={aTag}>{aTag}</span>
                                {sTags.length > 1 ? (
                                    <button
                                        type="button"
                                        aria-label={t('workspace.shared.open-in.remove.aria-label', { name: aTag })}
                                        onClick={() => setTags(sTags.filter((aPicked) => aPicked !== aTag))}
                                    >
                                        <LuX size={13} />
                                    </button>
                                ) : null}
                            </span>
                        ))}
                        {sTags.length < MAX_TAGS && sKnown ? (
                            <AddTag
                                table={sKnown.table}
                                schema={sKnown.schema}
                                tags={sKnown.tags}
                                picked={sTags}
                                onPick={(aTag) => setTags([...sTags, aTag])}
                            />
                        ) : null}
                    </div>
                    <span>{t('series-editor.value.label')}</span>
                    <Picker
                        label={t('series-editor.value.label')}
                        options={sValues.map(({ name }) => ({ value: name, label: name }))}
                        value={sValueNow}
                        onChange={setValue}
                        testId="open-in-value"
                    />
                    <span>{t(sIsDistance ? 'range-editor.title.label' : 'workspace.shared.open-in.period.label')}</span>
                    <Picker
                        label={t('workspace.shared.open-in.period.label')}
                        options={sPeriods}
                        value={sPeriodNow}
                        onChange={(aPeriod) => setPeriod(aPeriod as typeof sPeriod)}
                        testId="open-in-period"
                    />
                </div>
                {sError ? (
                    <p className={styles.problem} role="alert">
                        {sError}
                    </p>
                ) : source.noPeriod && sIsSource ? (
                    <p className={styles.note}>{t('workspace.shared.open-in.no-period.hint')}</p>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm disabled={!canOpen} onClick={handleOpen} data-testid="open-in-confirm">
                    {t('new-board.open.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};

const tableKey = ({ database, user, name }: Pick<CatalogTable, 'database' | 'user' | 'name'>) => JSON.stringify([database, user, name]);
/** The name alone, unless another user or database has one too. */
const tableLabel = (aTable: CatalogTable, aTables: readonly CatalogTable[]) =>
    aTables.filter(({ name }) => name === aTable.name).length > 1 ? `${aTable.database}.${aTable.user}.${aTable.name}` : aTable.name;

interface PickerProps {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    onChange: (aValue: string) => void;
    testId: string;
}
const Picker = ({ label, options, value, onChange, testId }: PickerProps) => (
    <Dropdown.Root fullWidth options={options} value={value} onChange={onChange}>
        <Dropdown.Trigger aria-label={label} data-testid={testId} />
        <Dropdown.Menu>
            <Dropdown.List />
        </Dropdown.Menu>
    </Dropdown.Root>
);
