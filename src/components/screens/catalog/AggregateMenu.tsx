import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { LuCheck, LuSlidersHorizontal } from 'react-icons/lu';
import { Button, Menu } from '@/design-system/components';
import type { CatalogColumn, CatalogRange } from '@/api/repository/catalog';
import { AGGREGATES, COMPARES, DAY_BEFORE, INTERVALS, isIntervalUsable, type ChartSettings } from './catalogModel';
import styles from './Catalog.module.scss';

export interface AggregateMenuProps {
    settings: ChartSettings;
    values: readonly CatalogColumn[];
    range?: CatalogRange;
    /** A distance axis has neither these intervals nor a day before. */
    isTime: boolean;
    onChange: (aChange: Partial<ChartSettings>) => void;
}

export const AggregateMenu = ({ settings, values, range, isTime, onChange }: AggregateMenuProps) => {
    const { t } = useTranslation();
    const sAggregates = {
        band: t('workspace.catalog.band.label'),
        avg: t('workspace.catalog.average.label'),
        min: t('workspace.catalog.minimum.label'),
        max: t('workspace.catalog.maximum.label'),
    };
    const intervalLabel = (aInterval: number) => {
        if (!aInterval) return t('workspace.catalog.auto.label');
        const sMinutes = aInterval / 60_000;
        if (sMinutes < 1) return t('workspace.catalog.seconds.label', { count: aInterval / 1000 });
        return sMinutes < 60 ? t('workspace.catalog.minutes.label', { count: sMinutes }) : t('workspace.catalog.hours.label', { count: sMinutes / 60 });
    };
    const compareLabel = (aCompare: number) =>
        !aCompare
            ? t('workspace.catalog.compare-none.label')
            : aCompare === DAY_BEFORE
              ? t('workspace.catalog.compare-day.label')
              : t('workspace.catalog.compare-week.label');
    const group = <K extends keyof ChartSettings>(
        aTitle: string,
        aKey: K,
        aOptions: readonly { value: ChartSettings[K]; label: string }[],
        aIsOff?: (aValue: ChartSettings[K]) => boolean,
    ): ReactNode => (
        <div role="group" aria-label={aTitle}>
            <h4 className={styles.menuTitle}>{aTitle}</h4>
            {aOptions.map(({ value, label }) => (
                <Menu.Item
                    key={String(value)}
                    aria-pressed={settings[aKey] === value}
                    disabled={aIsOff?.(value)}
                    rightIcon={settings[aKey] === value ? <LuCheck size={14} /> : undefined}
                    onClick={() => onChange({ [aKey]: value })}
                    data-testid={`catalog-${aKey}-${value}`}
                >
                    {label}
                </Menu.Item>
            ))}
        </div>
    );
    return (
        <Menu.Root>
            <Menu.Trigger>
                {(aIsOpen) => (
                    <Button
                        variant="secondary"
                        size="sm"
                        className={`${styles.button} ${styles.collapses}`}
                        icon={<LuSlidersHorizontal size={15} />}
                        aria-label={t('workspace.catalog.aggregate-compare.label')}
                        title={t('workspace.catalog.aggregate-compare.label')}
                        aria-haspopup="menu"
                        aria-expanded={aIsOpen}
                        data-testid="catalog-aggregate"
                    >
                        <span>{t('workspace.catalog.aggregate-compare.label')}</span>
                    </Button>
                )}
            </Menu.Trigger>
            <Menu.Content align="right" keyboard className={styles.longMenu} data-testid="catalog-aggregate-menu">
                {values.length > 1 ? (
                    <>
                        {group(
                            t('workspace.catalog.value.label'),
                            'value',
                            values.map(({ name }) => ({ value: name, label: name })),
                        )}
                        <Menu.Divider />
                    </>
                ) : null}
                {group(
                    t('workspace.catalog.aggregate.label'),
                    'aggregate',
                    AGGREGATES.map((value) => ({ value, label: sAggregates[value] })),
                )}
                {isTime ? (
                    <>
                        <Menu.Divider />
                        {group(
                            t('workspace.catalog.interval.label'),
                            'interval',
                            INTERVALS.map((value) => ({ value, label: intervalLabel(value) })),
                            (aValue) => !range || !isIntervalUsable(aValue, range),
                        )}
                        <Menu.Divider />
                        {group(
                            t('workspace.catalog.compare.label'),
                            'compare',
                            COMPARES.map((value) => ({ value, label: compareLabel(value) })),
                        )}
                    </>
                ) : null}
            </Menu.Content>
        </Menu.Root>
    );
};
