import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import moment from 'moment';
import { DatePicker, Modal } from '@/design-system/components';
import { MINUTE } from './metricSeries';
import { span } from './monitorFormat';
import dialog from '../shared/Dialog.module.scss';
import styles from './Monitor.module.scss';

const FORMAT = 'YYYY-MM-DD HH:mm:ss';

export interface PeriodModalProps {
    screen: 'system' | 'collect';
    from: number;
    to: number;
    onPick: (aPeriod: { from: number; to: number }) => void;
    onClose: () => void;
}

/** A period of the user's own. */
export const PeriodModal = ({ screen, from, to, onPick, onClose }: PeriodModalProps) => {
    const { t } = useTranslation();
    const [sFrom, setFrom] = useState(() => moment(from).format(FORMAT));
    const [sTo, setTo] = useState(() => moment(to).format(FORMAT));
    const sStart = moment(sFrom, FORMAT, true).valueOf();
    const sEnd = moment(sTo, FORMAT, true).valueOf();
    const sProblem =
        Number.isNaN(sStart) || Number.isNaN(sEnd)
            ? t('workspace.monitor.format.error')
            : sEnd - sStart < MINUTE
              ? t('workspace.monitor.short.error')
              : sStart >= Date.now()
                ? t('workspace.monitor.future.error')
                : '';
    return (
        <Modal.Root isOpen onClose={onClose} className={dialog.ground} data-testid={`${screen}-period-modal`}>
            <Modal.Header>
                <Modal.Title>{t('workspace.monitor.custom.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={styles.periodFields}>
                    <DatePicker
                        pLabel={t('range-editor.from.label')}
                        labelPosition="top"
                        pTimeValue={sFrom}
                        onChange={(aEvent) => setFrom(aEvent.target.value)}
                        pSetApply={setFrom}
                        pTestId={`${screen}-period-from`}
                    />
                    <DatePicker
                        pLabel={t('range-editor.to.label')}
                        labelPosition="top"
                        pTimeValue={sTo}
                        onChange={(aEvent) => setTo(aEvent.target.value)}
                        pSetApply={setTo}
                        pTestId={`${screen}-period-to`}
                    />
                </div>
                {sProblem ? (
                    <p className={styles.periodProblem} role="alert">
                        {sProblem}
                    </p>
                ) : (
                    <p className={styles.periodNote}>{t('workspace.monitor.custom.hint', { duration: span(sEnd - sStart) })}</p>
                )}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain} />
                <Modal.Confirm disabled={!!sProblem} onClick={() => onPick({ from: sStart, to: sEnd })} data-testid={`${screen}-period-apply`}>
                    {t('common.apply.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
