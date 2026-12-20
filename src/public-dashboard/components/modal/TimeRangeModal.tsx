import { Calendar } from '@/assets/icons/Icon';
import { useState } from 'react';
import moment from 'moment';
import { Toast } from '@/design-system/components';
import { isTimeRangeOutOfOrder, refreshTimeOptions } from '@/utils/dashboardUtil';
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
                Toast.error('Please check the entered time.');
                return;
            }
        }
        if (typeof sEndTime === 'string' && (sEndTime.includes('now') || sStartTime.includes('last') || sEndTime === '')) {
            sEnd = sEndTime;
        } else {
            sEnd = moment(sEndTime).unix() * 1000;
            if (sEnd < 0 || isNaN(sEnd)) {
                Toast.error('Please check the entered time.');
                return;
            }
        }

        if (isTimeRangeOutOfOrder(sStart, sEnd)) {
            Toast.error('The start time must be earlier than the end time.');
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
                    Time Range
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>

            <Modal.Body>
                <DatePicker pLabel="From" pTopPixel={32} pTimeValue={sStartTime} onChange={(date: any) => handleStartTime(date)} pSetApply={(date: any) => setStartTime(date)} />
                <DatePicker pLabel="To" pTopPixel={32} pTimeValue={sEndTime} onChange={(date: any) => handleEndTime(date)} pSetApply={(date: any) => setEndTime(date)} />
                {pShowRefresh && (
                    <Dropdown.Root
                        label="Refresh"
                        labelPosition="left"
                        fullWidth
                        options={refreshTimeOptions}
                        value={sRefresh}
                        onChange={HandleRefresh}
                        placeholder="Select refresh time"
                    >
                        <Dropdown.Trigger />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                )}
                <Page.Space />
                <QuickTimeRange options={TIME_RANGE} onSelect={handleQuickTime} title="Quick Range" />
            </Modal.Body>

            <Modal.Footer>
                <Modal.Confirm onClick={setGlobalTime}>Apply</Modal.Confirm>
                <Modal.Cancel>Cancel</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
export default TimeRangeModal;
