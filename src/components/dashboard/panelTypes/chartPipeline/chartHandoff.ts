import { getEcharts } from '@/plugin/echartsRuntime';
import { adoptSeries } from './chartRender';
import type { Candidate } from './useVisualizationAssets';
import { publish, type VisualizationTarget } from './visualizationTarget';
import type { ChartRequestCheck } from './chartRequestSchedule';

export type Mount = (candidate: Candidate, check: ChartRequestCheck) => boolean;
export const mountedCharts = new WeakMap<HTMLElement, Mount>();

interface Handoff {
    panel: HTMLElement;
    host: HTMLElement;
    label: HTMLElement | null;
    previous?: VisualizationTarget;
    candidate: Candidate;
    current: () => boolean;
    check: ChartRequestCheck;
    bind: () => void;
    commit: () => void;
    restore: () => void;
}

// Export and React display state are left untouched until this returns true.
// In particular, check('response') is destructive and is never a preflight.
export function handoff({ panel, host, label, previous, candidate, current, check, bind, commit, restore }: Handoff) {
    const { target, attempt } = candidate;
    const eligible = () => current() && host.isConnected && attempt.invoked && check();
    if (!eligible()) {
        candidate.discard();
        return false;
    }
    const children = Array.from(host.childNodes);
    const prior = previous && !previous.drawing ? getEcharts()?.getInstanceByDom(previous.element) : undefined;
    const text = label && { value: label.innerText, style: label.style.cssText };
    let committed = false;
    try {
        host.replaceChildren(target.element);
        target.host = host;
        bind();
        // ECharts can synchronously emit updated from resize or setOption.
        if (!eligible() || target.element.parentElement !== host) return false;
        attempt.bindText(label);
        if (!eligible() || target.element.parentElement !== host || !check('response')) return false;
        committed = true;
        target.commit();
        adoptSeries(panel, target.element);
        try {
            try { commit(); } finally {
                previous?.retire(false);
                publish(target.id);
                prior?.dispose();
            }
        } finally {
            candidate.release();
        }
        return true;
    } finally {
        if (!committed) {
            try {
                if (current()) {
                    host.replaceChildren(...children);
                    if (text && label) {
                        label.style.cssText = text.style;
                        label.innerText = text.value;
                    }
                    restore();
                }
            } finally {
                candidate.discard();
            }
        }
    }
}
