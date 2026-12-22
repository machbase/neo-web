import {
    useCallback,
    useEffect,
    useRef,
    useId,
    useMemo,
    useState,
    type KeyboardEvent,
    type ReactNode,
} from 'react';
import { Tooltip } from 'react-tooltip';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ArrowDown, Search } from '@/assets/icons/Icon';
import {
    Badge,
    Button,
    Combobox,
    Input,
    InputSelect,
    List,
    Pagination,
    type ComboboxOption,
} from '@/design-system/components';
import { getId } from '@/utils';
import {
    displayJsonPathLabel,
    jsonPathInputToStoredPath,
} from '@/utils/dashboardJsonValue';
import { isTagAnalyzerArrayValue, isTagAnalyzerJsonValue } from '@/utils/tagAnalyzerFields';
import { TableMetadataLocalError, tableMetadataApi } from '../../api/tableMetadataApi';
import {
    createPanelSeriesDefinition,
    getSeriesListAxisKind,
    hasMixedXAxisValueKinds,
    PANEL_TAG_LIMIT,
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
    updatePanelSeriesCalculationMode,
} from '../../seriesModel';
import {
    getPanelSeriesRollupColumn,
    getPanelSeriesRollupInfo,
    type RollupTableMap,
} from '../../api/rollupMetadata';
import {
    formatLocalizedRollupIntervalList,
    formatLocalizedRollupRangeLabel,
} from '../../format/rollupFormat';
import type { AxisKind } from '../../rangeExpression/rangeModel';
import { getErrorMessageFromValue } from '../../errorMessage';
import { useLatestAsyncRequest } from '../../hooks/useLatestAsyncRequest';
import { Field, Inline, Stack, Text } from '../../ui/Presentation';
import { SeriesCalculationModeField } from './SeriesCalculationModeField';
import {
    formatRollupOptionLabel,
    getJsonPathOptionsKey,
    usePanelSeriesSource,
    type SeriesEditorLocalMessage,
} from './usePanelSeriesSource';
import { useSeriesTagSearch } from './useSeriesTagSearch';
import styles from './PanelSeriesEditor.module.scss';
import controls from '../../ui/Controls.module.scss';

