import { LuChevronRight, LuTriangleAlert, LuX } from 'react-icons/lu';
import { createPortal } from 'react-dom';
import moment from 'moment';
import styles from './index.module.scss';
import { SplitPane, Pane } from '../SplitPane';
import { Children, createContext, isValidElement, useContext, useState, useMemo, useEffect } from 'react';
import { Tooltip } from 'react-tooltip';
import { Button } from '../Button';
import { useTranslation } from 'react-i18next';

/** The height a section keeps when it is folded to its name (.sideGroup: 24px and the 7px over it). */
export const SIDE_SECTION_FOLDED = 31;

export interface SideWrapperProps {
    children: React.ReactNode;
    /** The open panel's name: draws the title row. */
    title?: string;
    /** The title row's close button. */
    onClose?: (event: React.MouseEvent) => void;
}

export interface SideHeaderActionsProps {
    /** Leads the title (a status mark). */
    lead?: React.ReactNode;
    children?: React.ReactNode;
}

export interface SideContainerProps {
    'data-testid'?: string;
    children: React.ReactNode;
    style?: React.CSSProperties;
    splitSizes?: number[];
    onSplitChange?: (sizes: number[]) => void;
    defaultSplitSizes?: number[];
}

export interface SideTitleProps {
    children: React.ReactNode;
    style?: React.CSSProperties;
    onClick?: (e: React.MouseEvent) => void;
}

export interface SideCollapseProps {
    children: React.ReactNode;
    pCollapseState: boolean;
    pCallback: (e: React.MouseEvent) => void;
}

export interface SideBoxProps {
    children: React.ReactNode;
    pCollapseState?: boolean;
}

export interface SideListProps {
    children: React.ReactNode;
}

export interface SideItemProps {
    'data-selected'?: string;
    'data-testid'?: string;
    children: React.ReactNode;
    onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
    onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    active?: boolean;
    className?: string;
    /** How far under a top row it is: 14px a step, with a line down from each parent. */
    depth?: number;
    style?: React.CSSProperties;
    tooltip?: string;
    tooltipPlace?: 'top' | 'top-start' | 'top-end' | 'right' | 'right-start' | 'right-end' | 'bottom' | 'bottom-start' | 'bottom-end' | 'left' | 'left-start' | 'left-end';
}

export interface SideItemContentProps {
    children: React.ReactNode;
    style?: React.CSSProperties;
}

export interface SideItemIconProps {
    children: React.ReactNode;
    style?: React.CSSProperties;
    className?: string;
}

export interface SideItemTextProps {
    children: React.ReactNode;
    copyable?: boolean;
    onCopy?: () => void;
    showCopyAlways?: boolean;
    tooltip?: string;
    tooltipPlace?: 'top' | 'top-start' | 'top-end' | 'right' | 'right-start' | 'right-end' | 'bottom' | 'bottom-start' | 'bottom-end' | 'left' | 'left-start' | 'left-end';
    actionSlot?: React.ReactNode;
    copyTooltip?: string;
}

export interface SideItemActionProps {
    children: React.ReactNode;
}

export interface SideItemArrowProps {
    isOpen: boolean;
    className?: string;
}

export interface SideButtonProps {
    icon: React.ReactElement;
}

export interface SideSectionProps {
    children: React.ReactNode;
}

/** Where the title row takes a panel's own buttons; undefined outside a titled Side.Root. */
interface HeaderSlots {
    lead: HTMLElement | null;
    actions: HTMLElement | null;
}
const HeaderSlotsContext = createContext<HeaderSlots | undefined>(undefined);

/**
 * The side frame. With a title it draws the one row every panel shares (#1610): the panel's name, the panel's
 * own buttons (Side.HeaderActions) and Close, the same whichever panel is open. The row is the frame's, so a panel that breaks still has its name and its way out.
 */
