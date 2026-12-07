import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Button, Input, Modal } from '@/design-system/components';
import { generateUUID } from '@/utils';
import { assignSyncGroup, type DashboardSyncGroup } from '@/utils/dashboardSyncGroups';

interface Props {
    groups?: DashboardSyncGroup[];
    panels: { id: string; title?: string }[];
    onApply(groups: DashboardSyncGroup[]): void;
    onClose(): void;
}

export function TimeGroupEditor({ groups = [], panels, onApply, onClose }: Props) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState(groups);
    return (
        <Modal.Root isOpen onClose={onClose} style={{ width: 480, maxWidth: '95vw', maxHeight: '85vh' }}>
            <Modal.Header><Modal.Title>{t('extension-ui.groups.label')}</Modal.Title><Modal.Close /></Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    {draft.map(group => (
                        <div key={group.id} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                            <Input aria-label={t('extension-ui.group-name.label')} value={group.name} onChange={event =>
                                setDraft(draft.map(item => item.id === group.id ? { ...item, name: event.target.value } : item))} />
                            <Button aria-label={t('extension-ui.remove-group.label', { name: group.name })} onClick={() => setDraft(draft.filter(item => item.id !== group.id))}>{t('panel-menu.delete.label')}</Button>
                        </div>
                    ))}
                    <Button onClick={() => setDraft([...draft, { id: generateUUID(), name: t('extension-ui.new-group.label'), panelIds: [] }])}>{t('extension-ui.add-group.label')}</Button>
                    {panels.filter(panel => panel?.id).map(panel => (
                        <label key={panel.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
                            {panel.title || panel.id}
                            <select value={draft.find(group => group.panelIds.includes(panel.id))?.id ?? ''}
                                onChange={event => setDraft(assignSyncGroup(draft, panel.id, event.target.value))}>
                                <option value="">{t('extension-ui.no-group.label')}</option>
                                {draft.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                            </select>
                        </label>
                    ))}
                </Modal.Content>
            </Modal.Body>
            <Modal.Footer>
                <Button onClick={onClose}>{t('common.cancel.label')}</Button>
                <Button disabled={draft.some(group => !group.name.trim())} onClick={() => {
                    if (JSON.stringify(draft) !== JSON.stringify(groups)) onApply(draft);
                    onClose();
                }}>{t('common.apply.label')}</Button>
            </Modal.Footer>
        </Modal.Root>
    );
}
