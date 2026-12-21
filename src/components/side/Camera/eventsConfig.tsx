import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { TaggedText } from '@/i18n/TaggedText';
import { useState, useEffect, useCallback } from 'react';
import { Badge, Button, CommonTable, Page, TextHighlight, Toast } from '@/design-system/components';
import type { ColumnDef } from '@/design-system/components';
import { MdEdit, MdDelete, MdAdd } from 'react-icons/md';
import { EventsModal } from './eventsModal';
import styles from './eventsModal.module.scss';
import { getEventRules, EventRuleItem, deleteEventRule, updateEventRule } from '@/api/repository/mediaSvr';
import { ConfirmModal } from '@/components/modal/ConfirmModal';

export type EventRule = {
    id: string;
    name: string;
    expression: string;
    recordMode: string;
    enabled: boolean;
};

const ITEMS_PER_PAGE = 6;

// Convert API response to local EventRule format
const mapApiRuleToLocal = (apiRule: EventRuleItem): EventRule => ({
    id: apiRule.rule_id,
    name: apiRule.name,
    expression: apiRule.expression_text,
    recordMode: apiRule.record_mode === 'ALL_MATCHES' ? 'ALL' : 'EDGE',
    enabled: apiRule.enabled,
});

export type EventsConfigProps = {
    selectedCamera?: string;
    onDetectObjectsChange?: () => void;
    baseUrl?: string;
};

