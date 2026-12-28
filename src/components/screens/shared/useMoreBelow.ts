import { useCallback, useEffect, useState } from 'react';

/** Whether a scrolled list has more under what is in sight: the list's own word for it comes once, before its rows have their height. */
export const useMoreBelow = () => {
    const [sScroller, setElement] = useState<HTMLElement | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const setScroller = useCallback((aElement: HTMLElement | Window | null) => setElement(aElement instanceof HTMLElement ? aElement : null), []);
    useEffect(() => {
        if (!sScroller) return;
        const measure = () => setHasMore(sScroller.scrollHeight - sScroller.scrollTop - sScroller.clientHeight > 1);
        const sObserver = new ResizeObserver(measure);
        sObserver.observe(sScroller);
        // what it scrolls grows and shrinks with the rows
        for (const aChild of sScroller.querySelectorAll('table, [data-viewport-type]')) sObserver.observe(aChild);
        sScroller.addEventListener('scroll', measure, { passive: true });
        return () => {
            sObserver.disconnect();
            sScroller.removeEventListener('scroll', measure);
        };
    }, [sScroller]);
    return { setScroller, hasMore };
};
