import { useCallback, useEffect, useRef, useState } from 'react';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { Tabs } from '@/design-system/components';
import styles from './TabBar.module.scss';

/** A scroll button's width: what it covers of the strip (TabBar.module.scss). */
const SCROLL_BUTTON = 28;

type Side = 'left' | 'right';
interface TabStripProps {
    children: React.ReactNode;
    /** The open tab, and how many there are: either changing brings the open tab into sight. */
    activeTabId: string;
    count: number;
    onDragOver: (event: React.DragEvent) => void;
}

/** The tabs in one line. When they do not fit, a button on each side that hides some scrolls a screenful, to a tab's edge. */
export const TabStrip = ({ children, activeTabId, count, onDragOver }: TabStripProps) => {
    const listRef = useRef<HTMLDivElement>(null);
    const [hidden, setHidden] = useState({ left: false, right: false });

    const measure = useCallback(() => {
        const list = listRef.current;
        if (!list) return;
        const left = list.scrollLeft > 1;
        const right = list.scrollWidth - list.clientWidth - list.scrollLeft > 1;
        setHidden((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    }, []);

    const reveal = useCallback(() => {
        listRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        measure();
    }, [measure]);

    useEffect(reveal, [reveal, activeTabId, count]);

    // the strip's width, and its tabs' (a tab renamed): what fits changes with no new tab
    useEffect(() => {
        const list = listRef.current;
        if (!list || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(list);
        list.querySelectorAll('[role="tab"]').forEach((tab) => observer.observe(tab));
        return () => observer.disconnect();
    }, [measure, count]);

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
                aria-label={side === 'left' ? 'Tabs to the left' : 'Tabs to the right'}
                data-testid={`tabs-scroll-${side}`}
                onClick={() => scrollTo(side)}
            >
                {side === 'left' ? <LuChevronLeft size={14} aria-hidden /> : <LuChevronRight size={14} aria-hidden />}
            </button>
        ) : null;

    return (
        <div className={styles.strip}>
            <Tabs.List
                listRef={listRef}
                className={styles.list}
                onScroll={measure}
                onWheel={(event) => {
                    // a wheel is vertical, the strip is not; a trackpad's sideways move scrolls it by itself
                    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
                }}
                onDragOver={onDragOver}
            >
                {children}
            </Tabs.List>
            {button('left')}
            {button('right')}
        </div>
    );
};