export function PanelSeriesEditor({
    seriesList,
    rollupTableList,
    lockedAxisKind,
    onFooterMessageChange,
    onSeriesListChange,
}: {
    seriesList: PanelSeriesDefinition[];
    rollupTableList: RollupTableMap;
    lockedAxisKind?: AxisKind;
    onFooterMessageChange: (message: string | undefined) => void;
    onSeriesListChange: (seriesList: PanelSeriesDefinition[]) => void;
}) {
    const { t } = useTranslation();
    const localMessage = useRef<SeriesEditorLocalMessage>();
    const setFooterMessage = useCallback((message: string | undefined) => {
        localMessage.current = undefined;
        onFooterMessageChange(message);
    }, [onFooterMessageChange]);
    const setLocalMessage = useCallback((message: SeriesEditorLocalMessage) => {
        localMessage.current = message;
        onFooterMessageChange(localizeSeriesEditorMessage(message, t));
    }, [onFooterMessageChange, t]);
    useEffect(() => {
        if (localMessage.current) onFooterMessageChange(localizeSeriesEditorMessage(localMessage.current, t));
    }, [t, onFooterMessageChange]);
    const tagSearch = useSeriesTagSearch(setFooterMessage, setLocalMessage);
    const source = usePanelSeriesSource(
        tagSearch.changeSource,
        setFooterMessage,
        setLocalMessage,
    );
    const {
        selectedTable: sSelectedTable,
        sourceColumns: sColumns,
        tableColumns: sTableColumns,
    } = source;
    const sTagInputId = useId();
    function applyNewSeriesList(
        nextSeriesList: PanelSeriesDefinition[],
    ): void {
        if (hasMixedXAxisValueKinds(nextSeriesList)) {
            setLocalMessage({ code: 'mixed-warning' });
            return;
        }
        const sNextAxisKind = getSeriesListAxisKind(nextSeriesList);
        if (
            lockedAxisKind &&
            sNextAxisKind &&
            sNextAxisKind !== lockedAxisKind
        ) {
            setLocalMessage({ code: 'axis-warning' });
            return;
        }

        setFooterMessage(undefined);
        onSeriesListChange(nextSeriesList);
    }

    function addSelectedTag(tagName: string): void {
        if (seriesList.length >= PANEL_TAG_LIMIT) {
            setLocalMessage({ code: 'max-tags', count: PANEL_TAG_LIMIT });
            return;
        }

        if (!sSelectedTable || !sColumns) {
            setLocalMessage({ code: 'select-table' });
            return;
        }
        if (!sColumns.time) {
            setLocalMessage({ code: 'select-time' });
            return;
        }
        if (!sColumns.value) {
            setLocalMessage({ code: 'select-value' });
            return;
        }
        if (isTagAnalyzerJsonValue(sTableColumns, sColumns.value) && !sColumns.jsonKey) {
            setLocalMessage({ code: 'select-json' });
            return;
        }

        if (isTagAnalyzerArrayValue(sTableColumns, sColumns.value)) {
            const metadata = sTableColumns.find((column) => column.name === sColumns.value)?.arrayMetadata;
            if (!metadata) {
                setLocalMessage({ code: 'array-retry' });
                return;
            }
            if (sColumns.arrayIndex === undefined || !Number.isInteger(sColumns.arrayIndex) || sColumns.arrayIndex < 0 || sColumns.arrayIndex >= metadata.cardinality) {
                setLocalMessage({ code: 'array-range', max: metadata.cardinality - 1 });
                return;
            }
        }

        if (seriesList.some(
            (series) =>
                series.table === sSelectedTable &&
                series.sourceTagName === tagName &&
                series.calculationMode === PanelSeriesCalculationMode.Average &&
                series.sourceColumns.name === sColumns.name &&
                series.sourceColumns.time === sColumns.time &&
                series.sourceColumns.value === sColumns.value &&
                (series.sourceColumns.jsonKey ?? '') ===
                    (sColumns.jsonKey ?? '') &&
                series.sourceColumns.arrayIndex === sColumns.arrayIndex,
        )) {
            setLocalMessage({ code: 'duplicate' });
            return;
        }

        applyNewSeriesList([
            ...seriesList,
            createPanelSeriesDefinition({
                key: getId(),
                table: sSelectedTable,
                tagName,
                calculationMode: PanelSeriesCalculationMode.Average,
                columns: sColumns,
                useRollupTable: sColumns.arrayIndex === undefined && getPanelSeriesRollupColumn(
                    rollupTableList,
                    sSelectedTable,
                    sColumns.value,
                    sColumns.jsonKey,
                ) !== undefined,
            }),
        ]);
    }

    function removeSelectedTag(tagId: string): void {
        applyNewSeriesList(seriesList.filter((item) => item.key !== tagId));
    }

    function changeSeriesCalculationMode(
        seriesKey: string,
        calculationMode: PanelSeriesCalculationMode,
    ): void {
        applyNewSeriesList(
            seriesList.map((previousTag) =>
                previousTag.key === seriesKey
                    ? updatePanelSeriesCalculationMode(previousTag, calculationMode)
                    : previousTag,
            ),
        );
    }

    return (
        <>
            <SourceSelector
                source={source}
                rollupTableList={rollupTableList}
                onError={setFooterMessage}
                onLocalError={setLocalMessage}
            />

            <Field label={t('series-editor.tag.label')} htmlFor={sTagInputId}>
                <Input
                    id={sTagInputId}
                    data-testid="tag-analyzer-series-search-input"
                    value={tagSearch.searchInput}
                    placeholder={t('series-editor.search-tag.label')}
                    onChange={(event) => {
                        setFooterMessage(undefined);
                        tagSearch.setSearchInput(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            tagSearch.search();
                        }
                    }}
                    fullWidth
                    size="md"
                    rightIcon={
                        <Button
                            data-testid="tag-analyzer-series-search-button"
                            variant="ghost"
                            size="icon"
                            icon={<Search size={16} />}
                            className={`${styles.tagSearchButton} ${
                                tagSearch.hasPendingSearch ? styles.tagSearchButtonPending : ''
                            }`}
                            onClick={tagSearch.search}
                            aria-label={t('series-editor.search-tags.label')}
                        />
                    }
                />
            </Field>

            <div className={`${controls.twoColumns} ${styles.seriesColumns}`}>
                <Stack gap={8} className={styles.seriesColumn}>
                    <Inline className={styles.columnHeader}>
                        <Text variant="section" tone="muted">{t('series-editor.items.label')}</Text>
                        <Badge variant="primary" size="sm">
                            {tagSearch.total}
                        </Badge>
                    </Inline>
                    <List
                        className={`${styles.seriesList} ${controls.selectableList}`}
                        items={tagSearch.tags.map((tag) => ({
                            id: tag,
                            label: tag,
                            tooltip: tag,
                            testId: `tag-analyzer-series-option-${encodeURIComponent(tag)}`,
                        }))}
                        onItemClick={(id) => {
                            const sTag = String(id);
                            if (tagSearch.tags.includes(sTag)) {
                                addSelectedTag(sTag);
                            }
                        }}
                    />
                </Stack>

                <SelectedSeriesList
                    selectedSeries={seriesList}
                    rollupTableList={rollupTableList}
                    onRemoveSeries={removeSelectedTag}
                    onClearAll={() => applyNewSeriesList([])}
                    onChangeCalculationMode={changeSeriesCalculationMode}
                />
                <Pagination
                    data-testid="series-pagination"
                    currentPage={tagSearch.page}
                    totalPages={tagSearch.totalPages}
                    onPageChange={tagSearch.changePage}
                    onPageInputChange={tagSearch.setPageInput}
                    inputValue={tagSearch.pageInput}
                    showTotalPage
                    className={styles.seriesPagination}
                />
            </div>
        </>
    );
}