const SideWrapper = ({ children, title, onClose }: SideWrapperProps) => {
    const [sLead, setLead] = useState<HTMLElement | null>(null);
    const [sActions, setActions] = useState<HTMLElement | null>(null);
    const sSlots = useMemo(() => (title ? { lead: sLead, actions: sActions } : undefined), [title, sLead, sActions]);

    return (
        <div className={styles.sideWrapper}>
            {title ? (
                <header className={styles.sideHeader} data-testid="side-panel-header">
                    <span className={styles.sideHeaderLead} ref={setLead} />
                    <h2 className={styles.sideHeaderTitle}>{title}</h2>
                    <div className={styles.sideHeaderActions}>
                        <span className={styles.sideHeaderSlot} ref={setActions} />
                        {onClose ? (
                            <Button size="side" variant="ghost" icon={<LuX size={16} />} aria-label="Close panel" isToolTip toolTipContent="Close panel" toolTipPlace="bottom-end" onClick={onClose} data-testid="side-panel-close" />
                        ) : null}
                    </div>
                </header>
            ) : null}
            <div className={styles.sideContent}>
                <HeaderSlotsContext.Provider value={sSlots}>{children}</HeaderSlotsContext.Provider>
            </div>
        </div>
    );
};

/**
 * A panel's buttons, drawn in the frame's title row (New, Refresh…). For a panel with one list: a panel of
 * several sections (Explorer, Security) keeps each section's buttons on its own Side.Collapse row.
 * Drawn in place when the panel is not inside a titled Side.Root.
 */
const SideHeaderActions = ({ lead, children }: SideHeaderActionsProps) => {
    const sSlots = useContext(HeaderSlotsContext);
    if (!sSlots)
        return (
            <>
                {lead}
                {children}
            </>
        );
    return (
        <>
            {sSlots.lead && lead ? createPortal(lead, sSlots.lead) : null}
            {sSlots.actions ? createPortal(children, sSlots.actions) : null}
        </>
    );
};

const SideContainer = ({ 'data-testid': testId, children, style, splitSizes, onSplitChange, defaultSplitSizes }: SideContainerProps) => {
    // Only count direct Side.Section children
    const sections = Children.toArray(children).filter((child) => {
        return isValidElement(child) && (child.type as any) === SideSection;
    });

    const sectionsCount = sections.length;
    const hasSplitPane = sectionsCount >= 2;

    // Memoize initial sizes calculation
    const initialSizes = useMemo(() => {
        if (defaultSplitSizes && defaultSplitSizes.length === sectionsCount) {
            return defaultSplitSizes;
        }
        return Array(sectionsCount).fill(100 / sectionsCount);
    }, [sectionsCount, defaultSplitSizes]);

    const [sizes, setSizes] = useState(initialSizes);

    // Update sizes when sections count or defaultSplitSizes changes
    useEffect(() => {
        if (!splitSizes) {
            setSizes(initialSizes);
        }
    }, [initialSizes, splitSizes]);

    const handleSizeChange = (newSizes: number[]) => {
        setSizes(newSizes);
        onSplitChange?.(newSizes);
    };

    if (hasSplitPane) {
        return (
            <div data-testid={testId} className={styles.sideContainer} style={{ ...style }}>
                <SplitPane className="split-body" sashRender={() => <></>} split="horizontal" sizes={splitSizes || sizes} onChange={handleSizeChange}>
                    {sections.map((section, idx) => (
                        <Pane key={idx} minSize={SIDE_SECTION_FOLDED}>
                            {section}
                        </Pane>
                    ))}
                </SplitPane>
            </div>
        );
    }

    return (
        <div data-testid={testId} className={styles.sideContainer} style={{ ...style }}>
            {children}
        </div>
    );
};

const SideTitle = ({ children, style, onClick }: SideTitleProps) => {
    return (
        <div className={styles.sideGroup} style={style} onClick={onClick}>
            <div className={styles.sideGroupBody}>{children}</div>
        </div>
    );
};

