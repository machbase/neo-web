import { LuChevronRight, LuRefreshCw, LuTriangleAlert, LuX } from 'react-icons/lu';
import { createPortal } from 'react-dom';
import moment from 'moment';
import styles from './index.module.scss';
import { SplitPane, Pane } from '../SplitPane';
import { Children, createContext, isValidElement, useContext, useState, useMemo, useEffect, useRef } from 'react';
import { Tooltip } from 'react-tooltip';
import { Button } from '../Button';
import { useTranslation } from 'react-i18next';
import { FOLD_ATTRIBUTE, ROW_ATTRIBUTE, cutOffName, moveByKey, visibleRows } from './rows';

/** The height a section keeps when it is folded to its name (.sideGroup: 24px and the 7px over it). */
export const SIDE_SECTION_FOLDED = 31;

export interface SideWrapperProps {
    children: React.ReactNode;
    /** The open panel's name: draws the title row. */
    title?: string;
    /** Stands before the title. */
    toggle?: React.ReactNode;
    /** The title row's close button. */
    onClose?: (event: React.MouseEvent) => void;
    /** Its icons are drawn with the workspace screens' line (#1610), thinner than the others'. */
    thinIcons?: boolean;
}

export interface SideHeaderActionsProps {
    /** Leads the title (a status mark). */
    lead?: React.ReactNode;
    children?: React.ReactNode;
}

export interface SideRefreshProps {
    'data-testid'?: string;
    'aria-label'?: string;
    /** A read is in flight. */
    pLoading?: boolean;
    onClick: (e: React.MouseEvent) => void;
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
    /** The group's own buttons, before the chevron: beside the name's button, not in it, so they never fold the group. */
    pActions?: React.ReactNode;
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
    /** Shown beside the panel. Without one, a name that does not fit is shown there in full. */
    tooltip?: string;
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
    /** A second line under the name: the row becomes 44px. */
    description?: React.ReactNode;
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
    /** Shown beside the panel, over the row's own. */
    tooltip?: string;
}

export interface SideItemMetaProps {
    children: React.ReactNode;
    className?: string;
}

export interface SideItemArrowProps {
    isOpen: boolean;
    className?: string;
    /** Folds without the row's own press. Without it, the row's press folds. */
    onToggle?: () => void;
}

export interface SideButtonProps {
    icon: React.ReactElement;
}

export interface SideSectionProps {
    children: React.ReactNode;
    /** Folded to its name: it keeps that height alone and the container's other section takes the rest. */
    folded?: boolean;
}

/** Where the title row takes a panel's own buttons; undefined outside a titled Side.Root. */
interface HeaderSlots {
    lead: HTMLElement | null;
    actions: HTMLElement | null;
}
const HeaderSlotsContext = createContext<HeaderSlots | undefined>(undefined);

/** The rows' one tooltip, drawn by the frame. */
const ROW_TOOLTIP_ID = 'side-row-tooltip';

/**
 * The side frame. With a title it draws the one row every panel shares (#1610): the panel's name, the panel's
 * own buttons (Side.HeaderActions: New, the rest, then Side.Refresh) and Close, the same whichever panel is open. The row is the frame's, so a panel that breaks still has its name and its way out.
 */
