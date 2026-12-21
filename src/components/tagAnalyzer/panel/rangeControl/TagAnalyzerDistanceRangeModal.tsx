import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useState, type ReactElement } from 'react';
import MaterialIcon from '@/components/common/MaterialIcon';
import DistanceRangeTab, { distanceValidityMessage, type DistanceValidityIssue } from '@/components/modal/DistanceRangeTab';
import { Button, Modal, Toast } from '@/design-system/components';
import { resolveDistanceRange } from '@/utils/distanceRange';
import type { AxisRange, RangeExpressionInput } from '../../rangeExpression/rangeModel';

export function TagAnalyzerDistanceRangeModal({
    title,
    initialRangeInput,
    currentRange,
    fullRange,
    onSwitchToTime,
    onApply,
    onClose,
}: Props): ReactElement {
    const { t } = useTranslation();
    const bounds = fullRange.end === Number.MAX_SAFE_INTEGER
        ? null
        : { min: fullRange.start, max: fullRange.end };
    const [from, setFrom] = useState<number | string>(initialRangeInput.start);
    const [to, setTo] = useState<number | string>(initialRangeInput.end);
    const [issue, setIssue] = useState<DistanceValidityIssue>('');

    const reset = () => {
        onApply({ ...EMPTY_RANGE_INPUT }, currentRange);
        onClose();
    };

    const apply = () => {
        if (from === '' && to === '') {
            reset();
            return;
        }
        if (issue) {
            showTranslatedToast(Toast.error, t => distanceValidityMessage(issue, t));
            return;
        }
        const resolved = resolveDistanceRange(from, to, bounds);
        if (resolved.from === null || resolved.to === null || resolved.from >= resolved.to) {
            showTranslatedToast(Toast.error, t => t('tag-range.invalid-distance.label'));
            return;
        }
        onApply(
            { start: String(from), end: String(to) },
            { start: resolved.from, end: resolved.to },
        );
        onClose();
    };

    return (
        <Modal.Root data-testid="tag-analyzer-distance-range-dialog" isOpen onClose={onClose} onKeyDown={(event) => {
            if (event.key !== 'Enter' || (event.target as HTMLElement)?.tagName === 'BUTTON') return;
            event.preventDefault();
            apply();
        }}>
            <Modal.Header>
                <Modal.Title>
                    <MaterialIcon name="straighten" size={16} />
                    {title}
                </Modal.Title>
                <Modal.Close data-testid="close-button" />
            </Modal.Header>
            <Modal.Body>
                {onSwitchToTime && (
                    <Button.Group>
                        <Button data-testid="kind-time" size="sm" variant="ghost" onClick={onSwitchToTime}>{t('range-editor.time.label')}</Button>
                        <Button data-testid="kind-distance" size="sm" variant="secondary" aria-pressed="true">{t('range-editor.distance.label')}</Button>
                    </Button.Group>
                )}
                <DistanceRangeTab
                    pBounds={bounds ?? { min: 0, max: 0 }}
                    pAllowOutsideBounds
                    pFrom={from}
                    pTo={to}
                    pOnChange={(nextFrom, nextTo) => {
                        setFrom(nextFrom);
                        setTo(nextTo);
                    }}
                    pOnResetToFull={reset}
                    pResetLabel={t('tag-range.reset.label')}
                    pOnValidityIssueChange={setIssue}
                />
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm data-testid="apply-button" onClick={apply}>{t('common.apply.label')}</Modal.Confirm>
                <Modal.Cancel data-testid="cancel-button">{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
}

// -------------------- Local --------------------

type Props = {
    title: string;
    initialRangeInput: RangeExpressionInput;
    currentRange: AxisRange;
    fullRange: AxisRange;
    onSwitchToTime?: () => void;
    onApply: (rangeInput: RangeExpressionInput, concreteRange: AxisRange) => void;
    onClose: () => void;
};

const EMPTY_RANGE_INPUT: RangeExpressionInput = { start: '', end: '' };
