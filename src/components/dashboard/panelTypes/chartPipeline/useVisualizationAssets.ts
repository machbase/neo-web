import type { ExecuteVisualCode } from './visualizationTypes';
import { useLayoutEffect, type RefObject } from 'react';
import { ECHARTS_SRC, getEcharts, loadEcharts } from '@/plugin/echartsRuntime';
import { appendScriptAlways, appendScriptOnce } from '@/assets/ts/ScriptRegister';
import { activateChartRender, type RefreshMode } from './chartRender';
import { canReplace, RenderAttempt } from './attempt';
import { stageMap, type MapOptions } from './useVisualizationMap';
import { VisualizationTarget } from './visualizationTarget';
import { useLatest } from '@/hooks/useLatest';
import { markAssetPending, withVisualizationLease } from './visualizationLease';

interface VisualAssets {
    chartID?: string;
    geomapID?: string;
    jsAssets?: string[];
    jsCodeAssets?: string[];
    style?: { width?: string; height?: string };
}

export const hasSeriesScript = (assets?: VisualAssets) =>
    typeof assets?.chartID === 'string' && !!assets.chartID.trim() && Array.isArray(assets.jsCodeAssets) &&
    assets.jsCodeAssets.length > 0 && assets.jsCodeAssets.every(url => typeof url === 'string' && !!url.trim());

type Scripts = ReadonlyArray<{ url: string; source?: string }>;
export interface Candidate {
    target: VisualizationTarget;
    attempt: RenderAttempt;
    discard: () => void;
    release: () => void;
}

export interface PreparedCode {
    candidate?: Candidate;
    mounted?: boolean;
    accepted?: Promise<boolean>;
    release?: () => void;
    scripts: Scripts;
    mapOptions?: MapOptions;
    takeElement?: () => HTMLDivElement | undefined;
    discard?: () => void;
}

export type { ExecuteVisualCode } from './visualizationTypes';
type Paint = (executeCode: ExecuteVisualCode, isCurrent: () => boolean) => Promise<void> | void;

class AssetLoadError extends Error {}

async function loadAsset<T>(operation: Promise<T>): Promise<T> {
    try {
        return await operation;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error ?? '');
        throw new AssetLoadError(message || 'Failed to load visualization assets.');
    }
}

// The common runtime has its own shared registry. Waiting for it must not
// reserve a chart ID or a generated script URL needed by another panel.
async function loadDependencies(assets: VisualAssets, isCurrent: () => boolean) {
    if (!isCurrent()) return;
    if (assets.chartID || assets.jsAssets?.some(url => url.startsWith('/web/echarts/'))) await loadAsset(loadEcharts());
    for (const url of assets.jsAssets ?? []) {
        if (!isCurrent()) return;
        if (url !== ECHARTS_SRC) await loadAsset(appendScriptOnce(url));
    }
}

// Authenticated views refresh the cache and execute native tags for CSP and
// document.currentScript. Public views need the source to rewrite the TQL URL.
async function downloadCode(assets: VisualAssets, signal: AbortSignal, isCurrent: () => boolean, inline: boolean) {
    const scripts: { url: string; source?: string }[] = [];
    for (const url of assets.jsCodeAssets ?? []) {
        if (!isCurrent()) return;
        const response = await loadAsset(fetch(url, { signal, cache: inline ? 'no-store' : 'reload' }));
        if (!isCurrent()) return;
        if (!response.ok) throw new AssetLoadError(`Failed to load ${url} (HTTP ${response.status})`);
        const source = await loadAsset(response.text());
        scripts.push(inline ? { url, source } : { url });
    }
    return isCurrent() ? scripts : undefined;
}

function executionKeys(assets: VisualAssets) {
    const keys: string[] = [];
    for (const id of [assets.chartID, assets.geomapID]) {
        if (id) keys.push('id:' + id);
    }
    for (const url of assets.jsCodeAssets ?? []) keys.push('url:' + new URL(url, document.baseURI).href.split('#')[0]);
    return keys;
}

async function executeScripts(scripts: Scripts, isCurrent: () => boolean, transformCode?: (source: string) => string, afterScript?: (url: string) => void) {
    for (const { url, source } of scripts) {
        if (!isCurrent()) return;
        if (transformCode && source !== undefined) {
            const script = document.createElement('script');
            script.textContent = transformCode(source);
            document.head.appendChild(script);
            script.remove();
        } else {
            await loadAsset(appendScriptAlways(url, { waitForExecution: true }));
        }
        if (isCurrent()) afterScript?.(url);
    }
}

