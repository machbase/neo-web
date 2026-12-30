import { ChartRender, FIRST_RESPONSE_GRACE_MS, RETRY_BACKOFF_MS, type RefreshMode } from './chartRender';

let nextRequest = 0;

type Attempt = { id: number; started: number; controller: AbortController; mode: RefreshMode };
type Stage = 'response' | 'sink' | 'failure';
export type ChartRequestCheck = (stage?: Stage) => boolean;

/** One panel and range. Timers may probe a slow query, but only a
 * successful reply can take the render away from that query. */
export class ChartRequestSchedule {
    private readonly active = new Set<Attempt>();
    private readonly render: ChartRender;
    private responseWait = 0;

    constructor(element: HTMLElement) {
        this.render = new ChartRender(element);
    }

    private get latest() {
        return Array.from(this.active).reverse().find(attempt => !attempt.controller.signal.aborted);
    }

    private planTick(now: number): RefreshMode | undefined {
        const pending = this.latest;
        if (pending && now - pending.started < FIRST_RESPONSE_GRACE_MS + this.responseWait) return;
        // Keep the original request eligible however long it takes. Only
        // recycle the retry, and wait for it to settle before replacing it.
        const [original, retry] = this.active;
        if (retry) {
            if (!original.controller.signal.aborted && !retry.controller.signal.aborted) {
                retry.controller.abort();
                this.responseWait += RETRY_BACKOFF_MS;
            }
            return;
        }
        const mode = this.render.planRefresh(now);
        if (!mode) return;
        // A second configuration can arrive before the original. Validate its
        // scripts first, just as when the original is already downloading.
        return pending && mode.kind === 'regular' ? { kind: 'overlap' } : mode;
    }

    start(periodic: boolean): Attempt | undefined {
        const started = performance.now();
        // Remember the overlap at launch. The original request, asset or series
        // may have finished by the time a retry fails.
        const mode: RefreshMode | undefined = periodic ? this.planTick(started) : { kind: 'regular' };
        if (!mode) return;
        const attempt = { id: ++nextRequest, started, controller: new AbortController(), mode };
        // An explicit refresh starts a new view. A timer only proposes
        // a replacement and must leave the current scripts in charge.
        if (!periodic) this.reset(attempt.id);
        this.active.add(attempt);
        return attempt;
    }

    check(attempt: Attempt, stage?: Stage) {
        if (!this.active.has(attempt) || attempt.controller.signal.aborted) return false;
        // Once an accepted retry owns the panel, its processing errors are visible too.
        if (stage === 'failure') return attempt.mode.kind === 'regular' || this.render.owns(attempt.id);
        if (stage === 'response' || stage === 'sink') {
            // A static result ends this refresh cycle, including probes already
            // in flight. A live result can still yield to a newer success.
            const terminal = stage === 'sink';
            this.render.accept(attempt.id);
            if (terminal || this.latest === attempt) this.responseWait = 0;
            for (const other of this.active) {
                if (other !== attempt && (terminal || other.id < attempt.id)) other.controller.abort();
            }
        }
        return true;
    }

    finish(attempt: Attempt) {
        const latest = this.latest === attempt;
        this.active.delete(attempt);
        return latest;
    }

    private reset(request?: number) {
        for (const attempt of this.active) attempt.controller.abort();
        this.active.clear();
        this.responseWait = 0;
        this.render.reset(request);
    }

    dispose() {
        this.reset();
    }
}
