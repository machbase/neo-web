import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export type Timer = { tick?: () => void; setDelay: (delay: number | null) => void };
export const TimerContext = createContext<Timer | null>(null);

export function usePanelTick(tick: () => void, delay: number | null) {
    const timer = useContext(TimerContext);
    const latest = useRef(tick);
    useLayoutEffect(() => { latest.current = tick; });
    useLayoutEffect(() => {
        if (!timer) return;
        timer.tick = () => latest.current();
        timer.setDelay(delay);
        return () => {
            timer.tick = undefined;
            timer.setDelay(null);
        };
    }, [timer, delay]);
}
