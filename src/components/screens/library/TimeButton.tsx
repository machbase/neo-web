import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RiTimeZoneLine } from 'react-icons/ri';
import { TimeZoneModal } from '@/components/modal/TimeZoneModal';
import { Button } from '@/design-system/components';
import type { TimeSetting } from './tqlTime';
import { TIME_FORMAT } from './useDocRuns';
import dialog from '../shared/Dialog.module.scss';
import library from './Library.module.scss';

/** The list's value for an empty setting: the list takes an empty one for none picked. */
const AS_SCRIPT = 'script';
const orScript = (aValue: string) => aValue || AS_SCRIPT;
const orEmpty = (aValue: string) => (aValue === AS_SCRIPT ? '' : aValue);

/** How a run writes times (#1610): the SQL editor's dialog. A script may be left to say it itself (`isScript`). */
export const TimeButton = ({ time, isScript, onChange }: { time: TimeSetting; isScript: boolean; onChange: (aTime: TimeSetting) => void }) => {
    const { t } = useTranslation();
    const [sIsOpen, setIsOpen] = useState(false);
    const sAsScript = [{ label: t('workspace.library.time.as-script.label'), value: AS_SCRIPT, testId: 'time-as-script' }];
    const sIsUnset = !time.zone && !time.format;
    return (
        <>
            <Button
                variant="secondary"
                size="sm"
                className={`${library.action} ${library.outlined}`}
                icon={<RiTimeZoneLine size={15} />}
                title={t('sql-ui.time-zone.label')}
                onClick={() => setIsOpen(true)}
                data-testid="library-time"
            >
                {sIsUnset ? t('workspace.library.time.unset.label') : time.zone || t('workspace.library.time.format-only.label')}
            </Button>
            <TimeZoneModal
                isOpen={sIsOpen}
                className={dialog.ground}
                formats={isScript ? sAsScript : [{ label: 'YYYY-MM-DD HH:MI:SS[.S…]', value: TIME_FORMAT, testId: 'time-format-whole' }]}
                zones={isScript ? sAsScript : undefined}
                formatInitValue={orScript(time.format)}
                zoneInitValue={orScript(time.zone)}
                onClose={({ timeFormat, timeZone }) => {
                    setIsOpen(false);
                    const sNew = { format: orEmpty(timeFormat), zone: orEmpty(timeZone) };
                    if (sNew.format !== time.format || sNew.zone !== time.zone) onChange(sNew);
                }}
            />
        </>
    );
};