// -------------------- Local --------------------

function localizeSeriesEditorMessage(message: SeriesEditorLocalMessage, t: TFunction): string {
    switch (message.code) {
        case 'table-list-failed': return t('series-editor.table-list-failed.error');
        case 'table-list-malformed': return t('series-editor.table-list-malformed.error');
        case 'request-http': return t('series-editor.request-http.error', { status: message.status });
        case 'columns-failed': return t('series-editor.columns-failed.error');
        case 'columns-malformed': return t('series-editor.columns-malformed.error');
        case 'tag-search-failed': return t('series-editor.tag-search-failed.error');
        case 'tag-search-malformed': return t('series-editor.tag-search-malformed.error');
        case 'json-path-failed': return t('series-editor.json-path-failed.error');
        case 'json-path-malformed': return t('series-editor.json-path-malformed.error');
        case 'rollup-failed': return t('series-editor.rollup-failed.error');
        case 'rollup-malformed': return t('series-editor.rollup-malformed.error');
        case 'ambiguous-table': return t('series-editor.ambiguous-table.error', { table: message.table, count: message.count, candidates: message.candidates });
        case 'missing-table': return t('series-editor.missing-table.error', { table: message.table });
        case 'mixed-warning': return t('series-editor.mixed-warning.warning');
        case 'axis-warning': return t('panel-data-editor.axis-warning.warning');
        case 'max-tags': return t('series-editor.max-tags.label', { count: message.count });
        case 'select-table': return t('series-editor.select-table.error');
        case 'select-time': return t('series-editor.select-time.error');
        case 'select-value': return t('series-editor.select-value.error');
        case 'select-json': return t('series-editor.select-json.error');
        case 'array-retry': return t('series-editor.array-retry.label');
        case 'array-range': return t('series-editor.array-range.error', { max: message.max });
        case 'duplicate': return t('series-editor.duplicate.error');
    }
}