const SideCollapse = ({ children, pCollapseState, pCallback }: SideCollapseProps) => {
    return (
        <div className={styles.sideGroup} onClick={pCallback}>
            <div className={styles.sideGroupBody}>{children}</div>
            <SideItemArrow isOpen={pCollapseState} />
        </div>
    );
};

const SideBox = ({ children, pCollapseState = true }: SideBoxProps) => {
    return <div className={styles.sideBox}>{pCollapseState && children}</div>;
};

const SideList = ({ children }: SideListProps) => {
    return <div className={styles.sideList}>{children}</div>;
};

const SideItem = ({ 'data-testid': testId, 'data-selected': dataSelected, children, onClick, onContextMenu, onMouseEnter, onMouseLeave, active, className, depth = 0, style, tooltip, tooltipPlace = 'top-end' }: SideItemProps) => {
    const customStyle = depth ? ({ ...style, '--side-depth': depth } as React.CSSProperties) : style;
    const rowClass = [styles.sideItem, active && styles.active, depth > 0 && styles.nested, className].filter(Boolean).join(' ');

    // Only generate tooltipId once when component mounts
    const tooltipId = useMemo(() => {
        return tooltip ? `side-item-tooltip-${Math.random().toString(36).substring(2, 9)}` : undefined;
    }, [tooltip]);

    if (!tooltip) {
        return (
            <div
                data-testid={testId}
                data-selected={dataSelected}
                className={rowClass}
                onClick={onClick}
                onContextMenu={onContextMenu}
                onMouseEnter={onMouseEnter}
                onMouseLeave={onMouseLeave}
                style={customStyle}
            >
                {children}
            </div>
        );
    }

    return (
        <>
            <div
                data-testid={testId}
                className={`${rowClass} tooltip-${tooltipId}`}
                onClick={onClick}
                onContextMenu={onContextMenu}
                onMouseEnter={onMouseEnter}
                onMouseLeave={onMouseLeave}
                style={customStyle}
            >
                {children}
            </div>
            <Tooltip className="tooltip-div" place={tooltipPlace} positionStrategy="absolute" anchorSelect={`.tooltip-${tooltipId}`} content={tooltip} delayShow={700} />
        </>
    );
};

const SideItemContent = ({ children, style }: SideItemContentProps) => {
    return <div className={styles.itemContent} style={style}>{children}</div>;
};

const SideItemIcon = ({ children, style, className }: SideItemIconProps) => {
    return <span className={`${styles.itemIcon} ${className || ''}`} style={style}>{children}</span>;
};

const SideItemText = ({ children, copyable, onCopy, showCopyAlways = false, tooltip, tooltipPlace = 'top', actionSlot, copyTooltip }: SideItemTextProps) => {
    const tooltipId = useMemo(() => {
        return tooltip ? `side-item-text-tooltip-${Math.random().toString(36).substring(2, 9)}` : undefined;
    }, [tooltip]);

    if (!copyable || !onCopy) {
        if (!tooltip) {
            return <span className={styles.itemText}>{children}</span>;
        }
        return (
            <>
                <span className={`${styles.itemText} tooltip-${tooltipId}`}>{children}</span>
                <Tooltip
                    className="tooltip-div"
                    place={tooltipPlace}
                    positionStrategy="fixed"
                    anchorSelect={`.tooltip-${tooltipId}`}
                    content={tooltip}
                    delayShow={700}
                    style={{ zIndex: 9999 }}
                />
            </>
        );
    }

    return (
        <div className={`${styles.itemTextWrapper} ${showCopyAlways ? styles.showAlways : ''}`}>
            <span className={`${styles.itemText} ${tooltip ? `tooltip-${tooltipId}` : ''}`}>{children}</span>
            <div className={styles.itemTextCopy}>
                <Button.Copy size="side" variant="ghost" onClick={onCopy} isToolTip={!!copyTooltip} toolTipContent={copyTooltip} />
            </div>
            {actionSlot && <div className={styles.itemTextExtraAction}>{actionSlot}</div>}

            {tooltip && (
                <Tooltip
                    className="tooltip-div"
                    place={tooltipPlace}
                    positionStrategy="fixed"
                    anchorSelect={`.tooltip-${tooltipId}`}
                    content={tooltip}
                    delayShow={700}
                    style={{ zIndex: 9999 }}
                />
            )}
        </div>
    );
};