const SideWrapper = ({ children, title, toggle, onClose, thinIcons }: SideWrapperProps) => {
    const { t } = useTranslation();
    const closeLabel = t('workspace.controls.close-panel.label');
    const [sLead, setLead] = useState<HTMLElement | null>(null);
    const [sActions, setActions] = useState<HTMLElement | null>(null);
    const sSlots = useMemo(() => (title ? { lead: sLead, actions: sActions } : undefined), [title, sLead, sActions]);

    return (
        <div className={`${styles.sideWrapper} ${thinIcons ? styles.thinIcons : ''}`}>
            {title ? (
                <header className={styles.sideHeader} data-testid="side-panel-header">
                    {toggle}
                    <span className={styles.sideHeaderLead} ref={setLead} />
                    <h2 className={styles.sideHeaderTitle} title={title}>
                        {title}
                    </h2>
                    <div className={styles.sideHeaderActions}>
                        <span className={styles.sideHeaderSlot} ref={setActions} />
                        {onClose ? (
                            <Button size="side" variant="ghost" icon={<LuX size={16} />} aria-label={closeLabel} isToolTip toolTipContent={closeLabel} toolTipPlace="bottom-end" onClick={onClose} data-testid="side-panel-close" />
                        ) : null}
                    </div>
                </header>
            ) : null}
            <div className={styles.sideContent} onKeyDownCapture={moveByKey}>
                <HeaderSlotsContext.Provider value={sSlots}>{children}</HeaderSlotsContext.Provider>
            </div>
            <Tooltip id={ROW_TOOLTIP_ID} className={styles.rowTooltip} place="right" positionStrategy="fixed" delayShow={700} />
        </div>
    );
};

/**
 * A panel's buttons, drawn in the frame's title row (New, Refresh…).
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
    }) as React.ReactElement<SideSectionProps>[];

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
        const foldedOnes = sections.map((section) => !!section.props.folded);
        const hasFolded = foldedOnes.includes(true);
        // with every section folded, what is left stays under the last one
        const lastOpen = foldedOnes.includes(false) ? -1 : sectionsCount - 1;
        const shownSizes = hasFolded ? foldedOnes.map((folded, idx) => (folded && idx !== lastOpen ? SIDE_SECTION_FOLDED : 'auto')) : splitSizes || sizes;
        return (
            <div data-testid={testId} className={styles.sideContainer} style={{ ...style }}>
                <SplitPane className="split-body" sashRender={() => <></>} split="horizontal" sizes={shownSizes} allowResize={!hasFolded} onChange={hasFolded ? () => undefined : handleSizeChange}>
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

/** The title row's refresh, after the panel's other buttons: its icon turns while a read is in flight. */
const SideRefresh = ({ 'data-testid': testId, 'aria-label': ariaLabel, pLoading, onClick }: SideRefreshProps) => {
    const { t } = useTranslation();
    const label = ariaLabel ?? t('dashboard-controls.refresh.label');
    return (
        <Button
            size="side"
            variant="ghost"
            icon={<LuRefreshCw size={16} className={pLoading ? styles.turning : undefined} />}
            isToolTip
            toolTipContent={label}
            aria-label={label}
            data-testid={testId}
            onClick={onClick}
        />
    );
};

const SideTitle = ({ children, style, onClick }: SideTitleProps) => {
    return (
        <div className={styles.sideGroup} style={style} onClick={onClick}>
            <div className={styles.sideGroupBody}>{children}</div>
        </div>
    );
};

const SideCollapse = ({ children, pCollapseState, pCallback, pActions }: SideCollapseProps) => {
    const sName = (
        <div className={styles.sideGroup} onClick={pCallback} role="button" tabIndex={0} aria-expanded={pCollapseState} {...ROW_ATTRIBUTE}>
            <div className={styles.sideGroupBody}>{children}</div>
            <SideItemArrow isOpen={pCollapseState} />
        </div>
    );
    if (!pActions) return sName;
    return (
        <div className={styles.sideGroupRow}>
            {sName}
            <div className={styles.sideGroupActions}>{pActions}</div>
        </div>
    );
};

const SideBox = ({ children, pCollapseState = true }: SideBoxProps) => {
    return <div className={styles.sideBox}>{pCollapseState && children}</div>;
};

/**
 * A list is one Tab stop: focus goes to its open row (or the first), and the arrows move on from there (moveByKey).
 */