function SelectedSeriesList({
    selectedSeries,
    rollupTableList,
    onRemoveSeries,
    onClearAll,
    onChangeCalculationMode,
}: {
    selectedSeries: PanelSeriesDefinition[];
    rollupTableList: RollupTableMap;
    onRemoveSeries: (seriesKey: string) => void;
    onClearAll: () => void;
    onChangeCalculationMode: (
        seriesKey: string,
        calculationMode: PanelSeriesCalculationMode,
    ) => void;
}) {
    const { t } = useTranslation();
    const sSelectedCount = selectedSeries.length;

    function handleSelectedSeriesKeyDown(
        event: KeyboardEvent<HTMLElement>,
        seriesKey: string,
    ): void {
        if (event.target !== event.currentTarget) {
            return;
        }

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onRemoveSeries(seriesKey);
        }
    }

    return (
        <Stack gap={8} className={styles.seriesColumn}>
            <Inline justify="between" className={styles.columnHeader}>
                <Inline data-testid="tag-analyzer-selected-series-count">
                    <Text variant="section" tone="muted">{t('series-editor.selected.label')}</Text>
                    <Badge
                        variant={sSelectedCount >= PANEL_TAG_LIMIT ? 'error' : 'primary'}
                        size="sm"
                    >
                        {`${sSelectedCount} / ${PANEL_TAG_LIMIT}`}
                    </Badge>
                </Inline>
                <Button
                    data-testid="clear-all"
                    variant="ghost"
                    size="sm"
                    onClick={onClearAll}
                    disabled={sSelectedCount === 0}
                >
                    {t('series-editor.clear.label')}
                </Button>
            </Inline>
            <Stack gap={0} className={styles.selectedSeriesList}>
                {selectedSeries.length > 0 ? (
                    <Stack gap={4} className={`${styles.selectedSeriesItems} scrollbar-dark`}>
                        {selectedSeries.map((item) => (
                            <Stack
                                key={item.key}
                                data-testid={`selected-series-${encodeURIComponent(item.key)}`}
                                gap={8}
                                role="button"
                                tabIndex={0}
                                title={getSelectedSeriesTooltip(
                                    item,
                                    rollupTableList,
                                    t,
                                )}
                                className={`${controls.selectable} ${styles.selectedSeriesItem}`}
                                onClick={() => onRemoveSeries(item.key)}
                                onKeyDown={(event) =>
                                    handleSelectedSeriesKeyDown(event, item.key)
                                }
                            >
                                <div className={styles.selectedSeriesHeader}>
                                    <Text
                                        data-testid={`source-tag-${encodeURIComponent(JSON.stringify([item.table, item.sourceTagName]))}`}
                                        variant="section"
                                        truncate
                                        tone="default"
                                        title={item.sourceTagName}
                                    >
                                        {item.sourceTagName}
                                    </Text>
                                    <Inline
                                        gap={0}
                                        onClick={(event) => event.stopPropagation()}
                                    >
                                        <SeriesCalculationModeField
                                            value={item.calculationMode}
                                            onChange={(mode) => onChangeCalculationMode(item.key, mode)}
                                            className={controls.control}
                                        />
                                    </Inline>
                                </div>
                                <SelectedSeriesSourceDetails
                                    item={item}
                                    rollupTableList={rollupTableList}
                                />
                            </Stack>
                        ))}
                    </Stack>
                ) : (
                    <Inline justify="center" className={styles.selectedSeriesEmpty}>
                        <Text tone="subtle">{t('series-editor.empty.label')}</Text>
                    </Inline>
                )}
            </Stack>
        </Stack>
    );
}

function SelectedSeriesSourceDetails({
    item,
    rollupTableList,
}: {
    item: PanelSeriesDefinition;
    rollupTableList: RollupTableMap;
}) {
    const { t } = useTranslation();
    return (
        <div className={`${controls.threeColumns} ${styles.selectedSeriesDetails}`}>
            {[
                ['series-editor.table.label', item.table.split('.').at(-1) ?? item.table],
                ['series-editor.time.label', item.sourceColumns.time || t('series-editor.time-empty.label')],
                ['series-editor.value.label', getSourceValueLabel(item, rollupTableList, t)],
            ].map(([labelKey, value]) => (
                <Inline key={labelKey} gap={4}>
                    <Text variant="caption" tone="subtle" weight="semibold" style={{ flexShrink: 0 }}>{t(labelKey)}</Text>
                    <Text variant="caption" tone="secondary" truncate>{value}</Text>
                </Inline>
            ))}
        </div>
    );
}

function getSourceValueLabel(
    item: PanelSeriesDefinition,
    rollupTableList: RollupTableMap,
    t: TFunction,
): string {
    if (item.sourceColumns.arrayIndex !== undefined) return `${item.sourceColumns.value}[${item.sourceColumns.arrayIndex}]`;
    if (item.sourceColumns.jsonKey) {
        return `${item.sourceColumns.value} -> ${item.sourceColumns.jsonKey}`;
    }

    const sRollupColumn = getPanelSeriesRollupColumn(
        rollupTableList,
        item.table,
        item.sourceColumns.value,
        item.sourceColumns.jsonKey,
    );

    if (sRollupColumn) {
        return `${item.sourceColumns.value} (${sRollupColumn})`;
    }

    return item.sourceColumns.value || t('series-editor.value-empty.label');
}

