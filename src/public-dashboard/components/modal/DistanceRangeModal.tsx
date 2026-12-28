import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Calendar } from '@/assets/icons/Icon';
import { Modal, Toast } from '@/design-system/components';
import DistanceRangeTab, { distanceValidityMessage, type DistanceValidityIssue } from '@/components/modal/DistanceRangeTab';
import { fetchBlockBaseMinMax } from '../../utils/dashboardBaseMinMax';
import { boardDistanceSource } from '@/utils/dashboardExport';
import { isDistanceEdgeSet } from '@/utils/distanceRange';

interface DistanceRangeModalProps {
    pBoardInfo: any;
    /** Writes the board's kind-separated distance range; the panels re-query off it. */
    pOnApply: (aRange: { start: number | string; end: number | string }) => void;
    pOnClose: () => void;
}

/**
 * The public view's distance range editor.
 *
 * The editor body is the same `DistanceRangeTab` the dashboard draws — the shell is separate only
 * because this view keeps its board in local state rather than in the editor's recoil atoms, which
 * is the same reason its time modal is a copy rather than the editor's.
 */
const DistanceRangeModal = ({ pBoardInfo, pOnApply, pOnClose }: DistanceRangeModalProps) => {
    const { t } = useTranslation();
    // Measure the board that opened this dialog, even if it refreshes during an edit.
    const [initial] = useState(() => ({
        range: pBoardInfo?.dashboard?.distanceRange ?? {},
        source: boardDistanceSource(pBoardInfo?.dashboard),
    }));

    const [sBounds, setBounds] = useState<{ min: number; max: number }>({ min: 0, max: 0 });
    const [sFrom, setFrom] = useState<number | string>(isDistanceEdgeSet(initial.range.start) ? initial.range.start : 0);
    const [sTo, setTo] = useState<number | string>(isDistanceEdgeSet(initial.range.end) ? initial.range.end : 0);
    const [issue, setIssue] = useState<DistanceValidityIssue>('');

    useEffect(() => {
        const { source, range } = initial;
        if (!source) return;
        let sCancelled = false;
        (async () => {
            const sFetched = await fetchBlockBaseMinMax(source.block, source.keys);
            if (sCancelled || !sFetched) return;
            setBounds(sFetched);
            // Unset edges open on the extent, which is what the panels are already showing.
            if (!isDistanceEdgeSet(range.start)) setFrom(sFetched.min);
            if (!isDistanceEdgeSet(range.end)) setTo(sFetched.max);
        })();
        return () => {
            sCancelled = true;
        };
    }, [initial]);

    const handleApply = () => {
        if (issue) {
            showTranslatedToast(Toast.error, t => distanceValidityMessage(issue, t));
            return;
        }
        const sBothNumeric = typeof sFrom === 'number' && typeof sTo === 'number';
        pOnApply({
            start: sBothNumeric ? Math.min(sFrom as number, sTo as number) : sFrom,
            end: sBothNumeric ? Math.max(sFrom as number, sTo as number) : sTo,
        });
        pOnClose();
    };

    return (
        <Modal.Root isOpen={true} onClose={pOnClose}>
            <Modal.Header>
                <Modal.Title>
                    <Calendar />
                    {t('range-editor.distance-title.label')}
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <DistanceRangeTab
                    pBounds={sBounds}
                    pFrom={sFrom}
                    pTo={sTo}
                    pOnChange={(aFrom, aTo) => {
                        setFrom(aFrom);
                        setTo(aTo);
                    }}
                    pOnResetToFull={() => {
                        pOnApply({ start: '', end: '' });
                        pOnClose();
                    }}
                    pOnValidityIssueChange={setIssue}
                />
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm onClick={handleApply}>{t('common.apply.label')}</Modal.Confirm>
                <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};

export default DistanceRangeModal;