const SideList = ({ children }: SideListProps) => {
    const [sFocused, setFocused] = useState(false);
    const sNode = useRef<HTMLDivElement>(null);
    const sPressed = useRef(false);

    const handleFocus = (aEvent: React.FocusEvent<HTMLDivElement>) => {
        setFocused(true);
        // a press on the empty part under the rows is not a move to the rows
        if (aEvent.target !== aEvent.currentTarget || sPressed.current) return;
        const sRows = visibleRows(aEvent.currentTarget);
        (sRows.find((aRow) => aRow.getAttribute('aria-current') === 'true') ?? sRows[0])?.focus();
    };
    const handleBlur = (aEvent: React.FocusEvent<HTMLDivElement>) => {
        if (!aEvent.currentTarget.contains(aEvent.relatedTarget)) setFocused(false);
    };

    // a row that goes while it has the focus (a closed tab) sends no blur
    useEffect(() => {
        if (sFocused && !sNode.current?.contains(document.activeElement)) setFocused(false);
    });

    return (
        <div
            ref={sNode}
            className={styles.sideList}
            tabIndex={sFocused ? -1 : 0}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onMouseDown={() => {
                sPressed.current = true;
                setTimeout(() => (sPressed.current = false));
            }}
        >
            {children}
        </div>
    );
};

const SideItem = ({ 'data-testid': testId, 'data-selected': dataSelected, children, onClick, onContextMenu, onMouseEnter, onMouseLeave, active, className, depth = 0, style, tooltip }: SideItemProps) => {
    const [sCutOff, setCutOff] = useState('');
    const customStyle = depth ? ({ ...style, '--side-depth': depth } as React.CSSProperties) : style;
    const rowClass = [styles.sideItem, active && styles.active, depth > 0 && styles.nested, className].filter(Boolean).join(' ');
    // a row that unfolds carries its arrow as a direct child
    const arrow = Children.toArray(children).find((child) => isValidElement(child) && child.type === SideItemArrow) as React.ReactElement<SideItemArrowProps> | undefined;

    return (
        <div
            data-testid={testId}
            data-selected={dataSelected}
            className={rowClass}
            role="button"
            tabIndex={-1}
            aria-current={active || undefined}
            aria-expanded={arrow?.props.isOpen}
            data-depth={depth}
            data-tooltip-id={ROW_TOOLTIP_ID}
            data-tooltip-content={tooltip || sCutOff || undefined}
            onClick={onClick}
            onContextMenu={onContextMenu}
            onFocus={(aEvent) => setCutOff(cutOffName(aEvent.currentTarget))}
            onMouseEnter={(aEvent) => {
                setCutOff(cutOffName(aEvent.currentTarget));
                onMouseEnter?.();
            }}
            onMouseLeave={onMouseLeave}
            style={customStyle}
            {...ROW_ATTRIBUTE}
        >
            {children}
        </div>
    );
};

const SideItemContent = ({ children, style }: SideItemContentProps) => {
    return <div className={styles.itemContent} style={style}>{children}</div>;
};

const SideItemIcon = ({ children, style, className }: SideItemIconProps) => {
    return <span className={`${styles.itemIcon} ${className || ''}`} style={style}>{children}</span>;
};

