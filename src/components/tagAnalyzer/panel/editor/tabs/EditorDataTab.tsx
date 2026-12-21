import { X_AXIS_KIND_CHANGE_WARNING } from '../editorValidation';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PlusCircle, Close } from '@/assets/icons/Icon';
import { Input, ColorPicker, Button } from '@/design-system/components';
import { PanelSeriesEditor } from '../../series/PanelSeriesEditor';
import { SeriesCalculationModeField } from '../../series/SeriesCalculationModeField';
import { Field, Inline, Stack, Surface, Text } from '../../../ui/Presentation';
import { SeriesDialog } from '../../../ui/SeriesDialog';
import type { PanelInfo } from '../../panelModel';
import type { AxisKind } from '../../../rangeExpression/rangeModel';
import {
    getPanelSeriesDisplayColor,
    getSeriesListAxisKind,
    type PanelSeriesDefinition,
    updatePanelSeriesCalculationMode,
} from '../../../seriesModel';
import type { RollupTableMap } from '../../../api/rollupMetadata';
import styles from '../PanelEditorTab.module.scss';
import controls from '../../../ui/Controls.module.scss';

export default function EditorDataTab({
    pQueryDraft,
    pRollupTableList,
    pLockedAxisKind,
    pOnChangeQueryDraft,
    pIsActive,
}: {
    pQueryDraft: PanelInfo['query'];
    pRollupTableList: RollupTableMap;
    pLockedAxisKind: AxisKind | undefined;
    pOnChangeQueryDraft: (
        update: (previous: PanelInfo['query']) => PanelInfo['query'],
    ) => void;
    pIsActive: boolean;
}) {
    const { t } = useTranslation();
    const [sSeriesDraft, setSeriesDraft] = useState<
        PanelSeriesDefinition[] | undefined
    >();
    const [sSeriesFooterMessage, setSeriesFooterMessage] =
        useState<string | typeof X_AXIS_KIND_CHANGE_WARNING>();
    useEffect(() => {
        if (!pIsActive) {
            setSeriesDraft(undefined);
            setSeriesFooterMessage(undefined);
        }
    }, [pIsActive]);
    if (!pIsActive) return null;

    // Every change goes through an updater on the latest draft. The color picker reports its
    // change 100ms late, so a change built from this render's pQueryDraft could overwrite an
    // edit made in the meantime.
    const updateTagSet = (
        update: (tagSet: PanelSeriesDefinition[]) => PanelSeriesDefinition[],
    ) => {
        pOnChangeQueryDraft((query) => ({ ...query, tagSet: update(query.tagSet) }));
    };

    function closeSeriesModal(): void {
        setSeriesDraft(undefined);
        setSeriesFooterMessage(undefined);
    }

    function applySeriesSelection(): void {
        if (!sSeriesDraft) return;
        const sNextAxisKind = getSeriesListAxisKind(sSeriesDraft);
        if (
            pLockedAxisKind &&
            sNextAxisKind &&
            sNextAxisKind !== pLockedAxisKind
        ) {
            setSeriesFooterMessage(X_AXIS_KIND_CHANGE_WARNING);
            return;
        }
        updateTagSet(() => sSeriesDraft);
        closeSeriesModal();
    }

    return (
        <>
            {pQueryDraft.tagSet.map((item, seriesIndex) => {
                const updateItem = (
                    update: (series: PanelSeriesDefinition) => PanelSeriesDefinition,
                ) =>
                    updateTagSet((tagSet) =>
                        tagSet.map((series) =>
                            series.key === item.key ? update(series) : series,
                        ),
                    );
                const patchItem = (patch: Partial<PanelSeriesDefinition>) =>
                    updateItem((series) => ({ ...series, ...patch }));

                return (
                    <Surface
                        variant="inset"
                        key={item.key}
                        data-testid={`series-${encodeURIComponent(item.key)}`}
                        role="group"
                        aria-label={t('panel-data-editor.series-label.label', { name: item.sourceTagName, table: item.table })}
                    >
                        <Inline gap={16} align="end" wrap>
                            <Stack gap={8}
                                className={styles.editorSeriesIdentity}
                            >
                                <Text
                                    data-testid={`source-tag-${encodeURIComponent(JSON.stringify([item.table, item.sourceTagName]))}`}
                                    variant="label"
                                    weight="semibold"
                                    tone="default"
                                    truncate
                                    title={`${item.sourceTagName} (${item.table})`}
                                >
                                    {item.sourceTagName}
                                </Text>
                                <Field label={t('panel-data-editor.alias.label')}>
                                    <Input
                                        data-testid="alias"
                                        aria-label={t('panel-data-editor.alias.label')}
                                        title={item.alias}
                                        value={item.alias}
                                        onChange={(event) =>
                                            patchItem({ alias: event.target.value })
                                        }
                                        size="md"
                                        fullWidth
                                    />
                                </Field>
                            </Stack>
                            <Field label={t('panel-data-editor.calculation.label')} className={styles.editorNarrowControl}>
                                <SeriesCalculationModeField
                                    value={item.calculationMode}
                                    onChange={(mode) => updateItem((series) => updatePanelSeriesCalculationMode(series, mode))}
                                    className={controls.control}
                                />
                            </Field>
                            <Field label={t('panel-data-editor.color.label')}>
                                <Inline className={controls.control}>
                                    <ColorPicker
                                        data-testid="series-color"
                                        color={getPanelSeriesDisplayColor(item, seriesIndex)}
                                        onChange={(color) => patchItem({ color })}
                                        tooltipContent={t('panel-data-editor.color.label')}
                                    />
                                </Inline>
                            </Field>
                            {pQueryDraft.tagSet.length !== 1 && (
                                <Button
                                    data-testid="remove"
                                    className={styles.editorSeriesRemoveButton}
                                    size="xsm"
                                    variant="ghost"
                                    icon={
                                        <Close size={16} />
                                    }
                                    onClick={() =>
                                        updateTagSet((tagSet) =>
                                            tagSet.filter((tag) => tag.key !== item.key),
                                        )
                                    }
                                />
                            )}
                        </Inline>
                    </Surface>
                );
            })}
            {sSeriesDraft && (
                <SeriesDialog
                    title={t('panel-data-editor.edit-series.label')}
                    onClose={closeSeriesModal}
                    onApply={applySeriesSelection}
                    message={typeof sSeriesFooterMessage === 'object' ? t('panel-data-editor.axis-warning.warning') : sSeriesFooterMessage}
                    data-testid="editor-series-dialog"
                >
                    <PanelSeriesEditor
                        seriesList={sSeriesDraft}
                        rollupTableList={pRollupTableList}
                        lockedAxisKind={pLockedAxisKind}
                        onFooterMessageChange={setSeriesFooterMessage}
                        onSeriesListChange={setSeriesDraft}
                    />
                </SeriesDialog>
            )}
            <Button
                data-testid="add-series"
                className={styles.editorAddSeriesButton}
                variant="secondary"
                size="sm"
                shadow
                icon={<PlusCircle size={16} />}
                title={t('panel-data-editor.add.title')}
                aria-label={t('panel-data-editor.add.title')}
                onClick={() => setSeriesDraft([...pQueryDraft.tagSet])}
            >
                {t('panel-data-editor.add.label')}
            </Button>
        </>
    );
}