function getSelectedSeriesTooltip(
    item: PanelSeriesDefinition,
    rollupTableList: RollupTableMap,
    t: TFunction,
): string {
    return [
        `${t('series-editor.tag.label')}: ${item.sourceTagName}`,
        `${t('series-editor.table.label')}: ${item.table}`,
        `${t('series-editor.time.label')}: ${item.sourceColumns.time || t('series-editor.time-empty.label')}`,
        `${t('series-editor.value.label')}: ${getSourceValueLabel(item, rollupTableList, t)}`,
        `${t('series-editor.mode.label')}: ${item.calculationMode}`,
    ].join('\n');
}

const EMPTY_JSON_PATH_OPTIONS: string[] = [];

function SourceSelector({
    source,
    rollupTableList,
    onError,
    onLocalError,
}: {
    source: ReturnType<typeof usePanelSeriesSource>;
    rollupTableList: RollupTableMap;
    onError: (message: string) => void;
    onLocalError: (message: SeriesEditorLocalMessage) => void;
}) {
    const { t } = useTranslation();
    const {
        selectedTable, sourceColumns, isTableNameLoading,
        databaseOptions, activeDatabase, ownerOptions, activeOwner,
        tableOptions, hasOwners, timeColumns, valueColumnOptions,
        isJsonValue, isArrayValue, arrayMetadata, changeDatabase, changeOwner, changeTable,
        patchColumnSelection, changeValueColumn, applyJsonKey,
    } = source;
    const timeColumnOptions = useMemo<ComboboxOption[]>(
        () =>
            timeColumns.map(({ name, isDateTime }) => ({
                label: `${name} (${isDateTime ? 'DateTime' : t('tag-range.numeric.label')})`,
                value: name,
                testId: `source-time-option-${encodeURIComponent(name)}`,
            })),
        [timeColumns, t],
    );

    return (
        <>
            <Stack gap={12}>
                <div
                    className={`${controls.threeColumns} ${styles.sourceLocation}`}
                    role="group"
                    aria-label={t('series-editor.location.label')}
                >
                    <SourceComboboxField
                        label={t('series-editor.database.label')}
                        testId="source-database"
                        options={databaseOptions}
                        value={activeDatabase}
                        onChange={changeDatabase}
                        disabled={isTableNameLoading}
                    />
                    <SourceComboboxField
                        label={t('series-editor.user.label')}
                        testId="source-user"
                        options={ownerOptions}
                        value={activeOwner}
                        onChange={changeOwner}
                        placeholder={t('series-editor.select-user.label')}
                        disabled={
                            isTableNameLoading ||
                            !activeDatabase ||
                            ownerOptions.length === 0
                        }
                    />
                    <SourceComboboxField
                        label={t('series-editor.table.label')}
                        testId="source-table"
                        options={tableOptions}
                        value={selectedTable}
                        onChange={changeTable}
                        disabled={
                            isTableNameLoading ||
                            !activeDatabase ||
                            (hasOwners &&
                                !activeOwner)
                        }
                        dropdownWidth="auto"
                    />
                </div>
                <div
                    className={`${controls.twoColumns} ${styles.sourceFields}`}
                    role="group"
                    aria-label={t('series-editor.fields.label')}
                >
                    <SourceComboboxField
                        label={t('series-editor.time.label')}
                        testId="source-time"
                        options={timeColumnOptions}
                        value={sourceColumns?.time ?? ''}
                        onChange={(value) =>
                            patchColumnSelection({ time: value })
                        }
                        disabled={isTableNameLoading || !selectedTable}
                    />
                    <SourceComboboxField
                        label={t('series-editor.value.label')}
                        testId="source-value"
                        options={valueColumnOptions}
                        value={sourceColumns?.value ?? ''}
                        onChange={changeValueColumn}
                        disabled={isTableNameLoading || !selectedTable}
                    >
                        {!isArrayValue ? <ValueRollupStatus
                            rollupTableList={rollupTableList}
                            selectedTable={selectedTable}
                            valueColumn={sourceColumns?.value ?? ''}
                            jsonKey={sourceColumns?.jsonKey}
                        /> : null}
                    </SourceComboboxField>
                </div>
            </Stack>

            {isArrayValue ? (
                <Field label={t('series-editor.array-index.label')}>
                    <input
                        aria-label={t('series-editor.array-index.label')}
                        type="number"
                        min={0}
                        max={arrayMetadata ? arrayMetadata.cardinality - 1 : undefined}
                        step={1}
                        disabled={!arrayMetadata}
                        value={sourceColumns?.arrayIndex ?? ''}
                        onChange={(event) => patchColumnSelection({ arrayIndex: event.target.value === '' ? undefined : Number(event.target.value), jsonKey: '' })}
                    />
                    <Text>{arrayMetadata ? `0–${arrayMetadata.cardinality - 1}` : t('series-editor.array-unavailable.error')}</Text>
                    {!arrayMetadata ? <Button onClick={() => changeTable(selectedTable)}>{t('series-editor.retry-schema.label')}</Button> : null}
                </Field>
            ) : null}
            {isJsonValue ? (
                <JsonKeyField
                    selectedTable={selectedTable}
                    valueColumn={sourceColumns?.value ?? ''}
                    selectedJsonKey={sourceColumns?.jsonKey ?? ''}
                    rollupTableList={rollupTableList}
                    onApplyJsonKey={applyJsonKey}
                    onError={onError}
                    onLocalError={onLocalError}
                />
            ) : null}
        </>
    );
}