export const EventsConfig = ({ selectedCamera, onDetectObjectsChange, baseUrl }: EventsConfigProps) => {
    const { t } = useTranslation();
    const [rules, setRules] = useState<EventRule[]>([]);
    // const [currentPage, setCurrentPage] = useState(0);

    // Fetch event rules when selectedCamera changes
    const fetchRules = useCallback(
        async (cameraId: string) => {
            try {
                const res = await getEventRules(cameraId, baseUrl);
                if (res.success && res.data?.event_rules) {
                    setRules(res.data.event_rules.map(mapApiRuleToLocal));
                }
            } catch (err) {
            }
        },
        [baseUrl],
    );

    useEffect(() => {
        if (selectedCamera) {
            fetchRules(selectedCamera);
        }
    }, [selectedCamera, fetchRules, baseUrl]);

    // Modal state
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editRule, setEditRule] = useState<EventRule | null>(null);
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [deleteRuleId, setDeleteRuleId] = useState<string | null>(null);

    // const totalPages = Math.ceil(rules.length / ITEMS_PER_PAGE);
    const currentPage = 0;
    const pagedRules = rules.slice(currentPage * ITEMS_PER_PAGE, (currentPage + 1) * ITEMS_PER_PAGE);

    const handleToggleRule = async (id: string) => {
        if (!selectedCamera) return;

        const rule = rules.find((r) => r.id === id);
        if (!rule) return;

        try {
            // Map local recordMode back to API format
            const apiRecordMode = rule.recordMode === 'ALL' ? 'ALL_MATCHES' : 'EDGE_ONLY';

            // Update rule enabled status with all rule data
            const response = await updateEventRule(
                selectedCamera,
                id,
                {
                    name: rule.name,
                    expression_text: rule.expression,
                    record_mode: apiRecordMode as 'ALL_MATCHES' | 'EDGE_ONLY',
                    enabled: !rule.enabled,
                },
                baseUrl,
            );

            if (response.success) {
                // Refresh rules list after successful update
                fetchRules(selectedCamera);
            } else {
            }
        } catch (error) {
        }
    };

    const handleDeleteClick = (id: string) => {
        setDeleteRuleId(id);
        setIsDeleteModalOpen(true);
    };

    const handleConfirmDelete = async () => {
        if (!selectedCamera || !deleteRuleId) return;

        try {
            const response = await deleteEventRule(selectedCamera, deleteRuleId, baseUrl);

            if (response.success) {
                showTranslatedToast(Toast.success, t => t('camera-rules.deleted.success'));
                fetchRules(selectedCamera);
                setIsDeleteModalOpen(false);
                setDeleteRuleId(null);
            } else {
                showTranslatedToast(Toast.error, t => response.reason || t('camera-rules.delete-failed.error'));
            }
        } catch (error) {
            showTranslatedToast(Toast.error, t => t('camera-rules.delete-failed.error'));
        }
    };

    const handleCreate = () => {
        setEditRule(null);
        setIsModalOpen(true);
    };

    const handleEdit = (rule: EventRule) => {
        setEditRule(rule);
        setIsModalOpen(true);
    };

    const handleModalClose = () => {
        setIsModalOpen(false);
        setEditRule(null);
    };

    const handleModalSuccess = () => {
        if (selectedCamera) {
            fetchRules(selectedCamera);
        }
    };

    const ruleColumnDefs: ColumnDef<EventRule>[] = [
        {
            key: 'name',
            header: t('camera-rules.name.label'),
            render: (rule) => (
                <>
                    <div className={styles.rules__name}>{rule.name}</div>
                    <div className={styles.rules__id}>{rule.id}</div>
                </>
            ),
        },
        {
            key: 'expression',
            header: t('camera-rules.expression.label'),
            render: (rule) => (
                <Badge variant="primary" size="md">
                    <TextHighlight variant="neutral" style={{ whiteSpace: 'pre-wrap' }}>
                        {rule.expression}
                    </TextHighlight>
                </Badge>
            ),
            style: { verticalAlign: 'middle' },
        },
        {
            key: 'recordMode',
            header: t('camera-rules.mode.label'),
            render: (rule) => (
                <Badge variant="muted" isToolTip toolTipContent={t(rule.recordMode === 'ALL' ? 'camera-rules.all.hint' : 'camera-rules.edge.hint')}>
                    <TextHighlight variant="neutral" style={{ whiteSpace: 'pre-wrap' }}>
                        {rule.recordMode}
                    </TextHighlight>
                </Badge>
            ),
        },
        {
            key: 'status',
            header: t('camera-rules.status.label'),
            render: (rule) => <Page.Switch pState={rule.enabled} pCallback={() => handleToggleRule(rule.id)} />,
        },
        {
            key: 'actions',
            header: t('camera-rules.actions.label'),
            headerStyle: { textAlign: 'right' },
            render: (rule) => (
                <div className={styles.rules__actions}>
                    <Button size="sm" variant="ghost" onClick={() => handleEdit(rule)} aria-label={t('camera-rules.edit.label', { name: rule.name })}>
                        <MdEdit size={16} />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleDeleteClick(rule.id)} aria-label={t('camera-rules.delete.label', { name: rule.name })}>
                        <MdDelete size={16} />
                    </Button>
                </div>
            ),
        },
    ];

    return (
        <>
            <div>
                <Page.DpRow style={{ textWrap: 'nowrap', gap: '20px' }}>
                    <Page.ContentTitle>{t('camera-rules.rules.label')}</Page.ContentTitle>
                    <Page.Divi direction="horizontal" />
                    <Button variant="primary" size="sm" icon={<MdAdd size={14} />} onClick={handleCreate}>
                        {t('camera-rules.create.label')}
                    </Button>
                </Page.DpRow>
                <Page.Space />
                <Page.Body>
                    <CommonTable
                        items={pagedRules}
                        columnDefs={ruleColumnDefs}
                        rowKey={(rule) => rule.id}
                        emptyMessage={t('camera-rules.empty.label')}
                        className={styles.rules__table}
                    />
                </Page.Body>
            </div>
            {/* Create / Edit Modal */}
            <EventsModal
                isOpen={isModalOpen}
                onClose={handleModalClose}
                selectedCamera={selectedCamera}
                editRule={editRule}
                ruleCount={rules.length}
                onSuccess={handleModalSuccess}
                onDetectObjectsChange={onDetectObjectsChange}
                baseUrl={baseUrl}
            />

            {/* Delete Confirmation Modal */}
            {isDeleteModalOpen && deleteRuleId && (
                <ConfirmModal
                    setIsOpen={setIsDeleteModalOpen}
                    pContents={
                        <>
                            <TaggedText i18nKey="camera-rules.confirm-delete.body" tag="1" value={rules.find((r) => r.id === deleteRuleId)?.name || deleteRuleId} element={<strong />} />
                            <br />
                            {t('camera-rules.irreversible.warning')}
                        </>
                    }
                    pCallback={handleConfirmDelete}
                />
            )}
        </>
    );
};
