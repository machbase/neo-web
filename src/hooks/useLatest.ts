import { useLayoutEffect, useRef } from 'react';

/** Timers and event handlers read the latest committed value without restarting their subscriptions. */
export function useLatest<T>(value: T) {
    const ref = useRef(value);
    useLayoutEffect(() => { ref.current = value; }, [value]);
    return ref;
}
