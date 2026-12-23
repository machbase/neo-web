import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { Tabs } from '@/design-system/components';
import styles from './TabBar.module.scss';

/** A scroll button's width: what it covers of the strip (TabBar.module.scss). */
const SCROLL_BUTTON = 28;

const OPEN_TAB = '[role="tab"][aria-selected="true"]';

type Side = 'left' | 'right';
interface TabStripProps {
    /** What stays at the left end, whatever the tabs are scrolled to: the tab that is always there, and the new tab button. */
    pinned?: React.ReactNode;
    children: React.ReactNode;
    /** The open tab, brought into sight whenever it changes, and how many there are. */
    activeTabId: string;
    count: number;
    onDragOver: (event: React.DragEvent) => void;
    /** The tabs have moved under what stands over them. */
    onScroll?: () => void;
}

/** The tabs in one line. When they do not fit, a button on each side that hides some scrolls a screenful, to a tab's edge. */
export const TabStrip = ({ pinned, children, activeTabId, count, onDragOver, onScroll }: TabStripProps) => {
    const { t } = useTranslation();
    const listRef = useRef<HTMLDivElement>(null);
    const [hidden, setHidden] = useState({ left: false, right: false, start: 0 });

    const measure = useCallback(() => {
        const list = listRef.current;
        if (!list) return;
        const left = list.scrollLeft > 1;
        const right = list.scrollWidth - list.clientWidth - list.scrollLeft > 1;
        const start = list.offsetLeft;
        setHidden((prev) => (prev.left === left && prev.right === right && prev.start === start ? prev : { left, right, start }));
    }, []);

    // Scrolled to where the open tab is not whole: the user is looking at the others, and only opening a tab moves them
    const away = useRef(false);
    const handleScroll = () => {
        onScroll?.();
        measure();
        const list = listRef.current;
        const tab = list?.querySelector<HTMLElement>(OPEN_TAB);
        if (!list || !tab) return;
        const end = list.scrollWidth - list.clientWidth;
        const from = list.scrollLeft + (list.scrollLeft > 1 ? SCROLL_BUTTON : 0);
        const to = list.scrollLeft + list.clientWidth - (end - list.scrollLeft > 1 ? SCROLL_BUTTON : 0);
        away.current = tab.offsetLeft < from - 1 || tab.offsetLeft + tab.offsetWidth > to + 1;
    };

    const reveal = useCallback(() => {
        away.current = false;
        listRef.current?.querySelector(OPEN_TAB)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        measure();
    }, [measure]);

    useEffect(reveal, [reveal, activeTabId]);

    // the strip's width, and its tabs' (one closed, one renamed): what fits changes with the same tab open
    useEffect(() => {
        const settle = () => (away.current ? measure() : reveal());
        settle();
        const list = listRef.current;
        if (!list || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(settle);
        observer.observe(list);
        list.querySelectorAll('[role="tab"]').forEach((tab) => observer.observe(tab));
        return () => observer.disconnect();
    }, [measure, reveal, count]);

    const scrollTo = (side: Side) => {
        const list = listRef.current;
        if (!list) return;
        const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
        const from = list.scrollLeft + SCROLL_BUTTON;
        const to = list.scrollLeft + list.clientWidth - SCROLL_BUTTON;
        const page = list.clientWidth - SCROLL_BUTTON * 2;
        if (side === 'right') {
            const next = tabs.find((tab) => tab.offsetLeft + tab.offsetWidth > to + 1);
            // a tab wider than the strip would hold it in place
            const left = next ? next.offsetLeft - SCROLL_BUTTON : list.scrollWidth;
            list.scrollTo({ left: left > list.scrollLeft + 1 ? left : list.scrollLeft + page, behavior: 'smooth' });
            return;
        }
        const last = [...tabs].reverse().find((tab) => tab.offsetLeft < from - 1);
        const end = last ? last.offsetLeft + last.offsetWidth : 0;
        const first = tabs.find((tab) => tab.offsetLeft >= end - page) ?? last;
        list.scrollTo({ left: first && first !== tabs[0] ? Math.min(first.offsetLeft - SCROLL_BUTTON, list.scrollLeft - 1) : 0, behavior: 'smooth' });
    };

    const button = (side: Side) =>
        hidden[side] ? (
            // the pointer's: the keyboard moves between the tabs themselves
            <button
                type="button"
                tabIndex={-1}
                className={`${styles.scroll} ${styles[side]}`}
                style={side === 'left' ? { left: hidden.start } : undefined}
                aria-label={t(side === 'left' ? 'workspace.controls.tabs-left.label' : 'workspace.controls.tabs-right.label')}
                data-testid={`tabs-scroll-${side}`}
                onClick={() => scrollTo(side)}
            >
                {side === 'left' ? <LuChevronLeft size={14} aria-hidden /> : <LuChevronRight size={14} aria-hidden />}
            </button>
        ) : null;

    return (
        <div className={styles.strip}>
            <Tabs.List className={styles.list}>
                {pinned}
                <div
                    ref={listRef}
                    role="presentation"
                    className={styles.scroller}
                    data-testid="tabs-scroller"
                    onScroll={handleScroll}
                    onWheel={(event) => {
                        // a wheel is vertical, the strip is not; a trackpad's sideways move scrolls it by itself
                        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
                    }}
                    onDragOver={onDragOver}
                >
                    {children}
                </div>
            </Tabs.List>
            {button('left')}
            {button('right')}
        </div>
    );
};
