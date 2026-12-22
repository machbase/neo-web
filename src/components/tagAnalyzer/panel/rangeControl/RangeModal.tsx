import { useTranslation } from 'react-i18next';
import { useId, useState, type ReactElement } from 'react';
import { Calendar, VscTrash } from '@/assets/icons/Icon';
import { TagAnalyzerDistanceRangeModal } from './TagAnalyzerDistanceRangeModal';
import {
    Button,
    DatePicker,
    Modal,
    Page,
    TextHighlight,
} from '@/design-system/components';
import { resolveRangeInput } from '../../rangeExpression/rangeInput';
import {
    isRangeExpressionEmpty,
    type AxisKind,
    type AxisRange,
    type RangeExpressionInput,
} from '../../rangeExpression/rangeModel';
import { TIME_RANGE_PRESETS } from './rangePresets';
import { Text } from '../../ui/Presentation';
import { QuickTimeRange } from '../../ui/QuickTimeRange';
import styles from './RangeModal.module.scss';

export function RangeModal({
    title,
    kind,
    initialRangeInput,
    currentRange,
    fullRange,
    onAxisKindChange,
    allowPartialTimeInput = false,
    onApply,
    onClose,
}: RangeModalProps): ReactElement {
    const { t } = useTranslation();
    const [rangeInput, setRangeInput] = useState<RangeExpressionInput>(() => ({
        ...initialRangeInput,
    }));
    const [hasValidationError, setHasValidationError] = useState(false);
    const validationMessage = hasValidationError ? t('tag-range.invalid-time.label') : undefined;
    const validationMessageId = useId();

    // A numeric Tag Analyzer axis is a BASE DISTANCE axis. Reuse the same modal, slider,
    // anchored-edge parsing and quick windows as Dashboard and Data Viewer instead of maintaining
    // a second numeric range editor here.
    if (kind === 'numeric') {
        return (
            <TagAnalyzerDistanceRangeModal
                title={!title ? t('range-editor.distance-title.label') : title}
                initialRangeInput={initialRangeInput}
                currentRange={currentRange}
                fullRange={fullRange}
                onSwitchToTime={onAxisKindChange
                    ? () => onAxisKindChange('time')
                    : undefined}
                onApply={onApply}
                onClose={onClose}
            />
        );
    }

    function setRangeValue(
        field: keyof RangeExpressionInput,
        value: string,
    ): void {
        setHasValidationError(false);
        setRangeInput((current) => ({ ...current, [field]: value }));
    }

    function handleApply(): void {
        if (isRangeExpressionEmpty(rangeInput)) {
            onApply({ ...EMPTY_RANGE_INPUT }, currentRange);
            onClose();
            return;
        }

        if (!allowPartialTimeInput && (rangeInput.start.trim() === '' || rangeInput.end.trim() === '')) {
            setHasValidationError(true);
            return;
        }

        const concreteRange = resolveRangeInput(
            rangeInput,
            'time',
            fullRange,
            currentRange,
        );
        if (!concreteRange) {
            setHasValidationError(true);
            return;
        }

        onApply({ ...rangeInput }, concreteRange);
        onClose();
    }

    return (
        <Modal.Root
            isOpen
            onClose={onClose}
            className={styles.modal}
            data-testid="tag-analyzer-range-dialog"
        >
            <Modal.Header>
                <Modal.Title>
                    <Calendar size={16} />
                    <Text variant="title" data-testid="tag-analyzer-range-title">
                        {!title ? t('range-editor.title.label') : title}
                    </Text>
                </Modal.Title>
                <Modal.Close data-testid="close-button" />
            </Modal.Header>
            <Modal.Body>
                {onAxisKindChange && (
                    <>
                        <Button.Group>
                            {RANGE_KINDS.map((rangeKind) => (
                                <Button
                                    key={rangeKind}
                                    data-testid={`tag-analyzer-range-kind-${rangeKind}-button`}
                                    size="sm"
                                    variant={
                                        kind === rangeKind
                                            ? 'secondary'
                                            : 'ghost'
                                    }
                                    aria-pressed={kind === rangeKind}
                                    onClick={() =>
                                        onAxisKindChange(rangeKind)
                                    }
                                >
                                    {t(rangeKind === 'time' ? 'range-editor.time.label' : 'tag-range.numeric.label')}
                                </Button>
                            ))}
                        </Button.Group>
                        <Page.Space />
                    </>
                )}
                {RANGE_ENDPOINTS.map(([field]) => (
                    <div
                        key={field}
                        className={styles.rangeField}
                        role="group"
                        aria-label={t(field === 'start' ? 'tag-range.from-group.label' : 'tag-range.to-group.label')}
                        aria-invalid={validationMessage !== undefined}
                        aria-describedby={
                            validationMessage
                                ? validationMessageId
                                : undefined
                        }
                    >
                        <DatePicker
                            pTestId={`tag-analyzer-range-${field === 'start' ? 'from' : 'to'}-input`}
                            pLabel={t(field === 'start' ? 'range-editor.from.label' : 'range-editor.to.label')}
                            labelPosition="left"
                            pTimeValue={rangeInput[field]}
                            pSetApply={(value) => setRangeValue(field, value)}
                            placeholder={t('tag-range.placeholder.label')}
                            onChange={(event) => setRangeValue(field, event.target.value)}
                        />
                    </div>
                ))}
                <Page.Space />
                <QuickTimeRange
                    translatePresets
                    options={TIME_RANGE_PRESETS}
                    onSelect={(option) => {
                        const [start = '', end = ''] = option.value;
                        setHasValidationError(false);
                        setRangeInput({ start, end });
                    }}
                    title={t('public-time-range.quick-range.title')}
                />
                {validationMessage && (
                    <>
                        <Page.Space />
                        <Text
                            as="div"
                            variant="caption"
                            id={validationMessageId}
                            role="alert"
                            data-testid="tag-analyzer-range-validation-message"
                        >
                            <TextHighlight variant="error">
                                {validationMessage}
                            </TextHighlight>
                        </Text>
                    </>
                )}
            </Modal.Body>
            <Modal.Footer style={{ justifyContent: 'space-between' }}>
                <Button
                    data-testid="reset-button"
                    variant="ghost"
                    size="sm"
                    icon={<VscTrash size={16} />}
                    onClick={() => {
                        setHasValidationError(false);
                        setRangeInput({ ...EMPTY_RANGE_INPUT });
                    }}
                >
                    {t('tag-range.reset.label')}
                </Button>
                <Button.Group>
                    <Modal.Confirm
                        data-testid="tag-analyzer-range-apply-button"
                        onClick={handleApply}
                    >
                        {t('common.apply.label')}
                    </Modal.Confirm>
                    <Modal.Cancel
                        data-testid="tag-analyzer-range-cancel-button"
                    >
                        {t('common.cancel.label')}
                    </Modal.Cancel>
                </Button.Group>
            </Modal.Footer>
        </Modal.Root>
    );
}

// -------------------- Local --------------------

type RangeModalProps = {
    title?: string;
    kind: AxisKind;
    initialRangeInput: RangeExpressionInput;
    currentRange: AxisRange;
    fullRange: AxisRange;
    onAxisKindChange?: (axisKind: AxisKind) => void;
    allowPartialTimeInput?: boolean;
    onApply: (
        rangeInput: RangeExpressionInput,
        concreteRange: AxisRange,
    ) => void;
    onClose: () => void;
};

const EMPTY_RANGE_INPUT: RangeExpressionInput = { start: '', end: '' };
const RANGE_KINDS: readonly AxisKind[] = ['time', 'numeric'];
const RANGE_ENDPOINTS = [
    ['start', 'From'],
    ['end', 'To'],
] as const;
