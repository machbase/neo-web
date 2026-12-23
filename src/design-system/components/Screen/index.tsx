import { useTranslation } from 'react-i18next';
import { createContext, useContext, type ReactNode, type KeyboardEvent } from 'react';
import { LuInbox, LuLock, LuTriangleAlert, LuX } from 'react-icons/lu';
import styles from './index.module.scss';

// The frame every workspace screen (#1610) is drawn in: a header (title, one meta line, buttons on the
// right), a filter row, a body, cards, a table, a detail card on the right, and the empty, error and
// no-permission states. Shapes follow the mockup (neo-web-1610-시안소스/v3: style.css, pages.css). Each
// part holds no data of its own: a screen passes what to show.
//
//   <Screen.Root>
//       <Screen.Header title="Load history" meta="12 jobs · as of 14:20" actions={<Button … />} />
//       <Screen.FilterBar>…</Screen.FilterBar>
//       <Screen.Body>
//           <Screen.Split detail={<Screen.Detail title="Job 3">…</Screen.Detail>}>
//               <Screen.Card><Screen.Table columns={…} rows={…} rowKey={…} /></Screen.Card>
//           </Screen.Split>
//       </Screen.Body>
//   </Screen.Root>

export interface ScreenRootProps {
    children: ReactNode;
    className?: string;
    'data-testid'?: string;
}

const Root = ({ children, className, 'data-testid': testId }: ScreenRootProps) => (
    <section className={className ? `${styles.root} ${className}` : styles.root} data-testid={testId}>
        {children}
    </section>
);

/** What stands before the title in every header under it, whichever the screen is showing. */
const LeadContext = createContext<ReactNode>(null);

export interface ScreenHeaderProps {
    title: string;
    /** Stands in the title's place while the title is being edited. */
    titleField?: ReactNode;
    /** An icon button right after the title, for the title itself. Gone while the title is being edited. */
    titleAction?: ReactNode;
    /** One line under the title's height: counts, an as-of time. Cut short when it does not fit. */
    meta?: ReactNode;
    /** The buttons on the right. */
    actions?: ReactNode;
    /** Stands between the title and the buttons in place of the meta line: filters. The screen lays it out. */
    children?: ReactNode;
    /** The buttons go under the title, whole, when they do not fit beside it and what the meta line cannot do without. */
    wraps?: boolean;
}

const Header = ({ title, titleField, titleAction, meta, actions, children, wraps }: ScreenHeaderProps) => {
    const line = (
        <>
            {useContext(LeadContext)}
            {/* the screen's focus target: opening the screen from the menu or a tab moves focus here */}
            <h2 className={`${styles.title} ${titleField ? styles.titleEdited : ''}`} tabIndex={-1} title={titleField ? undefined : title} data-screen-title>
                {titleField ?? title}
            </h2>
            {titleAction && !titleField ? <span className={styles.titleAction}>{titleAction}</span> : null}
            {children ?? <p className={styles.meta}>{meta}</p>}
        </>
    );
    return (
        <header className={`${styles.header} ${children ? styles.headerFilled : ''} ${wraps ? styles.headerWraps : ''}`}>
            {wraps ? <div className={styles.headerLine}>{line}</div> : line}
            {actions ? <div className={styles.actions}>{actions}</div> : null}
        </header>
    );
};

/** The row of filters under the header: fields, segmented buttons, a search box. */
const FilterBar = ({ children }: { children: ReactNode }) => <div className={styles.filterBar}>{children}</div>;

/** The screen's scrolling area. */
const Body = ({ children }: { children: ReactNode }) => <div className={styles.body}>{children}</div>;

/** A small label over a section: what the cards under it are, with an optional note on the right. */
const SectionLabel = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
    <div className={styles.sectionLabel}>
        <h3>{children}</h3>
        {aside ? <span>{aside}</span> : null}
    </div>
);

export interface ScreenCardProps {
    title?: ReactNode;
    actions?: ReactNode;
    children?: ReactNode;
    /** No padding around the children: a table fills the well to its edge. */
    flush?: boolean;
}

/** A titled part of a screen: its name on the page, what it holds in a well under it. */
const Card = ({ title, actions, children, flush }: ScreenCardProps) => (
    <div className={styles.card}>
        {title || actions ? (
            <div className={styles.cardTitle}>
                <h3>{title}</h3>
                {actions ? <div className={styles.cardActions}>{actions}</div> : null}
            </div>
        ) : null}
        <div className={flush ? styles.cardFlush : styles.cardBody}>{children}</div>
    </div>
);

/** The main content and, when there is one, its detail card on the right (a card, not a column: the side panel is the only column). */
const Split = ({ children, detail }: { children: ReactNode; detail?: ReactNode }) => (
    <div className={detail ? styles.split : undefined}>
        <div className={styles.splitMain}>{children}</div>
        {detail}
    </div>
);

