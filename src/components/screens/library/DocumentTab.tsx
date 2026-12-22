import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetRecoilState } from 'recoil';
import { LuInfo, LuTriangleAlert } from 'react-icons/lu';
import { getWorkspaceDocContent, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { Button, Toast } from '@/design-system/components';
import { useTabById, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryTabDialog } from '@/recoil/library';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { docLinkOf, type DocLink } from './docTab';
import { useDocTab, useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';
import { useOpenDocument } from './useOpenDocument';
import { workspaceFailureText } from './workspaceFailure';
import styles from './DocumentTab.module.scss';

// What an editor shows of the document its tab holds (#1610): the version it is at, and that a newer one is there.

/** The version the tab's content was taken from. Leads to the document's versions; nothing in any other tab. */
export const DocumentVersion = ({ tabId }: { tabId: string }) => {
    const sLink = docLinkOf(useTabById(tabId));
    return sLink ? <VersionButton link={sLink} /> : null;
};

const VersionButton = ({ link }: { link: DocLink }) => {
    const { t } = useTranslation();
    const showDocument = useShowDocument();
    return (
        <button
            type="button"
            className={styles.version}
            title={t('workspace.library.tab.version.tooltip')}
            aria-label={t('workspace.library.tab.version.aria-label', { version: link.version })}
            onClick={() => showDocument(link.id)}
            data-testid="document-version"
        >
            {`v${link.version}`}
        </button>
    );
};

/** Opens the newer version of a tab's document. A tab with nothing of its own to keep gives way to it. */
export const useOpenNewer = (aTabId: string, aIsClean: boolean) => {
    const openDocument = useOpenDocument();
    const { closeTab } = useTabRuntimeCommands();
    const [sIsOpening, setIsOpening] = useState(false);
    const open = async (aLatest: WorkspaceDoc) => {
        if (sIsOpening) return;
        setIsOpening(true);
        const sResult = await getWorkspaceDocContent(aLatest.id, aLatest.version).catch(() => undefined);
        setIsOpening(false);
        if (!sResult) return;
        if (!sResult.ok)
            return void showTranslatedToast(
                Toast.error,
                (t) => t('workspace.library.open-version.error', { version: aLatest.version, reason: workspaceFailureText(sResult, t) }),
                { id: 'workspace-open' },
            );
        openDocument(aLatest, aLatest.version, sResult.data);
        if (aIsClean) closeTab(aTabId);
    };
    return { open, isOpening: sIsOpening };
};

/** `daily.sql` as `daily copy.sql`, or `daily copy 2.sql` once that is taken. */
const copyName = (aName: string, aTaken: readonly string[]) => {
    const sDot = aName.lastIndexOf('.');
    const [sBase, sEnd] = sDot > 0 ? [aName.slice(0, sDot), aName.slice(sDot)] : [aName, ''];
    for (let i = 1; ; i++) {
        const sCopy = `${sBase} copy${i > 1 ? ` ${i}` : ''}${sEnd}`;
        if (!aTaken.includes(sCopy)) return sCopy;
    }
};

/** Shown when the tab's document has moved on without it, or is gone. `over`: it stands over an editor that fills its panel. */
export const DocumentBand = ({ tabId, over }: { tabId: string; over?: boolean }) => (docLinkOf(useTabById(tabId)) ? <Band tabId={tabId} over={over} /> : null);

const Band = ({ tabId, over }: { tabId: string; over?: boolean }) => {
    const { t } = useTranslation();
    const sTab = useTabById(tabId);
    const sLink = docLinkOf(sTab);
    const { docs, loadedAt, loading } = useLibrary();
    const { relink } = useDocTab();
    const setDialog = useSetRecoilState(gLibraryTabDialog);
    const sLatest = sLink && docs.find((aDoc) => aDoc.id === sLink.id);
    const sIsGone = !!sLink && !sLatest && loadedAt !== undefined && !loading;
    const sIsClean = !!sTab && isBoardSaved(sTab);
    const newer = useOpenNewer(tabId, sIsClean);
    if (!sTab || !sLink || (!sIsGone && (!sLatest || sLatest.version <= sLink.version))) return null;

    // nothing to lose: it only tells
    const sIsNotice = !sIsGone && sIsClean;
    return (
        <div className={`${styles.band} ${sIsNotice ? styles.notice : ''} ${over ? styles.over : ''}`} role="status" data-testid="document-band">
            {sIsNotice ? <LuInfo size={16} aria-hidden /> : <LuTriangleAlert size={16} aria-hidden />}
            {sLatest ? (
                <>
                    <p>
                        <b>{t('workspace.library.tab.newer.title', { version: sLatest.version })}</b>{' '}
                        {t(sIsClean ? 'workspace.library.tab.newer-clean.body' : 'workspace.library.tab.newer-edited.body', { version: sLink.version })}
                    </p>
                    {sIsClean ? null : (
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                                setDialog({
                                    kind: 'add',
                                    tabId,
                                    name: copyName(
                                        sTab.name,
                                        docs.map(({ name }) => name),
                                    ),
                                })
                            }
                            data-testid="document-band-copy"
                        >
                            {t('workspace.library.tab.save-copy.label')}
                        </Button>
                    )}
                    <Button size="sm" variant="secondary" loading={newer.isOpening} onClick={() => void newer.open(sLatest)} data-testid="document-band-open">
                        {t('workspace.library.tab.open-version.label', { version: sLatest.version })}
                    </Button>
                    {sIsClean ? null : (
                        <Button size="sm" variant="secondary" onClick={() => relink(tabId, sLatest)} data-testid="document-band-keep">
                            {t('workspace.library.tab.keep.label')}
                        </Button>
                    )}
                </>
            ) : (
                <>
                    <p>
                        <b>{t('workspace.library.tab.deleted.title')}</b> {t('workspace.library.tab.deleted.body')}
                    </p>
                    <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'add', tabId })} data-testid="document-band-add">
                        {t('workspace.library.tab.save-new.label')}
                    </Button>
                </>
            )}
        </div>
    );
};
