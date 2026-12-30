import { useTranslation } from 'react-i18next';
import { Modal, Combobox, type ComboboxOption } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { RiTimeZoneLine } from 'react-icons/ri';
import { TIME_FORMAT_LIST } from '@/assets/ts/timeFormat';
import { IANA_TIMEZONES } from '@/assets/ts/timezones';
import { VscChevronDown } from 'react-icons/vsc';

export interface TimeZoneModalProps {
    isOpen: boolean;
    onClose: ({ timeFormat, timeZone }: { timeFormat: string; timeZone: string }) => void;
    formatInitValue: string;
    zoneInitValue: string;
    /** Offered before the lists. */
    formats?: ComboboxOption[];
    zones?: ComboboxOption[];
    className?: string;
}

// The dropdowns open in a portal, so each option carries a feature-qualified test ID keyed by its value.
const FORMAT_OPTIONS = TIME_FORMAT_LIST.map((aOption) => ({ ...aOption, testId: `time-format-${encodeURIComponent(aOption.value)}` }));
const ZONE_OPTIONS = IANA_TIMEZONES.map((aOption) => ({ ...aOption, testId: `time-zone-${encodeURIComponent(aOption.value)}` }));

export const TimeZoneModal = ({ isOpen, onClose, formatInitValue = '2006-01-02 15:04:05', zoneInitValue = 'LOCAL', formats, zones, className }: TimeZoneModalProps) => {
    const { t } = useTranslation();
    const [sTimeFormat, setTimeFormat] = useState(formatInitValue ?? '2006-01-02 15:04:05');
    const [sTimeZone, setTimeZone] = useState(zoneInitValue ?? 'LOCAL');

    // The modal stays mounted between openings, so a pick left by Cancel was still selected next time and Apply then
    // applied it (F-176). Each opening starts from the values in use.
    useEffect(() => {
        if (!isOpen) return;
        setTimeFormat(formatInitValue ?? '2006-01-02 15:04:05');
        setTimeZone(zoneInitValue ?? 'LOCAL');
    }, [isOpen, formatInitValue, zoneInitValue]);

    const handleClose = () => {
        onClose({ timeFormat: formatInitValue, timeZone: zoneInitValue });
    };
    const handleSave = () => {
        onClose({ timeFormat: sTimeFormat, timeZone: sTimeZone });
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={handleClose} className={className} data-testid="time-format-modal">
            <Modal.Header>
                <Modal.Title>
                    <RiTimeZoneLine size={16} />
                    <span>{t('timezone.title.label')}</span>
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Combobox.Root label={t('timezone.format.label')} labelPosition="left" options={formats ? [...formats, ...FORMAT_OPTIONS] : FORMAT_OPTIONS} value={sTimeFormat} onChange={setTimeFormat} placeholder={t('timezone.format-placeholder.label')}>
                    <Combobox.Input data-testid="format" />
                    <Combobox.Trigger icon={<VscChevronDown size={14} />} />
                    <Combobox.Dropdown>
                        <Combobox.List />
                    </Combobox.Dropdown>
                </Combobox.Root>
                <Combobox.Root label={t('timezone.zone.label')} labelPosition="left" options={zones ? [...zones, ...ZONE_OPTIONS] : ZONE_OPTIONS} value={sTimeZone} onChange={setTimeZone} placeholder={t('timezone.zone-placeholder.label')}>
                    <Combobox.Input data-testid="zone" />
                    <Combobox.Trigger icon={<VscChevronDown size={14} />} />
                    <Combobox.Dropdown>
                        <Combobox.List />
                    </Combobox.Dropdown>
                </Combobox.Root>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm onClick={handleSave} data-testid="apply">{t('common.apply.label')}</Modal.Confirm>
                <Modal.Cancel onClick={handleClose} data-testid="cancel">{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
