import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { createWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import type { CatalogRange } from '@/api/repository/catalog';
import type { SetupStep } from '@/api/repository/ownTableSetup';
import { Alert, Input, Modal, Textarea, Toast } from '@/design-system/components';
import { encodeWrkCells } from '@/features/tabs/codecs/wrkCodec';
import { showTranslatedToast } from '@/i18n/LiveText';
import { withKind } from '../library/documentKinds';
import { FirstSaveModal } from '../library/FirstSaveModal';
import { useLibrary } from '../library/useLibrary';
import { useWorkspaceChoice, WorkspaceField } from '../library/WorkspaceField';
import { workspaceFailureText } from '../library/workspaceFailure';
import { useOpenEditor } from '../shared/useOpenInTool';
import { analysisCells } from './analysisWorksheet';
import { formatRange } from './catalogModel';
import type { TagStats } from './RangeStats';
import type { TableData } from './useTableData';
import dialog from '../shared/Dialog.module.scss';
import styles from './Catalog.module.scss';

export interface SaveAnalysisModalProps {
    data: TableData;
    value: string;
    range: CatalogRange;
    stats: readonly TagStats[];
    onClose: () => void;
}

/** Keeps the picked range in My workspace as a worksheet: its numbers, chart and rows, with a note (#1610). */
export const SaveAnalysisModal = ({ data: { table, schema, tags, picked, unit }, value, range, stats, onClose }: SaveAnalysisModalProps) => {
    const { t } = useTranslation();
    const { put, reload } = useLibrary();
    const choice = useWorkspaceChoice();
    const openEditor = useOpenEditor();
    const [sName, setName] = useState(() => `${table.name} ${formatRange(schema!.axis!.kind, range)}`);
    const [sNote, setNote] = useState('');
    /** What is wrong with the name: there is none, or it is this document's already. */
    const [sError, setError] = useState<{ taken?: string }>();
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sSetup, setSetup] = useState<WorkspaceFailure['setup']>();
    const [sIsSaving, setIsSaving] = useState(false);

    const cells = () => analysisCells({ table, schema: schema!, tags, value, range, known: picked }, { title: sName.trim(), unit, stats, note: sNote });
    const handleSave = async () => {
        if (sIsSaving) return;
        if (!sName.trim()) return setError({});
        const sFull = withKind(sName.trim(), 'wrk');
        setIsSaving(true);
        setFailure(undefined);
        if (sSetup) setSetup({ ...sSetup, steps: [] });
        // the list may not be read yet, or be old
        const sList = await reload();
        if (!sList?.ok || sList.data.docs.some((aDoc) => choice.holds(aDoc) && aDoc.name === sFull)) {
            setIsSaving(false);
            setSetup(undefined);
            if (sList?.ok) setError({ taken: sFull });
            else if (sList) setFailure(sList);
            return;
        }
        const report = sSetup && ((aSteps: SetupStep[]) => setSetup({ ...sSetup, steps: aSteps }));
        const sPlace = await choice.settle(sList.data, report).catch(() => undefined);
        if (!sPlace?.ok) {
            setIsSaving(false);
            setSetup(sPlace?.setup);
            return sPlace && !sPlace.setup ? setFailure(sPlace) : undefined;
        }
        const sResult = await createWorkspaceDoc(sFull, 'wrk', encodeWrkCells(cells()), sPlace.data, report).catch(() => undefined);
        setIsSaving(false);
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.cause === 'unread') {
                void reload();
                showTranslatedToast(
                    Toast.error,
                    (translate) => translate('workspace.library.save-unread.error', { name: sFull, reason: workspaceFailureText(sResult, translate) }),
                    { id: 'catalog-save' },
                );
                return onClose();
            }
            setSetup(sResult.setup);
            return sResult.setup ? undefined : setFailure(sResult);
        }
        put(sResult.data);
        showTranslatedToast(Toast.success, (translate) => translate('workspace.catalog.save-analysis.success', { name: sFull }), { id: 'catalog-save' });
        onClose();
    };

    if (sSetup)
        return (
            <FirstSaveModal
                setup={sSetup}
                running={sIsSaving}
                onClose={onClose}
                // as a worksheet tab, it is saved to a file like any other
                onSaveFile={() => {
                    openEditor('wrk', { name: withKind(sName.trim(), 'wrk'), sheet: cells() });
                    onClose();
                }}
                onRetry={() => void handleSave()}
                className={dialog.ground}
            />
        );
    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${dialog.ground}`} data-testid="catalog-save-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.catalog.save-analysis.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p className={styles.lead}>{t('workspace.catalog.save-analysis.body')}</p>
                <Input
                    fullWidth
                    autoFocus
                    label={t('common.name.label')}
                    autoComplete="off"
                    maxLength={250}
                    value={sName}
                    error={sError && (sError.taken ? t('workspace.catalog.save-taken.error', { name: sError.taken }) : t('workspace.library.name.error'))}
                    onChange={(aEvent) => {
                        setName(aEvent.target.value);
                        setError(undefined);
                    }}
                    onKeyDown={(aEvent) => aEvent.key === 'Enter' && void handleSave()}
                    data-testid="catalog-save-name"
                />
                <WorkspaceField choice={choice} onEnter={() => void handleSave()} />
                <Textarea
                    fullWidth
                    label={t('workspace.catalog.notes.label')}
                    rows={4}
                    placeholder={t('workspace.catalog.notes.placeholder')}
                    value={sNote}
                    onChange={(aEvent) => setNote(aEvent.target.value)}
                    data-testid="catalog-save-note"
                />
                {sFailure ? <Alert title={t('workspace.catalog.save-analysis.error')} message={workspaceFailureText(sFailure, t)} /> : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm loading={sIsSaving} onClick={() => void handleSave()} data-testid="catalog-save-confirm">
                    {t('workspace.catalog.save.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