const SideItemAction = ({ children }: SideItemActionProps) => {
    return <div className={styles.itemAction}>{children}</div>;
};

const SideItemArrow = ({ isOpen, className }: SideItemArrowProps) => {
    return (
        <span className={[styles.sideChevron, isOpen && styles.open, className].filter(Boolean).join(' ')}>
            <LuChevronRight size={12} aria-hidden />
        </span>
    );
};

const SideButton = ({ icon }: SideButtonProps) => {
    return <div>{icon}</div>;
};

const SideSection = ({ children }: SideSectionProps) => {
    return <div className={styles.sideSection}>{children}</div>;
};

export interface SideLoadErrorProps {
    'data-testid'?: string;
    /** Why the read failed — shown on the line, ellipsised, and in full on hover. */
    pReason: string;
    /** When the data still on screen was read. Set: "Not refreshed … as of HH:mm:ss"; unset: "Couldn't load". */
    pLastLoadedAt?: number;
    /** A read is in flight; Retry stays disabled until it settles. */
    pRetrying?: boolean;
    /** The panel's own refresh — the same handler as its Refresh button. */
    pOnRetry: () => void;
}

/**
 * The side panels' one way of saying "this list could not be read" (issue #1570 F-180, F-103).
 *
 * - Place it right under the header of the section whose data failed; a panel with no header
 *   puts it first.
 * - Keep whatever the panel showed before. Pass `pLastLoadedAt` when there is such data, so the
 *   line says how old it is; leave it out when nothing was ever read.
 * - Remove it when the next read succeeds, and do not raise a toast for the same failure: a
 *   toast fades and leaves a stale list that reads as current.
 *
 * What happened with Retry, and the reason in small type under it (three lines at most, in full on hover).
 */
const SideLoadError = ({ 'data-testid': testId = 'side-load-error', pReason, pLastLoadedAt, pRetrying, pOnRetry }: SideLoadErrorProps) => {
    const { t } = useTranslation();
    const sAsOf = pLastLoadedAt !== undefined ? moment(pLastLoadedAt).format('HH:mm:ss') : undefined;
    return (
        <div className={`${styles.sideLoadError} ${sAsOf ? styles.sideLoadErrorStale : ''}`} role="alert" data-testid={testId} title={sAsOf ? t('side-error.last-read.label', { reason: pReason, time: sAsOf }) : pReason}>
            <LuTriangleAlert size={16} className={styles.sideLoadErrorIcon} aria-hidden />
            <span className={styles.sideLoadErrorTitle}>{sAsOf ? t('side-error.not-refreshed.label') : t('side-error.load-failed.error')}</span>
            <span className={styles.sideLoadErrorGap}>{' · '}</span>
            <span className={styles.sideLoadErrorReason}>
                {pReason}
                {sAsOf && ` · ${t('side-error.as-of.label', { time: sAsOf })}`}
            </span>
            <button type="button" className={styles.sideLoadErrorRetry} disabled={pRetrying} onClick={pOnRetry} data-testid={`${testId}-retry`}>
                {t('error-card.retry.label')}
            </button>
        </div>
    );
};

export const Side = {
    Root: SideWrapper,
    HeaderActions: SideHeaderActions,
    Container: SideContainer,
    Title: SideTitle,
    Collapse: SideCollapse,
    Box: SideBox,
    List: SideList,
    Section: SideSection,
    LoadError: SideLoadError,
    Item: SideItem,
    ItemContent: SideItemContent,
    ItemIcon: SideItemIcon,
    ItemText: SideItemText,
    ItemAction: SideItemAction,
    ItemArrow: SideItemArrow,
    Btn: SideButton,
};
