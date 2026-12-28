import { generateUUID } from '@/utils';

const pageId = generateUUID();

/** Neo names the generated JS asset after chartID. Give every run its own file, including across tabs. */
export function chartRequestOptions(request: number) {
    const id = `dashboard-${pageId}-${request}`;
    return `chartID('${id}'),
        chartJSCode({ if (document.getElementById('${id}')?.closest('[data-chart-request]')?.dataset.chartRequest !== '${request}') return; })`;
}

/** Neo also uses the map ID as a JavaScript variable name. */
export const geomapRequestId = (request: number) => 'dashboard_' + pageId.replaceAll('-', '_') + '_' + request;

export function clearAsset(element: HTMLElement) {
    delete element.dataset.chartAssetPending;
    delete element.dataset.chartAssetStartedAt;
}

// A generated chart may start receiving rows while it is still off screen.
// Keep its original event target and AbortController for later sibling rows.
class VisualOwner {
    constructor(readonly element: HTMLElement) {}

    cancel() {
        cancelSeries(this.element);
        delete this.element.dataset.chartRequest;
    }
}

const seriesOwners = new WeakMap<HTMLElement, VisualOwner>();

export function releaseSeries(panel: HTMLElement, element: HTMLElement, request?: number) {
    const owner = seriesOwners.get(panel);
    if (owner?.element !== element || (request !== undefined && element.dataset.chartRequest !== String(request))) return;
    if (panel.dataset.chartRequest === element.dataset.chartRequest) {
        delete panel.dataset.processed;
        delete panel.dataset.chartSeriesResult;
        const label = panel.querySelector<HTMLElement>('.text-panel-value');
        if (label) {
            label.innerText = '';
            label.style.cssText = '';
        }
    }
    seriesOwners.delete(panel);
    owner.cancel();
}

export function adoptSeries(panel: HTMLElement, element: HTMLElement) {
    const prior = seriesOwners.get(panel);
    seriesOwners.set(panel, new VisualOwner(element));
    if (prior && prior.element !== element) prior.cancel();
}

// A completed no-data notice can replace the old chart but cannot publish an export range.
type SeriesResult = 'painted' | 'empty' | 'failed';

export function seriesResult(panel: HTMLElement, signal: AbortSignal): Promise<SeriesResult> {
    const owner = seriesOwners.get(panel)?.element ?? panel;
    const result = (): SeriesResult => {
        const state = owner.dataset.chartSeriesResult;
        return !signal.aborted && (state === 'painted' || state === 'empty') ? state : 'failed';
    };
    // Scripts without asynchronous series finish with the tag itself.
    if (!signal.aborted && owner.dataset.chartSeriesResult === undefined) return Promise.resolve('painted');
    if (signal.aborted || owner.dataset.chartSeriesResult !== 'pending') return Promise.resolve(result());
    return new Promise(resolve => {
        const finish = () => {
            signal.removeEventListener('abort', finish);
            owner.removeEventListener('chart-series-result', finish);
            owner.removeEventListener('cancel-chart-series', finish);
            resolve(result());
        };
        signal.addEventListener('abort', finish);
        owner.addEventListener('chart-series-result', finish);
        owner.addEventListener('cancel-chart-series', finish);
    });
}

function cancelSeries(element: HTMLElement) {
    delete element.dataset.chartSeriesResult;
    if (!element.dataset.chartSeriesPending) return;
    element.dispatchEvent(new Event('cancel-chart-series'));
    delete element.dataset.chartSeriesPending;
    delete element.dataset.chartSeriesStartedAt;
    delete element.dataset.chartSeriesPartialAt;
}

// Generated scripts can outlive their React render. They use the same
// request number to check ownership before updating the panel.
export function activateChartRender(element: HTMLElement, request?: number) {
    const owner = seriesOwners.get(element);
    if (owner) releaseSeries(element, owner.element);
    cancelSeries(element);
    // A staged download remains pending until execution has also finished.
    if (element.dataset.chartAssetPending !== String(request)) clearAsset(element);
    delete element.dataset.chartSink;
    if (request === undefined) delete element.dataset.chartRequest;
    else element.dataset.chartRequest = String(request);
}

export const FIRST_RESPONSE_GRACE_MS = 30_000;
export const RETRY_BACKOFF_MS = 15_000;
// An overlapping attempt must prove it can draw before accepting the response.
export type RefreshMode =
    | { kind: 'regular' | 'retry' }
    | { kind: 'overlap'; stalledAsset?: string };

/** The displayed result can outlive its HTTP request. A timer may ask
 * for another configuration while this one is still drawing. */
export class ChartRender {
    private assetWait = 0;
    private seriesWait = 0;

    constructor(private readonly element: HTMLElement) {}

    planRefresh(now: number): RefreshMode | undefined {
        const data = this.element.dataset;
        if (data.chartSink) return;
        if (data.chartAssetPending) {
            if (now - Number(data.chartAssetStartedAt) < FIRST_RESPONSE_GRACE_MS + this.assetWait) return;
            this.assetWait += RETRY_BACKOFF_MS;
        } else {
            this.assetWait = 0;
        }

        // Keep the learned wait across batches so slower siblings can finish.
        const series = seriesOwners.get(this.element)?.element.dataset ?? data;
        const pendingSeries = series.chartSeriesPending && series.chartSeriesPending === data.chartRequest;
        if (pendingSeries) {
            const since = series.chartSeriesPartialAt ?? series.chartSeriesStartedAt;
            const grace = series.chartSeriesPartialAt === undefined ? FIRST_RESPONSE_GRACE_MS : RETRY_BACKOFF_MS;
            if (since === undefined || now - Number(since) < grace + this.seriesWait) return;
            this.seriesWait += RETRY_BACKOFF_MS;
            // A painted chart can still receive rows while its replacement downloads.
            // Remember this even if the last row arrives before the retry responds.
            if (data.processed) return { kind: 'overlap' };
        }
        if (data.chartAssetPending) return { kind: 'overlap', stalledAsset: data.chartAssetPending };
        return { kind: pendingSeries ? 'retry' : 'regular' };
    }

    owns(request: number) {
        return this.element.dataset.chartRequest === String(request);
    }

    accept(request: number) {
        if (this.owns(request)) return;
        if (seriesOwners.has(this.element)) {
            // The synchronous handoff first installs the incoming owner. The old
            // owner is cancelled by adoptSeries, or by the draw's own teardown.
            this.element.dataset.chartRequest = String(request);
            delete this.element.dataset.chartSeriesResult;
            clearAsset(this.element);
        } else activateChartRender(this.element, request);
    }

    reset(request?: number) {
        this.assetWait = this.seriesWait = 0;
        // Starting a new fetch revokes competing requests, never a mounted sibling.
        if (request !== undefined && seriesOwners.has(this.element)) return;
        activateChartRender(this.element, request);
    }
}