function ValueRollupStatus({
    rollupTableList,
    selectedTable,
    valueColumn,
    jsonKey,
}: {
    rollupTableList: RollupTableMap;
    selectedTable: string;
    valueColumn: string;
    jsonKey?: string;
}) {
    const { t } = useTranslation();
    const sTooltipId = `create-panel-value-rollup-${useId().replace(/:/g, '')}`;
    if (!selectedTable || !valueColumn) {
        return null;
    }

    const sRollupInfo = getPanelSeriesRollupInfo(
        rollupTableList,
        selectedTable,
        valueColumn,
        jsonKey,
    );
    const sTooltip = sRollupInfo
        ? [
              `${t('series-editor.column.label')}: ${sRollupInfo.columnName}`,
              `${t('series-editor.min-rollup.label')}: ${formatLocalizedRollupIntervalList([sRollupInfo.minimumInterval], t)}`,
              `${t('series-editor.max-rollup.label')}: ${formatLocalizedRollupIntervalList([sRollupInfo.maximumInterval], t)}`,
              `${t('series-editor.intervals.label')}: ${formatLocalizedRollupIntervalList(sRollupInfo.intervals, t)}`,
          ].join('\n')
        : t('series-editor.no-intervals.label', { column: valueColumn });

    return (
        <>
            <Text
                variant="caption"
                tone={sRollupInfo ? 'warning' : 'subtle'}
                className={styles.valueRollupStatus}
                data-tooltip-id={sTooltipId}
                data-tooltip-content={sTooltip}
            >
                {sRollupInfo
                    ? t('series-editor.rollup-range.label', {
                          status: t('series-editor.has-rollup.label'),
                          range: formatLocalizedRollupRangeLabel(sRollupInfo, t),
                      })
                    : t('series-editor.no-rollup.label')}
            </Text>
            <Tooltip
                id={sTooltipId}
                className="tooltip-div"
                place="bottom"
                positionStrategy="fixed"
                delayShow={250}
                style={{ whiteSpace: 'pre-line' }}
            />
        </>
    );
}

