import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
// Shared pieces for the certificate and API-token detail views. Both credentials answer the same
// three questions — what is it, how long does it have left, and how do I use it — so they share the
// header, the validity bar and the fact cards rather than drifting apart.
import moment from 'moment';
import { CopyButton } from '@/design-system/components';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import styles from './detail.module.scss';
import { expiryState, type ExpiryState } from './expiryState';

export { expiryState, type ExpiryState };

const DAY = 24 * 60 * 60;

export const asDate = (aUnixSec: number): string => (aUnixSec ? moment.unix(aUnixSec).format('YYYY-MM-DD') : '—');
export const asDateTime = (aUnixSec: number): string => (aUnixSec ? moment.unix(aUnixSec).format('YYYY-MM-DD HH:mm:ss') : '—');

/**
 * Compact duration: exact days while that is the number a person acts on, then months, then years.
 * "412d left" tells nobody anything; "1.1y left" does.
 */
export const humanizeSpan = (aSeconds: number, t?: TFunction): string => {
    const sDays = Math.floor(Math.max(aSeconds, 0) / DAY);
    if (sDays <= 0) return t ? t('credential-duration.under-day.label') : 'under a day';
    if (sDays < 45) return t ? t('credential-duration.days.label', { value: sDays }) : `${sDays}d`;
    const sMonths = Math.round(sDays / 30.44);
    if (sMonths < 18) return t ? t('credential-duration.months.label', { value: sMonths }) : `${sMonths}mo`;
    const sYears = sDays / 365.25;
    // a value that rounds cleanly reads as "10y", not "10.0y"
    const sValue = Math.abs(sYears - Math.round(sYears)) < 0.05 ? String(Math.round(sYears)) : sYears.toFixed(1);
    return t ? t('credential-duration.years.label', { value: sValue }) : `${sValue}y`;
};

/** state pill; renders nothing while the credential is healthy so it stays an exception marker */
export const StatusBadge = ({ pState, pNotAfter }: { pState: ExpiryState; pNotAfter: number }) => {
    const { t } = useTranslation();
    if (pState === 'ok') return null;
    const sLeft = humanizeSpan(pNotAfter - Date.now() / 1000, t);
    return (
        <span className={`${styles.badge} ${styles[`badge--${pState}`]}`}>
            <span className={styles.badgeDot} />
            {pState === 'expired' ? t('credential-ui.expired.label') : t('credential-ui.expiring.label', { duration: sLeft })}
        </span>
    );
};

/**
 * Lifetime spent vs left. The bar carries the proportion, the label carries the number — a bar alone
 * cannot say whether the sliver on the right is a week or a year.
 */
export const ValidityBar = ({ pFrom, pTo, pState }: { pFrom: number; pTo: number; pState: ExpiryState }) => {
    const { t } = useTranslation();
    const sNow = Date.now() / 1000;
    const sTotal = Math.max(pTo - pFrom, 1);
    const sElapsed = Math.min(Math.max(sNow - pFrom, 0), sTotal);
    const sPercent = Math.round((sElapsed / sTotal) * 100);
    const sLeftLabel = pState === 'expired' ? t('credential-ui.expired-lower.label') : t('credential-ui.remaining.label', { remaining: humanizeSpan(pTo - sNow, t), total: humanizeSpan(sTotal, t) });
    return (
        <>
            <div className={styles.validityHead}>
                <span className={styles.validityLabel}>
                    <span className={styles.validityTitle}>{t('credential-ui.validity.label')}</span>
                    <span className={styles.validityLeft}>{sLeftLabel}</span>
                </span>
                <span className={styles.validityRange}>
                    {asDate(pFrom)} → {asDate(pTo)}
                </span>
            </div>
            <div className={styles.bar} role="img" aria-label={t('credential-ui.elapsed.label', { percent: sPercent })}>
                <div className={`${styles.barFill} ${pState !== 'ok' ? styles[`barFill--${pState}`] : ''}`} style={{ width: `${sPercent}%` }} />
            </div>
        </>
    );
};

export const FactRow = ({ pLabel, pValue, pTone, pMono, pCopy }: { pLabel: string; pValue: string; pTone?: ExpiryState; pMono?: boolean; pCopy?: boolean }) => {
    const { t } = useTranslation();
    return (
    <div className={styles.factRow}>
        <span className={styles.factLabel}>{pLabel}</span>
        <span className={styles.factValueRow}>
            <span className={`${styles.factValue} ${pMono ? styles.mono : ''} ${pTone && pTone !== 'ok' ? styles[`factValue--${pTone}`] : ''}`}>{pValue}</span>
            {/* ghost/icon so the affordance sits beside the value instead of becoming a primary action */}
            {pCopy && <CopyButton size="icon" variant="ghost" onClick={() => ClipboardCopy(pValue)} aria-label={t('credential-ui.copy.label', { label: pLabel })} />}
        </span>
    </div>
    );
};

export const UsageBlock = ({ pWhere, pCode }: { pWhere: string; pCode: string }) => {
    const { t } = useTranslation();
    return (
    <>
        <div className={styles.usageHead}>
            <span className={styles.usageTitle}>{t('credential-ui.used-for.label')}</span>
            <span className={styles.usageWhere}>{pWhere}</span>
        </div>
        <div className={styles.code}>{pCode}</div>
    </>
    );
};

export { styles as detailStyles };
