import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { Calendar } from '@/assets/icons/Icon';
import { useState } from 'react';
import moment from 'moment';
import { Toast } from '@/design-system/components';
import { isTimeRangeOutOfOrder } from '@/utils/dashboardUtil';
import { useRefreshTimeOptions } from '@/i18n/refreshOptions';
import { TIME_RANGE } from '@/utils/constants';
import { DatePicker, Dropdown, Modal, Page, QuickTimeRange, type QuickTimeRangeOption } from '@/design-system/components';

interface TimeRangeModalProps {
    pSetTimeRangeModal: React.Dispatch<React.SetStateAction<boolean>>;
    pSaveCallback?: (start: string | number, end: string | number) => void;
    pShowRefresh?: boolean;
    pStartTime: string | number;
    pEndTime: string | number;
    pRefresh?: string;
    pSetTime: (update: (previous: any) => any) => void;
}

const formatInputTime = (value: string | number) => (typeof value === 'number' ? moment.unix(value / 1000).format('YYYY-MM-DD HH:mm:ss') : value);

const TimeRangeModal = ({ pSetTimeRangeModal, pSaveCallback, pShowRefresh = false, pStartTime, pEndTime, pRefresh, pSetTime }: TimeRangeModalProps) => {
    const { t } = useTranslation();
    const refreshTimeOptions = useRefreshTimeOptions();
    const [sStartTime, setStartTime] = useState(() => formatInputTime(pStartTime));
    const [sEndTime, setEndTime] = useState(() => formatInputTime(pEndTime));
    const [sRefresh, setRefresh] = useState(pRefresh);

    const handleStartTime = (aEvent: any) => {
        setStartTime(aEvent.target.value);
    };

    const handleEndTime = (aEvent: any) => {
        setEndTime(aEvent.target.value);
    };

    const handleQuickTime = (option: QuickTimeRangeOption) => {
        setStartTime(option.value[0]);
        setEndTime(option.value[1]);
    };

    const HandleRefresh = (aValue: string) => {
        setRefresh(aValue);
    };

    const setGlobalTime = () => {
        let sStart: any;
        let sEnd: any;

        if (typeof sStartTime === 'string' && (sStartTime.includes('now') || sStartTime.includes('last') || sStartTime === '')) {
            sStart = sStartTime;
        } else {
            sStart = moment(sStartTime).unix() * 1000;
            if (sStart < 0 || isNaN(sStart)) {
                showTranslatedToast(Toast.error, t => t('range-editor.invalid-time.label'));
                return;
            }
        }
        if (typeof sEndTime === 'string' && (sEndTime.includes('now') || sStartTime.includes('last') || sEndTime === '')) {
            sEnd = sEndTime;
        } else {
            sEnd = moment(sEndTime).unix() * 1000;
            if (sEnd < 0 || isNaN(sEnd)) {
                showTranslatedToast(Toast.error, t => t('range-editor.invalid-time.label'));
                return;
            }
        }

        if (isTimeRangeOutOfOrder(sStart, sEnd)) {
            showTranslatedToast(Toast.error, t => t('range-editor.start-before-end.error'));
            return;
        }

        pSetTime((aPrev) => ({
            ...aPrev,
            dashboard: {
                ...aPrev.dashboard,
                timeRange: { start: sStart, end: sEnd, refresh: sRefresh },
            },
        }));

        if (pSaveCallback) pSaveCallback(sStart, sEnd);

        pSetTimeRangeModal(false);
    };

    return (
        <Modal.Root isOpen={true} onClose={() => pSetTimeRangeModal(false)}>
            <Modal.Header>
                <Modal.Title>
                    <Calendar />
                    {t('range-editor.time-title.label')}
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>

            <Modal.Body>
                <DatePicker pLabel={t('range-editor.from.label')} pTopPixel={32} pTimeValue={sStartTime} onChange={(date: any) => handleStartTime(date)} pSetApply={(date: any) => setStartTime(date)} />
                <DatePicker pLabel={t('range-editor.to.label')} pTopPixel={32} pTimeValue={sEndTime} onChange={(date: any) => handleEndTime(date)} pSetApply={(date: any) => setEndTime(date)} />
                {pShowRefresh && (
                    <Dropdown.Root
                        label={t('public-time-range.refresh.label')}
                        labelPosition="left"
                        fullWidth
                        options={refreshTimeOptions}
                        value={sRefresh}
                        onChange={HandleRefresh}
                        placeholder={t('public-time-range.refresh.placeholder')}
                    >
                        <Dropdown.Trigger />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                )}
                <Page.Space />
                <QuickTimeRange translatePresets options={TIME_RANGE} onSelect={handleQuickTime} title={t('public-time-range.quick-range.title')} />
            </Modal.Body>

            <Modal.Footer>
                <Modal.Confirm onClick={setGlobalTime}>{t('common.apply.label')}</Modal.Confirm>
                <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
export default TimeRangeModal;