export const publicChartCode = (source: string) =>
    source.replace(/["'][^"']*\/web\/api\/tql["']/g, `"${window.location.origin}/db/tql"`);

// Neo can reassign a generated file to another chart. An obsolete fetch
// could overwrite the new file in the browser cache. Stop just that transfer,
// keeping its render eligible to reload the file if execution fails.
type Replacement = Promise<boolean>;
const downloads = new WeakMap<HTMLElement, { keys: string[]; interrupt: (next: Replacement) => void }>();

async function downloadForPanel(panel: HTMLElement, assets: VisualAssets, signal: AbortSignal, isCurrent: () => boolean, inline: boolean) {
    const transfer = new AbortController();
    const cancel = () => transfer.abort();
    let replacement: Replacement | undefined;
    const pending = {
        keys: executionKeys(assets),
        interrupt(next: Replacement) {
            replacement = next;
            cancel();
        },
    };
    downloads.set(panel, pending);
    signal.addEventListener('abort', cancel);
    try {
        const scripts = await downloadCode(assets, transfer.signal, isCurrent, inline).catch(error => {
            if (!replacement) throw error;
        });
        if (!replacement) return scripts;
        if (!(await replacement.catch(() => undefined)) && isCurrent()) return downloadCode(assets, signal, isCurrent, inline);
    } finally {
        signal.removeEventListener('abort', cancel);
        if (downloads.get(panel) === pending) downloads.delete(panel);
    }
}

interface Preparation {
    inline: boolean;
    panel: HTMLElement | null;
    generatedRequest?: number;
    mode?: RefreshMode['kind'];
    stalledAsset?: string;
}

// A successful prefetch does not guarantee execution. Let Neo use a measurable
// private node, then transfer that exact instance only when it can be displayed.
async function stageVisual(
    assets: VisualAssets, id: string, panel: HTMLElement, scripts: Scripts, signal: AbortSignal,
    isCurrent: () => boolean, { inline, generatedRequest, mode }: Preparation,
): Promise<PreparedCode | undefined> {
    const element = document.createElement('div');
    const host = document.createElement('div');
    host.inert = true;
    Object.assign(host.style, { position: 'fixed', visibility: 'hidden', left: '-100000px', top: '0',
        width: panel.clientWidth + 'px', height: panel.clientHeight + 'px' });
    element.style.width = panel.clientWidth ? panel.clientWidth + 'px' : assets.style?.width ?? '';
    element.style.height = panel.clientHeight ? panel.clientHeight + 'px' : assets.style?.height ?? '';
    const attempt = generatedRequest !== undefined && assets.chartID ? new RenderAttempt(generatedRequest) : undefined;
    if (attempt) {
        activateChartRender(element, attempt.request);
        Object.assign(element, { chartAttempt: attempt });
        signal.addEventListener('abort', attempt.abort);
    }
    let target: VisualizationTarget | undefined;
    let mapOptions: MapOptions | undefined;
    let transferred = false;
    let delivered = false;
    // An interrupted download resumes if the candidate fails *after* script success,
    // including a rejected resize/legend binding or a React update that never mounts.
    let notify!: (accepted: boolean) => void;
    const accepted = new Promise<boolean>(resolve => { notify = resolve; });
    const finish = (success: boolean) => {
        transferred = true;
        notify(success);
        if (attempt) signal.removeEventListener('abort', attempt.abort);
        host.remove();
    };
    const release = () => finish(true);
    const discard = () => {
        if (transferred) return;
        try {
            if (attempt) activateChartRender(element);
            if (assets.geomapID) mapOptions?.map?.remove();
            else getEcharts()?.getInstanceByDom(element)?.dispose();
        } finally {
            try { target?.retire(false); } finally { finish(false); }
        }
    };
    try {
        await withVisualizationLease(executionKeys(assets), signal, async beginPaint => {
            if (!isCurrent()) return;
            beginPaint();
            document.body.append(host);
            const execute = () => executeScripts(scripts, isCurrent, inline ? publicChartCode : undefined);
            if (assets.geomapID) {
                mapOptions = await stageMap(host, element, id, execute);
                return;
            }
            target = new VisualizationTarget(host, element, id, 'chart');
            try {
                await execute();
            } finally {
                target.finish(false);
            }
        });
        if (!isCurrent() || (assets.geomapID && !mapOptions)) return;
        // No id or URL is held while the individual queries run.
        if (attempt) {
            if (!target || !attempt.invoked) return;
            const timeout = window.setTimeout(attempt.abort, 120_000);
            try {
                if (!canReplace(mode ?? 'regular', await attempt.ready) || !attempt.invoked || !isCurrent()) return;
            } finally {
                window.clearTimeout(timeout);
            }
            delivered = true;
            return { scripts: [], accepted, candidate: { target, attempt, discard, release }, discard, release, takeElement: () => element };
        }
        delivered = true;
        return {
            scripts: [], accepted, mapOptions, discard, release,
            takeElement: () => {
                // Map and user TQL scripts keep their original id/global pair contract.
                target?.retire(true);
                return element;
            },
        };
    } finally {
        if (!delivered) discard();
    }
}

