import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeBridgeError } from '@/components/tagAnalyzer/application/localizeBridgeError';
import { useTranslation } from 'react-i18next';
import { Page, Toast } from '@/design-system/components';
import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { createTagAnalyzerBoardFromTagSet, TAG_ANALYZER_BRIDGE_APP_NAME } from '@/components/tagAnalyzer/application/adapters';
import { useEffect, useRef, useState } from 'react';
import { VscBook } from 'react-icons/vsc';
import { AppFrameStatus } from './AppFrameStatus';
import { useAppFrameHealth } from './useAppFrameHealth';
import { AppReadmePanel } from './AppReadmePanel';
import { useInstalledReadme } from './useInstalledReadme';
import { pkgPageUrl } from '@/components/side/AppStore/pkgHtml';

interface AppViewProps {
    pAppName: string;
    pIsActiveTab: boolean;
}

export const AppView = ({ pAppName, pIsActiveTab }: AppViewProps) => {
    const { t } = useTranslation();
    const { appendAndSelectTab, allocateTabId } = useTabRuntimeCommands();
    const iframeRef = useRef<HTMLIFrameElement>(null);
    // Mount on first activation, then never unmount. Tearing the iframe down on
    // tab switch destroyed the document, so every package reloaded from scratch
    // on the way back and lost whatever was in memory (SPA route, open socket,
    // form input). Keeping the frame alive makes that free for every package
    // instead of only the few that used to be allow-listed.
    const [sMounted, setMounted] = useState<boolean>(pIsActiveTab);
    // Drawer state is per package and survives tab switches for free: this
    // component mounts once and never unmounts (see the note above `sMounted`),
    // so coming back to a package finds its README exactly as it was left.
    const [sReadmeOpen, setReadmeOpen] = useState<boolean>(false);
    const readme = useInstalledReadme(pAppName);
    // The frame's address carries the installed version (pkgPageUrl), so the frame
    // waits for that read — it is the same one the README button waits for.
    const sFrameUrl = readme.loading ? '' : `${window.location.origin}${pkgPageUrl(pAppName, 'main.html', readme.version)}`;
    // Inspect only while the tab is on screen: a frame parked behind another tab
    // is not painted, and probing it there yields false verdicts.
    const health = useAppFrameHealth(iframeRef, { enabled: sMounted && pIsActiveTab && !!sFrameUrl, resetKey: pAppName });

    useEffect(() => {
        if (pIsActiveTab) setMounted(true);
    }, [pIsActiveTab]);

    useEffect(() => {
        if (pAppName !== TAG_ANALYZER_BRIDGE_APP_NAME) return;

        const handleMessage = (aEvent: MessageEvent) => {
            if (!pIsActiveTab) return;
            if (aEvent.origin !== window.location.origin) return;
            if (aEvent.source !== iframeRef.current?.contentWindow) return;

            const sResult = createTagAnalyzerBoardFromTagSet(aEvent.data, pAppName);
            if (sResult.status === 'ignored') return;
            if (sResult.status === 'error') {
                showTranslatedToast(Toast.error, t => localizeBridgeError(sResult.issue, t));
                return;
            }

            appendAndSelectTab({ ...sResult.board, id: allocateTabId() });
        };

        window.addEventListener('message', handleMessage);
        return () => window.removeEventListener('message', handleMessage);
    }, [pAppName, pIsActiveTab, appendAndSelectTab, allocateTabId, t]);

    return (
        <Page>
            <Page.Header>
                {/* THE README MOVES HERE ONCE A PACKAGE IS INSTALLED. Before install it
                    is the substance of the `PKG:` detail tab; after install the package
                    has its own app, and the README becomes reference material you want
                    open BESIDE what you are doing rather than instead of it.

                    Offered only when there is one to show — `useInstalledReadme` has
                    already read `/public/{name}/README.md`, so a package that ships
                    none gets no button instead of a button onto an empty panel. */}
                {readme.readme && (
                    <button
                        type="button"
                        className={`app-view-readme-toggle${sReadmeOpen ? ' app-view-readme-toggle--on' : ''}`}
                        aria-pressed={sReadmeOpen}
                        title={t(sReadmeOpen ? 'app-readme.hide.label' : 'app-readme.show.label')}
                        onClick={() => setReadmeOpen((prev) => !prev)}
                    >
                        <VscBook size={13} />
                        README
                    </button>
                )}
            </Page.Header>
            <Page.Body fullHeight style={{ overflow: 'hidden', height: '100%' }}>
                {sMounted && sFrameUrl && (
                    <div className="app-view-stack">
                        <div className="app-frame">
                            <iframe ref={iframeRef} src={sFrameUrl} title={t('app-frame.frame.title', { name: pAppName })} data-testid={`app-frame-${encodeURIComponent(pAppName)}`} />
                            {pIsActiveTab && <AppFrameStatus pAppName={pAppName} pHealth={health} />}
                        </div>
                        {sReadmeOpen && readme.readme && (
                            <AppReadmePanel
                                pAppName={pAppName}
                                pReadme={readme.readme}
                                pVersion={readme.version}
                                onClose={() => setReadmeOpen(false)}
                            />
                        )}
                    </div>
                )}
            </Page.Body>
        </Page>
    );
};
