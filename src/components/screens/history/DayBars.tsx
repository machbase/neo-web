import { useTranslation } from 'react-i18next';
import { formatCount, formatDay, type DayCount, type Period } from './historyModel';
import styles from './History.module.scss';

const BAR_HEIGHT = 24;

export interface DayBarsProps {
    days: readonly DayCount[];
    period: Period;
    /** A day's bar was pressed; pressing the picked one again goes back to all days. */
    onPick: (aPeriod: Period) => void;
}

/** The runs of the last 14 days beside the title: a small bar a day, its failed part red. */
export const DayBars = ({ days, period, onPick }: DayBarsProps) => {
    const { t } = useTranslation();
    const sMax = Math.max(1, ...days.map((aDay) => aDay.all));
    const sMidnights = days.map((aDay) => aDay.day);
    const height = (aCount: number, aLeast: number) => Math.max(aLeast, Math.round((aCount / sMax) * BAR_HEIGHT));
    return (
        <div className={styles.bars} role="group" aria-label={t('workspace.history.days.aria-label')} data-testid="history-days">
            {days.map((aDay, i) => {
                const day = formatDay(aDay.day, sMidnights);
                const runs = formatCount(aDay.all);
                const sName = aDay.failed
                    ? t('workspace.history.days-failed.summary', { day, runs, count: aDay.all, failed: formatCount(aDay.failed) })
                    : t('workspace.history.days.summary', { day, runs, count: aDay.all });
                return (
                    <button
                        key={aDay.day}
                        type="button"
                        aria-pressed={period === aDay.day}
                        aria-label={sName}
                        title={sName}
                        onClick={() => onPick(period === aDay.day ? '14d' : aDay.day)}
                        data-testid={`history-day-${days.length - 1 - i}`}
                    >
                        <i style={{ height: aDay.all ? height(aDay.all, 3) : 1 }}>{aDay.failed ? <u style={{ height: height(aDay.failed, 2) }} /> : null}</i>
                    </button>
                );
            })}
        </div>
    );
};