const SideItemText = ({ children, description, copyable, onCopy, showCopyAlways = false, tooltip, tooltipPlace = 'top', actionSlot, copyTooltip }: SideItemTextProps) => {
    const tooltipId = useMemo(() => {
        return tooltip ? `side-item-text-tooltip-${Math.random().toString(36).substring(2, 9)}` : undefined;
    }, [tooltip]);

    if (!copyable || !onCopy) {
        if (description !== undefined) {
            return (
                <span className={styles.itemLines}>
                    <span className={styles.itemText} data-side-name>{children}</span>
                    <span className={styles.itemDescription}>{description}</span>
                </span>
            );
        }
        if (!tooltip) {
            return <span className={styles.itemText} data-side-name>{children}</span>;
        }
        return (
            <>
                <span data-side-name className={`${styles.itemText} tooltip-${tooltipId}`}>{children}</span>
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
            <span data-side-name className={`${styles.itemText} ${tooltip ? `tooltip-${tooltipId}` : ''}`}>{children}</span>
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

const SideItemAction = ({ children, tooltip }: SideItemActionProps) => {
    return (
        <div className={styles.itemAction} data-tooltip-id={tooltip ? ROW_TOOLTIP_ID : undefined} data-tooltip-content={tooltip}>
            {children}
        </div>
    );
};

/** The small text at a row's right end (a kind, a date). */
const SideItemMeta = ({ children, className }: SideItemMetaProps) => {
    return <span className={[styles.itemMeta, className].filter(Boolean).join(' ')}>{children}</span>;
};

/** An arrow that takes presses takes them over the row's height, not over its 12px alone. */
const FOLD_AREA = { margin: -7, padding: 7 };

const SideItemArrow = ({ isOpen, className, onToggle }: SideItemArrowProps) => {
    const sFold = onToggle && {
        ...FOLD_ATTRIBUTE,
        style: FOLD_AREA,
        onClick: (aEvent: React.MouseEvent) => {
            aEvent.stopPropagation();
            onToggle();
        },
    };
    return (
        <span className={[styles.sideChevron, isOpen && styles.open, className].filter(Boolean).join(' ')} {...sFold}>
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
    /** Another way out than trying again, under the reason. */
    pAction?: { label: string; onClick: () => void; 'data-testid'?: string };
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
const SideLoadError = ({ 'data-testid': testId = 'side-load-error', pReason, pLastLoadedAt, pRetrying, pOnRetry, pAction }: SideLoadErrorProps) => {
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
            {pAction ? (
                <button type="button" className={`${styles.sideLoadErrorRetry} ${styles.sideLoadErrorAction}`} onClick={pAction.onClick} data-testid={pAction['data-testid']}>
                    {pAction.label}
                </button>
            ) : null}
        </div>
    );
};

export interface SideStateProps {
    'data-testid'?: string;
    /** A read is in flight. */
    pLoading?: boolean;
    /** Why the last read failed. */
    pError?: string;
    /** When the list on screen was read, once it was. */
    pLoadedAt?: number;
    /** The list has no rows. */
    pIsEmpty?: boolean;
    /** The line an empty list says. */
    pEmpty: React.ReactNode;
    pOnRetry: () => void;
}

/**
 * What a list says when it is not simply its rows, over them: the read that failed (Side.LoadError, any earlier
 * rows staying under it), grey bars while the first read is out, or one line for an empty list. Otherwise nothing.
 * It goes right over the Side.List or first in it: both start where the rows do.
 */
const SideState = ({ 'data-testid': testId, pLoading, pError, pLoadedAt, pIsEmpty, pEmpty, pOnRetry }: SideStateProps) => {
    const { t } = useTranslation();
    if (pError) return <SideLoadError data-testid={testId} pReason={pError} pLastLoadedAt={pLoadedAt} pRetrying={pLoading} pOnRetry={pOnRetry} />;
    if (!pIsEmpty) return null;
    if (pLoadedAt === undefined)
        return pLoading ? (
            <div className={styles.sideWaiting} role="status" aria-label={t('workspace.controls.loading.label')}>
                <i />
                <i />
                <i />
            </div>
        ) : null;
    return <div className={styles.sideEmpty}>{pEmpty}</div>;
};

export const Side = {
    Root: SideWrapper,
    HeaderActions: SideHeaderActions,
    Refresh: SideRefresh,
    Container: SideContainer,
    Title: SideTitle,
    Collapse: SideCollapse,
    Box: SideBox,
    List: SideList,
    Section: SideSection,
    LoadError: SideLoadError,
    State: SideState,
    Item: SideItem,
    ItemContent: SideItemContent,
    ItemIcon: SideItemIcon,
    ItemText: SideItemText,
    ItemAction: SideItemAction,
    ItemMeta: SideItemMeta,
    ItemArrow: SideItemArrow,
    Btn: SideButton,
};