function JsonKeyField({
    selectedTable,
    valueColumn,
    selectedJsonKey,
    rollupTableList,
    onApplyJsonKey,
    onError,
    onLocalError,
}: {
    selectedTable: string;
    valueColumn: string;
    selectedJsonKey: string;
    rollupTableList: RollupTableMap;
    onApplyJsonKey: (jsonKey: string) => void;
    onError: (message: string) => void;
    onLocalError: (message: SeriesEditorLocalMessage) => void;
}) {
    const { t } = useTranslation();
    const [sJsonPathOptionsByColumn, setJsonPathOptionsByColumn] = useState<
        Record<string, string[]>
    >({});
    const [sJsonKeyInputDraft, setJsonKeyInputDraft] = useState<
        string | undefined
    >();
    const sJsonPathOptionsKey = getJsonPathOptionsKey(
        selectedTable,
        valueColumn,
    );
    const sJsonPathOptions =
        sJsonPathOptionsByColumn[sJsonPathOptionsKey] ??
        EMPTY_JSON_PATH_OPTIONS;
    const getJsonKeyStatus = useCallback((path: string) => {
        if (!path || !selectedTable || !valueColumn || !rollupTableList) return undefined;
        const column = getPanelSeriesRollupColumn(rollupTableList, selectedTable, valueColumn, path);
        return t(column !== undefined ? 'series-editor.has-rollup.label' : 'series-editor.no-rollup.label');
    }, [rollupTableList, selectedTable, valueColumn, t]);
    const sSelectedJsonKeySummaryLabel = getJsonKeyStatus(selectedJsonKey);
    const sJsonKeyOptions = useMemo<ComboboxOption[]>(
        () =>
            sJsonPathOptions.map((path) => ({
                label: formatRollupOptionLabel(displayJsonPathLabel(path), getJsonKeyStatus(path)),
                value: path,
            })),
        [getJsonKeyStatus, sJsonPathOptions],
    );
    useEffect(() => {
        setJsonKeyInputDraft(undefined);
    }, [sJsonPathOptionsKey]);

    useLatestAsyncRequest({
        enabled: Boolean(
            selectedTable &&
                valueColumn &&
                sJsonPathOptionsKey &&
                !sJsonPathOptionsByColumn[sJsonPathOptionsKey],
        ),
        requestKey: sJsonPathOptionsKey,
        fetch: () =>
            tableMetadataApi.fetchJsonColumnPaths(
                selectedTable,
                valueColumn,
            ),
        onSuccess: (paths) =>
            setJsonPathOptionsByColumn((previousOptions) => ({
                ...previousOptions,
                [sJsonPathOptionsKey]: paths,
            })),
        onError: (error) => error instanceof TableMetadataLocalError
            ? onLocalError({ code: error.key, status: error.status })
            : onError(getErrorMessageFromValue(error)),
    });

    function applyJsonKeyInput(value: string): void {
        onApplyJsonKey(jsonPathInputToStoredPath(value, sJsonPathOptions));
    }

    function commitJsonKeyInput(): void {
        if (sJsonKeyInputDraft === undefined) {
            return;
        }

        applyJsonKeyInput(sJsonKeyInputDraft);
        setJsonKeyInputDraft(undefined);
    }

    return (
        <Inline>
            <Inline className={styles.jsonKeyLabel}>
                <Text variant="label" weight="semibold" tone="muted">-&gt;$</Text>
                {sSelectedJsonKeySummaryLabel ? (
                    <Text variant="caption" tone="secondary" weight="medium">
                        {sSelectedJsonKeySummaryLabel}
                    </Text>
                ) : null}
            </Inline>
            <div style={{ flex: 1, minWidth: 0 }}>
                <InputSelect
                    aria-label={t('series-editor.json-key.label')}
                    data-testid="source-json-key"
                    type="text"
                    options={sJsonKeyOptions}
                    value={sJsonKeyInputDraft ?? displayJsonPathLabel(selectedJsonKey)}
                    onChange={(event) =>
                        setJsonKeyInputDraft(event.target.value)
                    }
                    onBlur={commitJsonKeyInput}
                    selectValue={selectedJsonKey}
                    onSelectChange={(value) => {
                        setJsonKeyInputDraft(undefined);
                        applyJsonKeyInput(value);
                    }}
                    fullWidth
                    size="md"
                />
            </div>
        </Inline>
    );
}

function SourceComboboxField({
    label,
    testId,
    dropdownWidth,
    children,
    ...comboboxProps
}: {
    label: string;
    testId: string;
    options: ComboboxOption[];
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    placeholder?: string;
    dropdownWidth?: 'trigger' | 'auto';
    children?: ReactNode;
}) {
    const sInputId = useId();

    return (
        <Field label={label} htmlFor={sInputId}>
            <Combobox.Root
                {...comboboxProps}
                fullWidth
                size="md"
            >
                <Combobox.Input id={sInputId} data-testid={testId} className={styles.sourceInput} />
                <Combobox.Trigger icon={<ArrowDown size={14} />} />
                <Combobox.Dropdown width={dropdownWidth}>
                    <Combobox.List />
                </Combobox.Dropdown>
            </Combobox.Root>
            {children}
        </Field>
    );
}
