import { useLayoutEffect, type RefObject } from 'react';
import { ECHARTS_SRC, loadEcharts } from '@/plugin/echartsRuntime';
import { appendScriptAlways, appendScriptOnce } from '@/assets/ts/ScriptRegister';
import { useLatest } from './useLatest';
import { withVisualizationLease } from './visualizationLease';

interface VisualAssets {
    chartID?: string;
    geomapID?: string;
    jsAssets?: string[];
    jsCodeAssets?: string[];
}

export type ExecuteVisualCode = (afterScript?: (url: string) => void) => Promise<void>;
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

export function useVisualizationAssets(
    data: VisualAssets | undefined,
    panelType: string | undefined,
    root: RefObject<HTMLElement> | undefined,
    request: number | undefined,
    paint: Paint,
    onSettled?: () => void,
    transformCode?: (source: string) => string,
    onError?: (error: Error) => void,
) {
    const callbacks = useLatest({ paint, onError, onSettled, transformCode });
    useLayoutEffect(() => {
        if (!data) return;
        const { paint, onSettled, transformCode } = callbacks.current;
        const controller = new AbortController();
        const isCurrent = () => !controller.signal.aborted && (request === undefined || root?.current?.dataset.chartRequest === String(request));
        let settled = false;
        function finish() {
            if (settled) return;
            settled = true;
            onSettled?.();
        }
        async function render(assets: VisualAssets) {
            if (!isCurrent()) return;
            const container = root?.current;
            if (container && request !== undefined) container.dataset.chartAssetPending = String(request);
            if (assets.chartID || assets.jsAssets?.some(url => url.startsWith('/web/echarts/'))) await loadAsset(loadEcharts());
            for (const url of assets.jsAssets ?? []) {
                if (!isCurrent()) return;
                if (url !== ECHARTS_SRC) await loadAsset(appendScriptOnce(url));
            }
            const codeUrls = assets.jsCodeAssets ?? [];
            const keys: (object | string)[] = [container ?? callbacks];
            for (const id of [assets.chartID, assets.geomapID]) {
                if (id) keys.push('id:' + id);
            }
            for (const url of codeUrls) keys.push('url:' + new URL(url, document.baseURI).href.split('#')[0]);
            await withVisualizationLease(keys, controller.signal, beginPaint => renderCode(codeUrls, beginPaint));
        }
        async function renderCode(codeUrls: string[], beginPaint: () => void) {
            // Fetch first so a newer response can cancel before *any* panel DOM or chart is changed.
            // Without transformCode (authenticated views), use cache:'reload' to refresh the HTTP
            // cache for same-second fixed TQL IDs and then execute via external <script src={url}>
            // so strict CSP (script-src 'self') and document.currentScript.src keep working.
            const scripts: { url: string; source: string }[] = [];
            for (const url of codeUrls) {
                if (!isCurrent()) return;
                const response = await loadAsset(fetch(url, {
                    signal: controller.signal,
                    cache: transformCode ? 'no-store' : 'reload',
                }));
                if (!isCurrent()) return;
                if (!response.ok) throw new AssetLoadError(`Failed to load ${url} (HTTP ${response.status})`);
                const source = await loadAsset(response.text());
                if (!isCurrent()) return;
                if (transformCode) scripts.push({ url, source: transformCode(source) });
            }
            if (!isCurrent()) return;
            beginPaint();
            await paint(async afterScript => {
                if (transformCode) {
                    for (const { url, source } of scripts) {
                        if (!isCurrent()) return;
                        const script = document.createElement('script');
                        script.textContent = source;
                        document.head.appendChild(script);
                        script.remove();
                        if (isCurrent()) afterScript?.(url);
                    }
                    return;
                }
                for (const url of codeUrls) {
                    if (!isCurrent()) return;
                    await loadAsset(appendScriptAlways(url, { waitForExecution: true }));
                    if (isCurrent()) afterScript?.(url);
                }
            }, isCurrent);
        }
        void Promise.resolve().then(() => render(data)).catch(error => {
            if (!isCurrent()) return;
            if (error instanceof AssetLoadError) {
                if (root?.current) delete root.current.dataset.processed;
                callbacks.current.onError?.(error);
            }
            console.error('Could not render visualization', error);
        }).finally(finish);
        return () => {
            controller.abort();
            finish();
        };
    }, [callbacks, data, panelType, root, request]);
}
