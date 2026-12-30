import type { RefreshMode } from './chartRender';

export type Slot = 'pending' | 'painted' | 'empty' | 'failed' | 'drawnError';
type Verdict = 'painted' | 'waiting' | 'failed' | 'queryError' | 'empty' | 'aborted';

export function decide(slots: readonly Slot[], invoked: boolean, revoked: boolean): Verdict {
    if (revoked) return 'aborted';
    if (!invoked) return 'failed';
    if (slots.includes('painted')) return 'painted';
    if (slots.includes('pending')) return 'waiting';
    if (slots.includes('failed')) return 'failed';
    if (slots.includes('drawnError')) return 'queryError';
    return 'empty';
}

export function canReplace(mode: RefreshMode['kind'], verdict: Verdict) {
    return verdict === 'painted' || (mode === 'regular' && (verdict === 'empty' || verdict === 'queryError'));
}

// Installed only on the moving chart node. A script URL or panel id can be reused.
export class RenderAttempt {
    private count = 0;
    private settle!: (result: Verdict) => void;
    readonly ready = new Promise<Verdict>(resolve => { this.settle = resolve; });
    readonly text = document.createElement('div');
    constructor(readonly request: number) {}

    get invoked() { return this.count === 1; }

    run(request: number) {
        if (request !== this.request || ++this.count !== 1) {
            this.count = -1;
            this.settle('failed');
            return false;
        }
        return true;
    }

    record(slots: readonly Slot[]) {
        const result = decide(slots, this.invoked, false);
        if (result !== 'waiting') this.settle(result);
    }

    abort = () => this.settle('aborted');

    bindText(label: HTMLElement | null) {
        if (!label) return;
        label.style.cssText = this.text.style.cssText;
        label.innerText = this.text.innerText ?? '';
    }
}
