import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuTimer } from 'react-icons/lu';
import { IconButton, Input, Modal } from '@/design-system/components';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { formatDuration, formatPlace, formatRange, fromTimeInput, localZone, presetLabel, PRESETS, toTimeInput, type Period } from './catalogModel';
import type { TableState } from './useTableData';
import dialog from '../shared/Dialog.module.scss';
import styles from './Catalog.module.scss';

type PeriodBarProps = Pick<TableState, 'period' | 'range' | 'zoom' | 'setPeriod' | 'setZoom'> & { axis: CatalogAxis['kind'] };

/** The button's name, and the title of what it opens. */
const setLabel = (aAxis: CatalogAxis['kind'], t: TFunction) => (aAxis === 'time' ? t('workspace.catalog.set-period.label') : t('workspace.catalog.set-range.label'));

/** The period: one that counts back from the newest row, one typed in, or the part dragged over on the chart. */
export const PeriodBar = ({ axis, period, range, zoom, setPeriod, setZoom }: PeriodBarProps) => {
    const { t } = useTranslation();
    const [sIsTyping, setIsTyping] = useState(false);
    const sSetLabel = setLabel(axis, t);
    const sTyped = Array.isArray(period) ? (period as CatalogRange) : undefined;
    const sPart = zoom ?? sTyped;
    const sPresets: readonly { value: Period; label: string }[] =
        axis === 'time'
            ? PRESETS.map(({ value }) => ({ value, label: presetLabel(value) }))
            : [{ value: 'all', label: t('workspace.catalog.whole-range.label') }];
    return (
        <>
            <div className={styles.period}>
                <div className={styles.segments} role="group" aria-label={axis === 'time' ? t('workspace.catalog.period.aria-label') : t('workspace.catalog.range.label')}>
                    {sPresets.map(({ value, label }) => (
                        <button
                            key={String(value)}
                            type="button"
                            aria-pressed={!sPart && period === value}
                            onClick={() => setPeriod(value)}
                            data-testid={`catalog-period-${value}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <IconButton
                    variant="ghost"
                    size="icon"
                    className={styles.smallIcon}
                    icon={<LuTimer size={16} />}
                    aria-label={sSetLabel}
                    title={sSetLabel}
                    onClick={() => setIsTyping(true)}
                    data-testid="catalog-period-set"
                />
            </div>
            {sPart ? (
                <span className={styles.part} data-testid="catalog-part">
                    {formatRange(axis, sPart)}
                    <button
                        type="button"
                        className={styles.link}
                        onClick={() => (zoom ? setZoom(undefined) : setPeriod(axis === 'time' ? '1h' : 'all'))}
                        data-testid="catalog-part-reset"
                    >
                        {t('workspace.catalog.reset.label')}
                    </button>
                </span>
            ) : null}
            {sIsTyping ? (
                <PeriodModal
                    axis={axis}
                    range={zoom ?? range}
                    onClose={() => setIsTyping(false)}
                    onApply={(aRange) => {
                        setPeriod(aRange);
                        setIsTyping(false);
                    }}
                />
            ) : null}
        </>
    );
};

const PeriodModal = ({
    axis,
    range,
    onClose,
    onApply,
}: {
    axis: CatalogAxis['kind'];
    range?: CatalogRange;
    onClose: () => void;
    onApply: (aRange: CatalogRange) => void;
}) => {
    const { t } = useTranslation();
    const sIsTime = axis === 'time';
    const [sStart, sEnd] = range ?? [Date.now() - PRESETS[0].span, Date.now()];
    // up to the whole second the newest row is in
    const [sFrom, setFrom] = useState(sIsTime ? toTimeInput(sStart) : String(sStart));
    const [sTo, setTo] = useState(sIsTime ? toTimeInput(Math.ceil(sEnd / 1000) * 1000) : String(sEnd));
    const read = (aText: string) => (sIsTime ? fromTimeInput(aText) : aText.trim() ? Number(aText) : NaN);
    const sRange: CatalogRange = [read(sFrom), read(sTo)];
    const sProblem = sRange.some(Number.isNaN)
        ? t('workspace.catalog.period-missing.error')
        : sRange[1] <= sRange[0]
          ? t('workspace.catalog.period-order.error')
          : sIsTime && sRange[0] >= Date.now()
            ? t('workspace.catalog.period-future.error')
            : '';
    const field = (label: string, value: string, set: (aText: string) => void, testId: string) => (
        <Input
            fullWidth
            label={label}
            type={sIsTime ? 'datetime-local' : 'number'}
            step={sIsTime ? 1 : 'any'}
            value={value}
            onChange={(aEvent) => set(aEvent.target.value)}
            data-testid={testId}
        />
    );
    return (
        <Modal.Root
            isOpen
            onClose={onClose}
            className={`${styles.dialog} ${styles.wide} ${dialog.ground}`}
            data-testid="catalog-period-modal"
            onKeyDown={(aEvent) => aEvent.key === 'Enter' && (aEvent.target as HTMLElement).tagName === 'INPUT' && !sProblem && onApply(sRange)}
        >
            <Modal.Header>
                <Modal.Title>{setLabel(axis, t)}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={styles.two}>
                    {field(t('workspace.catalog.start.label'), sFrom, setFrom, 'catalog-period-from')}
                    {field(t('workspace.catalog.end.label'), sTo, setTo, 'catalog-period-to')}
                </div>
                {sProblem ? (
                    <p className={styles.problem} role="alert">
                        {sProblem}
                    </p>
                ) : (
                    <p className={styles.quiet}>
                        {sIsTime
                            ? `${formatDuration(sRange[1] - sRange[0])} · ${localZone()}`
                            : t('workspace.format.wide.label', { value: formatPlace('distance', sRange[1] - sRange[0]) })}
                    </p>
                )}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm disabled={!!sProblem} onClick={() => onApply(sRange)} data-testid="catalog-period-apply">
                    {t('common.apply.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
