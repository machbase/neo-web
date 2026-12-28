import { useTranslation } from 'react-i18next';
import { LuCheck, LuDownload, LuInfo } from 'react-icons/lu';
import { NEO_RELEASES_URL, type NeoUpdateStatus } from '@/api/repository/neoUpdate';
import styles from './WorkspaceNav.module.scss';

// The server's version under the logo (it was the side panel's top line): the version alone, then
// "latest" with a check, or the newer version with a download mark. Opens the release notes.
// Icons only: one icon button — info, or the accent's download when a newer version is out.

export interface NavVersionProps {
    pVersion?: string;
    pStatus?: NeoUpdateStatus;
    pMini: boolean;
    /** The menu's tooltip, for icons only. */
    pTooltipId: string;
}

/** What the version line says to a screen reader and in its tooltip. */
const versionLabel = (aVersion: string | undefined, aStatus: NeoUpdateStatus | undefined): string => {
    const sName = aVersion ? `Machbase-neo ${aVersion}` : 'Machbase-neo';
    if (aStatus?.state === 'update-available' && aStatus.latestVersion) return `${sName}, new version ${aStatus.latestVersion} available, open release page`;
    if (aStatus?.state === 'latest') return `${sName}, latest version, open release page`;
    return `${sName}, open release page`;
};

const openReleases = () => {
    window.open(NEO_RELEASES_URL, '_blank', 'noopener,noreferrer');
};

export const NavVersion = ({ pVersion, pStatus, pMini, pTooltipId }: NavVersionProps) => {
    const { t } = useTranslation();
    const sUpdate = pStatus?.state === 'update-available' && !!pStatus.latestVersion;
    const sLatest = pStatus?.state === 'latest';
    const sLabel = versionLabel(pVersion, pStatus);

    if (pMini)
        return (
            <div className={styles.versionMini}>
                <button
                    type="button"
                    className={sUpdate ? `${styles.iconButton} ${styles.versionNew}` : styles.iconButton}
                    onClick={openReleases}
                    aria-label={sLabel}
                    data-testid="workspace-nav-version"
                    data-tooltip-id={pTooltipId}
                    data-tooltip-content={sLabel}
                >
                    {sUpdate ? <LuDownload size={16} aria-hidden="true" /> : <LuInfo size={16} aria-hidden="true" />}
                </button>
            </div>
        );

    return (
        <button type="button" className={styles.version} onClick={openReleases} aria-label={sLabel} title={sLabel} data-testid="workspace-nav-version">
            <span className={styles.versionText}>{pVersion ?? 'Machbase-neo'}</span>
            {sLatest ? (
                <span className={styles.versionLatest}>
                    <LuCheck size={12} aria-hidden="true" />
                    {t('side-version.latest.label')}
                </span>
            ) : null}
            {sUpdate ? (
                <span className={styles.versionUpdate}>
                    <LuDownload size={12} aria-hidden="true" />
                    <span>{pStatus?.latestVersion}</span>
                </span>
            ) : null}
        </button>
    );
};
