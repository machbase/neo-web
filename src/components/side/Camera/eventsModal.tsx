import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Alert, Button, Dropdown, Input, Modal, Page, Toast } from '@/design-system/components';
import type { DropdownOption } from '@/design-system/components';
import { MdSettings, MdVideoLibrary, MdCode } from 'react-icons/md';
import type { EventRule } from './eventsConfig';
import { DetectObjectPicker } from './DetectObjectPicker';
import { getDetects, getCameraDetectObjects, createEventRule, updateEventRule, updateCameraDetectObjects } from '@/api/repository/mediaSvr';
import styles from './eventsModal.module.scss';

export const RECORD_MODE_OPTIONS: DropdownOption[] = [
    { value: 'EDGE_ONLY', label: 'Trigger on change (EDGE)' },
    { value: 'ALL_MATCHES', label: 'Record all matches (ALL)' },
];

export type EventsModalProps = {
    isOpen: boolean;
    onClose: () => void;
    selectedCamera?: string;
    editRule?: EventRule | null;
    ruleCount?: number;
    onSuccess?: () => void;
    onDetectObjectsChange?: () => void;
    baseUrl?: string;
};

export const mapRecordModeToValue = (mode: string) => {
    if (mode === 'EDGE') return 'EDGE_ONLY';
    if (mode === 'ALL') return 'ALL_MATCHES';
    return mode;
};

