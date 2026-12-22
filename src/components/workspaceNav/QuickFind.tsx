import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LuSearch } from 'react-icons/lu';
import type { NavItem } from './menu';
import styles from './WorkspaceNav.module.scss';

// Quick find (Ctrl K): the menu's items by name. Up and down pick, Enter opens, Esc closes.

export interface QuickFindProps {
    items: readonly NavItem[];
    onRun: (aItem: NavItem) => void;
    onClose: () => void;
}

const LIST_ID = 'workspace-nav-find-list';
const optionId = (aIdx: number) => `workspace-nav-find-${aIdx}`;

export const QuickFind = ({ items, onRun, onClose }: QuickFindProps) => {
    const [sQuery, setQuery] = useState('');
    const [sIndex, setIndex] = useState(0);
    const sListRef = useRef<HTMLDivElement>(null);

    const sFound = useMemo(() => {
        const sText = sQuery.trim().toLowerCase();
        return sText ? items.filter((aItem) => aItem.label.toLowerCase().includes(sText)) : items;
    }, [items, sQuery]);
    const sPicked = Math.min(sIndex, Math.max(0, sFound.length - 1));

    useEffect(() => {
        sListRef.current?.querySelector(`#${optionId(sPicked)}`)?.scrollIntoView?.({ block: 'nearest' });
    }, [sPicked]);

    const pick = (aItem: NavItem) => {
        onClose();
        onRun(aItem);
    };

    const handleKeyDown = (aEvent: React.KeyboardEvent<HTMLInputElement>) => {
        if (aEvent.key === 'ArrowDown' || aEvent.key === 'ArrowUp') {
            aEvent.preventDefault();
            if (!sFound.length) return;
            const sStep = aEvent.key === 'ArrowDown' ? 1 : -1;
            setIndex((sPicked + sStep + sFound.length) % sFound.length);
        } else if (aEvent.key === 'Enter') {
            aEvent.preventDefault();
            const sItem = sFound[sPicked];
            if (sItem) pick(sItem);
        } else if (aEvent.key === 'Tab') {
            // the dialog is modal: focus stays in its field
            aEvent.preventDefault();
        } else if (aEvent.key === 'Escape') {
            // stop here: the app's own Esc handlers (useEsc) must not see it
            aEvent.preventDefault();
            aEvent.stopPropagation();
            onClose();
        }
    };

    return createPortal(
        <div className={styles.findDialogBackdrop} onMouseDown={(aEvent) => aEvent.target === aEvent.currentTarget && onClose()}>
            <div className={styles.findDialog} role="dialog" aria-modal="true" aria-label="Quick find" data-testid="workspace-nav-find">
                <label className={styles.findDialogInput}>
                    <LuSearch size={16} aria-hidden="true" />
                    <input
                        autoFocus
                        role="combobox"
                        aria-expanded="true"
                        aria-controls={LIST_ID}
                        aria-activedescendant={sFound.length ? optionId(sPicked) : undefined}
                        aria-label="Find a menu"
                        placeholder="Find a menu"
                        autoComplete="off"
                        value={sQuery}
                        onChange={(aEvent) => {
                            setQuery(aEvent.target.value);
                            setIndex(0);
                        }}
                        onKeyDown={handleKeyDown}
                    />
                </label>
                <div ref={sListRef} id={LIST_ID} className={styles.findDialogList} role="listbox" aria-label="Menus">
                    {sFound.length ? (
                        sFound.map((aItem, aIdx) => {
                            const Icon = aItem.icon;
                            return (
                                <button
                                    key={aItem.key}
                                    id={optionId(aIdx)}
                                    type="button"
                                    role="option"
                                    tabIndex={-1}
                                    aria-selected={aIdx === sPicked}
                                    className={styles.findDialogOption}
                                    onMouseMove={() => aIdx !== sPicked && setIndex(aIdx)}
                                    onClick={() => pick(aItem)}
                                >
                                    <Icon size={16} aria-hidden="true" />
                                    <span>{aItem.label}</span>
                                </button>
                            );
                        })
                    ) : (
                        <p className={styles.findDialogEmpty}>No menu matches.</p>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
};
