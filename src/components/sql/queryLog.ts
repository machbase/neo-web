import { atom } from 'recoil';
import type { RunLog } from './results';

export const queryLog = atom<RunLog[]>({ key: 'neo.query.history', default: [] });
const stops = new Map<string, () => void>();
export function trackQuery(id: string, stop: () => void) {
    stops.set(id, stop);
    return () => stops.delete(id);
}
export const stopQuery = (id: string) => stops.get(id)?.();
export function recordRun(log: RunLog[], entry: RunLog) {
    const rest = log.filter((x) => x.id !== entry.id);
    let finished = 0;
    return [entry, ...rest].filter((x) => x.status === 'Running' || ++finished <= 100);
}
