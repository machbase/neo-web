import { useTranslation } from 'react-i18next';
import { timePresetLabel } from '@/i18n/timePresets';
import { TIME_RANGE } from '../../utils/constants';

interface TimeRangesProps {
    onClick: any;
}

export const SelectTimeRanges = ({ onClick }: TimeRangesProps) => {
    const { t } = useTranslation();
    return TIME_RANGE.map((aItem, aIdx) => {
        return (
            <div key={aIdx} className="quick-select-form">
                {aItem.map((bItem) => {
                    return (
                        <div key={bItem.key} className="btn">
                            <span onClick={() => onClick(bItem)}>{timePresetLabel(bItem, t)}</span>
                        </div>
                    );
                })}
            </div>
        );
    });
};