export const EventsModal = ({ isOpen, onClose, selectedCamera, editRule, ruleCount = 0, onSuccess, onDetectObjectsChange, baseUrl }: EventsModalProps) => {
    const { t } = useTranslation();
    // Recognition Targets
    const [targets, setTargets] = useState<string[]>([]);
    const [allDetectObjects, setAllDetectObjects] = useState<string[]>([]);

    // Rule Logic
    const textareaRef = useRef<HTMLInputElement>(null);
    const [ruleExpression, setRuleExpression] = useState('');
    const [expressionErrorLength, setExpressionErrorLength] = useState<number>();

    // Configuration Details
    const [ruleId, setRuleId] = useState('');
    const [ruleName, setRuleName] = useState('');
    const [recordMode, setRecordMode] = useState<string>('EDGE_ONLY');

    const [isLoading, setIsLoading] = useState(false);

    const MAX_EXPRESSION_LENGTH = 200;

    const isEditMode = !!editRule;

    // Fetch detect objects when modal opens with camera ID
    useEffect(() => {
        if (!isOpen) return;
        if (!selectedCamera) {
            setTargets([]);
            setAllDetectObjects([]);
            return;
        }

        const fetchDetectData = async () => {
            try {
                const [allDetectsRes, cameraDetectsRes] = await Promise.all([getDetects(baseUrl), getCameraDetectObjects(selectedCamera, baseUrl)]);

                setAllDetectObjects(allDetectsRes.success ? allDetectsRes.data?.detect_objects ?? [] : []);
                setTargets(cameraDetectsRes.success ? cameraDetectsRes.data?.detect_objects ?? [] : []);
            } catch (err) {
                setAllDetectObjects([]);
                setTargets([]);
            }
        };

        fetchDetectData();
    }, [isOpen, selectedCamera]);

    // Initialize form data based on editRule
    useEffect(() => {
        if (!isOpen) return;

        if (editRule) {
            // Edit mode: populate with existing rule data
            setRuleId(editRule.id);
            setRuleName(editRule.name);
            setRuleExpression(editRule.expression);
            setRecordMode(mapRecordModeToValue(editRule.recordMode));
        } else {
            // Create mode: set default rule ID with timestamp and rule name with index
            setRuleId(`R_${Date.now()}`);
            setRuleName(`RULE_${ruleCount}`);
            setRuleExpression('');
            setRecordMode('EDGE_ONLY');
        }
    }, [isOpen, editRule]);

    const handleAddTarget = useCallback(
        async (name: string) => {
            if (!name || targets.includes(name) || !selectedCamera) return;

            const newTargets = [...targets, name];

            try {
                // Update camera detect objects via API
                const response = await updateCameraDetectObjects(selectedCamera, {
                    detect_objects: newTargets,
                }, baseUrl);

                if (response.success) {
                    setTargets(newTargets);
                    // Notify parent to refresh detect objects
                    onDetectObjectsChange?.();
                } else {
                }
            } catch (error) {
            }
        },
        [targets, selectedCamera, onDetectObjectsChange]
    );

    const handleRemoveTarget = useCallback(
        async (name: string) => {
            if (!selectedCamera) return;

            const newTargets = targets.filter((t) => t !== name);

            try {
                // Update camera detect objects via API
                const response = await updateCameraDetectObjects(selectedCamera, {
                    detect_objects: newTargets,
                }, baseUrl);

                if (response.success) {
                    setTargets(newTargets);
                    // Notify parent to refresh detect objects
                    onDetectObjectsChange?.();
                } else {
                }
            } catch (error) {
            }
        },
        [selectedCamera, targets, onDetectObjectsChange]
    );

    const handleTargetClick = (name: string) => {
        const ta = textareaRef.current;
        const cursorPos = ta?.selectionStart ?? ruleExpression.length;
        const before = ruleExpression.slice(0, cursorPos);
        const after = ruleExpression.slice(cursorPos);
        const next = `${before}${name}${after}`;
        const newCursor = cursorPos + name.length;

        setRuleExpression(next);
        requestAnimationFrame(() => {
            if (ta) {
                ta.focus();
                ta.selectionStart = newCursor;
                ta.selectionEnd = newCursor;
            }
        });
    };

    const handleExpressionChange = (value: string) => {
        setRuleExpression(value);
        if (value.length > MAX_EXPRESSION_LENGTH) {
            setExpressionErrorLength(value.length);
        } else {
            setExpressionErrorLength(undefined);
        }
    };

    const handleClose = () => {
        // Reset all state when modal closes
        setTargets([]);
        setAllDetectObjects([]);
        setRuleExpression('');
        setExpressionErrorLength(undefined);
        setRuleId('');
        setRuleName('');
        setRecordMode('');
        onClose();
    };

    const handleRegister = async () => {
        if (!ruleExpression.trim() || !ruleId.trim() || !ruleName.trim() || !selectedCamera) return;

        // Check expression length
        if (ruleExpression.length > MAX_EXPRESSION_LENGTH) {
            setExpressionErrorLength(ruleExpression.length);
            return;
        }

        setIsLoading(true);
        try {
            if (isEditMode) {
                // Edit mode: update existing event rule
                const response = await updateEventRule(selectedCamera, ruleId, {
                    name: ruleName,
                    expression_text: ruleExpression,
                    record_mode: recordMode as 'ALL_MATCHES' | 'EDGE_ONLY',
                    enabled: true,
                }, baseUrl);

                if (!response.success) {
                    showTranslatedToast(Toast.error, t => response.reason || t('camera-event-rule.update-failed.error'));
                    return;
                }
                showTranslatedToast(Toast.success, t => t('camera-event-rule.updated.success', { name: ruleName }));
            } else {
                // Create mode: create new event rule
                const response = await createEventRule({
                    camera_id: selectedCamera,
                    rule: {
                        rule_id: ruleId,
                        name: ruleName,
                        expression_text: ruleExpression,
                        record_mode: recordMode as 'ALL_MATCHES' | 'EDGE_ONLY',
                        enabled: true,
                    },
                }, baseUrl);

                if (!response.success) {
                    showTranslatedToast(Toast.error, t => response.reason || t('camera-event-rule.create-failed.error'));
                    return;
                }
                showTranslatedToast(Toast.success, t => t('camera-event-rule.created.success', { name: ruleName }));
            }

            // Call onSuccess callback to refresh rules list
            onSuccess?.();
            handleClose();
        } catch (error) {
            showTranslatedToast(Toast.error, t => t('camera-event-rule.register-failed.error'));
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={handleClose} className={styles['events-modal']}>
            <Modal.Header>
                <Modal.Title>
                    <MdVideoLibrary size={18} />
                    {t(isEditMode ? 'camera-event-rule.edit.label' : 'camera-event-rule.create.label')}
                </Modal.Title>
            </Modal.Header>

            <Modal.Body>
                {/* Configuration Details */}
                <Modal.Content>
                    <div className={styles.section}>
                        <span className={styles.section__label}>
                            <MdSettings size={14} />
                            {t('camera-event-rule.configuration.label')}
                        </span>
                        <div className={styles.config}>
                            <div>
                                <div className={styles.config__field_label}>{t('camera-event-rule.rule-id.label')}</div>
                                <Input fullWidth size="md" value={ruleId} onChange={(e) => setRuleId(e.target.value)} placeholder={t('camera-event-rule.example-id.label')} disabled={isEditMode} />
                            </div>
                            <div>
                                <div className={styles.config__field_label}>{t('camera-event-rule.rule-name.label')}</div>
                                <Input fullWidth size="md" value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder={t('camera-event-rule.example-name.label')} />
                            </div>
                            <div>
                                <div className={styles.config__field_label}>{t('camera-event-rule.record-mode.label')}</div>
                                <Dropdown.Root options={RECORD_MODE_OPTIONS.map((option) => ({ ...option, label: t(option.value === 'EDGE_ONLY' ? 'camera-event-rule.edge.label' : 'camera-event-rule.all.label') }))} value={recordMode} onChange={setRecordMode} fullWidth>
                                    <Dropdown.Trigger />
                                    <Dropdown.Menu>
                                        <Dropdown.List />
                                    </Dropdown.Menu>
                                </Dropdown.Root>
                            </div>
                        </div>
                    </div>
                </Modal.Content>
                <Page.Space />

                {/* Recognition Targets */}
                <Modal.Content>
                    <div className={styles.section}>
                        <div className={styles.section__header}>
                            <span className={styles.section__label}>
                                <MdSettings size={14} />
                                {t('camera-event-rule.idents.label')}
                            </span>
                            <span className={styles.section__hint}>{t('camera-event-rule.help.hint')}</span>
                        </div>
                        <DetectObjectPicker items={targets} options={allDetectObjects} onAdd={handleAddTarget} onRemove={handleRemoveTarget} onItemClick={handleTargetClick} />
                    </div>
                </Modal.Content>
                <Page.Space />

                {/* Rule Logic */}
                <Modal.Content>
                    <div className={styles.section}>
                        <span className={styles.section__label}>
                            <MdCode size={14} />
                            {t('camera-event-rule.logic.label')}
                        </span>
                        <Input ref={textareaRef} fullWidth value={ruleExpression} onChange={(e) => handleExpressionChange(e.target.value)} spellCheck={false} />
                        {expressionErrorLength !== undefined && <Alert variant="error" message={t('camera-event-rule.expression-length.error', { max: MAX_EXPRESSION_LENGTH, current: expressionErrorLength })} className={styles.expressionError} />}
                    </div>
                </Modal.Content>
            </Modal.Body>

            <Modal.Footer>
                <Button variant="primary" onClick={handleRegister} disabled={isLoading || !ruleExpression.trim() || !ruleId.trim() || !ruleName.trim()} loading={isLoading}>
                    {t(isEditMode ? 'camera-event-rule.update.label' : 'camera-event-rule.register.label')}
                </Button>
                <Modal.Cancel />
            </Modal.Footer>
        </Modal.Root>
    );
};