export interface ScreenDetailProps {
    title: ReactNode;
    onClose?: () => void;
    children?: ReactNode;
}

/** The detail of the row picked in the table, on the right of it. */
const Detail = ({ title, onClose, children }: ScreenDetailProps) => {
    const { t } = useTranslation();
    return (
        <aside className={`${styles.card} ${styles.detail}`} aria-label={typeof title === 'string' ? title : undefined}>
            <div className={styles.cardTitle}>
                <h3>{title}</h3>
                {onClose ? (
                    <button type="button" className={styles.iconButton} aria-label={t('workspace.controls.close-detail.label')} onClick={onClose}>
                        <LuX size={15} />
                    </button>
                ) : null}
            </div>
            <div className={styles.cardBody}>{children}</div>
        </aside>
    );
};

export interface ScreenTableColumn<T> {
    key: string;
    label: ReactNode;
    /** Numbers line up on the right. */
    align?: 'left' | 'right';
    render?: (aRow: T) => ReactNode;
}

export interface ScreenTableProps<T> {
    columns: readonly ScreenTableColumn<T>[];
    rows: readonly T[];
    rowKey: (aRow: T) => string;
    /** Rows can be picked (Enter or a click); the picked one is `selectedKey`. */
    onRowClick?: (aRow: T) => void;
    selectedKey?: string;
    /** What the table body says with no rows. */
    empty?: ReactNode;
}

const Table = <T,>({ columns, rows, rowKey, onRowClick, selectedKey, empty }: ScreenTableProps<T>) => {
    const pick = (aRow: T) => (aEvent: KeyboardEvent) => {
        if (aEvent.key !== 'Enter' && aEvent.key !== ' ') return;
        aEvent.preventDefault();
        onRowClick?.(aRow);
    };
    return (
        <table className={styles.table}>
            <thead>
                <tr>
                    {columns.map((aColumn) => (
                        <th key={aColumn.key} className={aColumn.align === 'right' ? styles.number : undefined}>
                            {aColumn.label}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {rows.length === 0 ? (
                    <tr>
                        <td className={styles.emptyRow} colSpan={columns.length}>
                            {empty}
                        </td>
                    </tr>
                ) : (
                    rows.map((aRow) => {
                        const sKey = rowKey(aRow);
                        const sSelected = sKey === selectedKey;
                        return (
                            <tr
                                key={sKey}
                                className={onRowClick ? `${styles.pickable} ${sSelected ? styles.selected : ''}` : undefined}
                                tabIndex={onRowClick ? 0 : undefined}
                                aria-selected={onRowClick ? sSelected : undefined}
                                onClick={onRowClick ? () => onRowClick(aRow) : undefined}
                                onKeyDown={onRowClick ? pick(aRow) : undefined}
                            >
                                {columns.map((aColumn) => (
                                    <td key={aColumn.key} className={aColumn.align === 'right' ? styles.number : undefined}>
                                        {aColumn.render ? aColumn.render(aRow) : String((aRow as Record<string, unknown>)[aColumn.key] ?? '')}
                                    </td>
                                ))}
                            </tr>
                        );
                    })
                )}
            </tbody>
        </table>
    );
};

export type ScreenStateVariant = 'empty' | 'error' | 'denied';

export interface ScreenStateProps {
    variant: ScreenStateVariant;
    title: ReactNode;
    /** What happened and what to do next. */
    children?: ReactNode;
    /** Buttons: retry, open something else. */
    actions?: ReactNode;
    /** In place of the variant's own icon: what the screen is about. 22px. */
    icon?: ReactNode;
}

const STATE_ICONS = { empty: LuInbox, error: LuTriangleAlert, denied: LuLock } as const;

/** A screen (or a card) with nothing to show: empty, could not be read, or not this account's to see. */
const State = ({ variant, title, children, actions, icon }: ScreenStateProps) => {
    const Icon = STATE_ICONS[variant];
    return (
        <div className={`${styles.state} ${variant === 'error' ? styles.stateError : ''}`} role={variant === 'error' ? 'alert' : 'status'} data-state={variant}>
            <i className={styles.stateIcon} aria-hidden>
                {icon ?? <Icon size={22} />}
            </i>
            <h3>{title}</h3>
            {children ? <p>{children}</p> : null}
            {actions ? <div className={styles.stateActions}>{actions}</div> : null}
        </div>
    );
};

/** The body of a screen whose content is still to be written. */
const Pending = () => {
    const { t } = useTranslation();
    return <p className={styles.pending}>{t('workspace.pending.message')}</p>;
};

export const Screen = { Root, Lead: LeadContext.Provider, Header, FilterBar, Body, SectionLabel, Card, Split, Detail, Table, State, Pending };
