import { useTranslation } from 'react-i18next';
import './AppFrameStatus.scss';
import { useEffect, useState } from 'react';
import { VscWarning } from 'react-icons/vsc';
import { Loader } from '@/components/loader';
import type { AppFrameHealth } from './useAppFrameHealth';

const MAX_LISTED_RESOURCES = 5;

/**
 * The cover itself is up from the first paint (see below), but the spinner only
 * joins it once the frame is genuinely slow — a normal load clears well inside
 * this window, so switching tabs never flashes a spinner.
 */
const SPINNER_DELAY_MS = 2500;

interface AppFrameStatusProps {
    pAppName: string;
    pHealth: AppFrameHealth;
    /** Tight layouts (the side panel) hide the resource list and shrink the text. */
    pCompact?: boolean;
}

export const AppFrameStatus = ({ pAppName, pHealth, pCompact = false }: AppFrameStatusProps) => {
    const { t } = useTranslation();
    const { status, failure, failedResources, reload } = pHealth;
    const [sShowSpinner, setShowSpinner] = useState<boolean>(false);

    useEffect(() => {
        if (status !== 'loading') {
            setShowSpinner(false);
            return;
        }
        const sTimer = window.setTimeout(() => setShowSpinner(true), SPINNER_DELAY_MS);
        return () => window.clearTimeout(sTimer);
    }, [status]);

    // A document with no stylesheet of its own paints on the browser's white
    // canvas, which flashes against the dark app before the verdict lands. The
    // cover is opaque from the first frame so that white is never seen; it is
    // the same colour as an empty tab, so a healthy app just reveals itself.
    if (status === 'loading') {
        return (
            <div className={`app-frame-overlay${pCompact ? ' app-frame-overlay--compact' : ''}`}>
                {sShowSpinner && (
                    <>
                        <Loader width="24px" height="24px" />
                        <span className="app-frame-overlay__spinner-text">{t('app-frame.loading.label', { name: pAppName })}</span>
                    </>
                )}
            </div>
        );
    }

    if (status !== 'error' || !failure) return null;

    const sListed = failedResources.slice(0, MAX_LISTED_RESOURCES);
    const sHidden = failedResources.length - sListed.length;

    return (
        <div className={`app-frame-overlay${pCompact ? ' app-frame-overlay--compact' : ''}`}>
            <VscWarning className="app-frame-overlay__icon" size={pCompact ? 20 : 28} />
            <span className="app-frame-overlay__title">{t(`app-frame.${failure}.title`)}</span>
            <p className="app-frame-overlay__desc">{t(`app-frame.${failure}.description`)}</p>
            {sListed.length > 0 && (
                <ul className="app-frame-overlay__resources">
                    {sListed.map((aUrl) => (
                        <li key={aUrl} title={aUrl}>
                            {aUrl}
                        </li>
                    ))}
                    {sHidden > 0 && <li className="app-frame-overlay__resources-more">{t('app-frame.more.label', { count: sHidden })}</li>}
                </ul>
            )}
            <button type="button" className="app-frame-overlay__btn app-frame-overlay__btn--primary" onClick={reload}>
                {t('app-frame.reload.label')}
            </button>
        </div>
    );
};
