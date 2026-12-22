import { useTranslation } from 'react-i18next';
import { AppStoreSide } from './AppStore';
import { BridgeSide } from './Bridge';
import { DBExplorer } from './DBExplorer/DBExplorer';
import { FileExplorer } from './FileExplorer';
import { LibrarySide } from './Library';
import { ReferenceSide } from './Reference';
import { SecurityKeySide } from './SecurityKey';
import { ErrorBoundary, Side } from '@/design-system/components';
import { TimerSide } from './Timer';
import { ShellSide } from './Shell';
import { NEW_PANELS, panelTitle, type PanelId } from '@/components/workspaceNav/menu';
import styles from './WorkspacePanel.module.scss';

/** A new side panel (a workspace screen's list): for now a placeholder under the frame's title row. */
const WorkspacePanel = ({ pId }: { pId: PanelId }) => {
    const { t } = useTranslation();
    return (
        <section className={styles.panel} aria-label={panelTitle(pId, t)} data-testid={`side-panel-${pId}`}>
            <div className={styles.body}>{t('workspace.pending.message')}</div>
        </section>
    );
};

export const SidePanel = ({
    pGetInfo,
    pSavedPath,
    pSelectedExtension,
    pOnClose,
}: {
    pGetInfo: any;
    pSavedPath: any;
    pSelectedExtension: any;
    /** Closes the side bar: the title row's close button. */
    pOnClose?: (event: React.MouseEvent) => void;
}) => {
    const { t } = useTranslation();
    return (
        // Every panel under the same title row, named as the menu item that opens it (the server's version, once
        // this panel's top line, is the menu's now).
        <Side.Root title={panelTitle(pSelectedExtension as PanelId, t)} onClose={pOnClose}>
            {/* The explorer stays mounted and hides itself while another panel is open; this wrapper hides
                its error card the same way, or the card would sit on top of whichever panel is showing. */}
            <div style={{ display: pSelectedExtension === 'EXPLORER' ? 'contents' : 'none' }}>
                <ErrorBoundary name="side:EXPLORER" variant="region">
                    <FileExplorer pGetInfo={pGetInfo} pSavedPath={pSavedPath} pDisplay={pSelectedExtension === 'EXPLORER'} />
                </ErrorBoundary>
            </div>
            {/* One boundary for whichever panel is showing; the key gives each its own, as mounting it does. */}
            <ErrorBoundary key={pSelectedExtension} name={`side:${pSelectedExtension}`} variant="region">
                {pSelectedExtension === 'DBEXPLORER' && <DBExplorer />}
                {pSelectedExtension === 'SHELL' && <ShellSide />}
                {pSelectedExtension === 'BRIDGE' && <BridgeSide />}
                {pSelectedExtension === 'TIMER' && <TimerSide />}
                {pSelectedExtension === 'KEY' && <SecurityKeySide />}
                {pSelectedExtension === 'APPSTORE' && <AppStoreSide />}
                {pSelectedExtension === 'REFERENCE' && <ReferenceSide />}
                {pSelectedExtension === 'LIBRARY' && <LibrarySide />}
                {pSelectedExtension !== 'LIBRARY' && (NEW_PANELS as readonly string[]).includes(pSelectedExtension) && <WorkspacePanel pId={pSelectedExtension} />}
            </ErrorBoundary>
        </Side.Root>
    );
};