export async function prepareVisualization(
    assets: VisualAssets, signal: AbortSignal, isCurrent: () => boolean, preparation: Preparation,
): Promise<PreparedCode | undefined> {
    const { inline, panel, stalledAsset } = preparation;
    if (preparation.generatedRequest !== undefined && !hasSeriesScript(assets)) return;
    await loadDependencies(assets, isCurrent);
    const scripts = await downloadCode(assets, signal, isCurrent, inline);
    if (!scripts) return;
    const id = assets.chartID || assets.geomapID;
    if (panel && id && scripts.length) {
        const staged = stageVisual(assets, id, panel, scripts, signal, isCurrent, preparation);
        const pending = downloads.get(panel);
        if (pending && stalledAsset && panel.dataset.chartAssetPending === stalledAsset &&
            !pending.keys.includes('id:' + id) && executionKeys(assets).some(key => pending.keys.includes(key))) {
            pending.interrupt(staged.then(value => value?.accepted ?? false, () => false));
        }
        return staged;
    }
    return { scripts };
}

interface VisualizationProps {
    pData: VisualAssets | undefined;
    pPanelType?: string;
    pPanelRef?: RefObject<HTMLElement>;
    pChartRequest?: number;
    pPreparedCode?: PreparedCode;
    pOnAssetsSettled?: () => void;
    onError: (error: Error) => void;
}

export function useVisualizationAssets(props: VisualizationProps, paint: Paint, transformCode?: (source: string) => string) {
    const { pData: data, pPanelType: panelType, pPanelRef: root, pChartRequest: request, pPreparedCode: prepared, pOnAssetsSettled: onSettled, onError } = props;
    const callbacks = useLatest({ paint, onError, onSettled, transformCode });
    useLayoutEffect(() => {
        if (!data) return;
        const { paint, onSettled, transformCode } = callbacks.current;
        const controller = new AbortController();
        const container = root?.current;
        const ownsChart = () => request === undefined || root?.current?.dataset.chartRequest === String(request);
        const isCurrent = () => !controller.signal.aborted && ownsChart();
        let settled = false;
        function finish() {
            if (settled) return;
            settled = true;
            onSettled?.();
        }
        async function render(assets: VisualAssets) {
            if (!isCurrent()) return;
            if (prepared?.mounted) {
                await paint(async () => {}, isCurrent);
                return;
            }
            if (container && request !== undefined) markAssetPending(container, request);
            if (!prepared) await loadDependencies(assets, isCurrent);
            if (!isCurrent()) return;
            const scripts = prepared?.scripts ?? await (container && request !== undefined
                ? downloadForPanel(container, assets, controller.signal, isCurrent, !!transformCode)
                : downloadCode(assets, controller.signal, isCurrent, !!transformCode));
            if (!scripts || !isCurrent()) return;
            // A stalled fetch holds no ID or URL. Native execution owns both
            // until load/error, including after React retires its old host.
            const keys: (object | string)[] = executionKeys(assets);
            if (!prepared?.takeElement) keys.push(container ?? callbacks);
            await withVisualizationLease(keys, controller.signal, async beginPaint => {
                if (!isCurrent()) return;
                beginPaint();
                await paint(afterScript => executeScripts(scripts, isCurrent, transformCode, afterScript), isCurrent);
            });
        }
        void Promise.resolve().then(() => render(data)).catch(error => {
            if (controller.signal.aborted || !ownsChart()) return;
            if (error instanceof AssetLoadError || (data.chartID && panelType && panelType !== 'Tql chart' && request !== undefined)) {
                if (root?.current) delete root.current.dataset.processed;
                callbacks.current.onError?.(error);
            }
            console.error('Could not render visualization', error);
        }).finally(finish);
        return () => {
            controller.abort();
            finish();
        };
    }, [callbacks, data, panelType, root, request, prepared]);
}
