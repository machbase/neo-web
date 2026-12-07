import { useLayoutEffect, useRef } from 'react';
import type { ExecuteVisualCode } from './useVisualizationAssets';
import { VisualizationTarget } from './visualizationTarget';

interface MapView {
    target: VisualizationTarget;
    builtIn: boolean;
    options?: { map?: any };
    map?: any;
}

const live = new Set<MapView>();

function globalDescriptor(id: string) {
    const descriptor = Object.getOwnPropertyDescriptor(window, id);
    const element = document.getElementById(id);
    if (!element || !descriptor?.get || !descriptor.configurable) return descriptor;
    // Some DOMs expose the element's ID as an own Window accessor. Only a
    // descriptor that survives removal of the name belongs to its own caller.
    element.removeAttribute('id');
    try {
        return Object.getOwnPropertyDescriptor(window, id);
    } finally {
        element.id = id;
    }
}

function publish(id: string) {
    const next = Array.from(live).find(view => view.target.id === id && view.target.canPublish && view.map);
    if (next) Reflect.set(window, id, next.options);
    else Reflect.deleteProperty(window, id);
}

function retire(view?: MapView, keepMap = false) {
    if (!view || !live.delete(view)) return;
    const { target } = view;
    const ownsGlobal = view.options !== undefined && Object.getOwnPropertyDescriptor(window, target.id)?.value === view.options;
    if (!target.drawing && !keepMap) view.map?.remove();
    target.retire(keepMap);
    if (!target.drawing && ownsGlobal) publish(target.id);
}

/** Neo opens its options and its Leaflet container by the same public name. */
export function useVisualizationMap(isMap: boolean) {
    const view = useRef<MapView>();
    useLayoutEffect(() => () => {
        retire(view.current);
        view.current = undefined;
    }, [isMap]);

    return async (
        host: HTMLElement,
        createElement: () => HTMLElement,
        id: string,
        builtIn: boolean,
        zoom: boolean | undefined,
        execute: ExecuteVisualCode,
        isCurrent: () => boolean = () => true,
        panel?: HTMLElement,
    ) => {
        const previous = view.current;
        const reuse = builtIn && previous?.builtIn && !previous.target.drawing && previous.target.element.parentElement === host;
        const map = reuse ? previous.map : undefined;
        const next = createElement();
        const element = reuse ? previous.target.element : next;
        const saved = globalDescriptor(id);
        const owned = saved?.value && Array.from(live).some(candidate => candidate.target.id === id && candidate.options === saved.value);
        const foreignGlobal = owned ? undefined : saved;
        // Reserve the new name before touching a reusable map. A read-only global
        // can reject this operation; the previous view still owns its map in that case.
        Object.defineProperty(window, id, { configurable: saved?.configurable ?? true, writable: true, value: undefined });
        retire(previous, reuse);
        element.style.width = next.style.width;
        element.style.height = next.style.height;
        const target = new VisualizationTarget(host, element, id, 'map');
        const current: MapView = { target, builtIn, map };
        view.current = current;
        live.add(current);
        let ready = false;
        try {
            map?.invalidateSize();
            await execute(url => {
                if (map && url.endsWith('_opt.js')) Reflect.get(window, id).map = map;
            });
            ready = true;
        } finally {
            // A late script can finish after another owner has installed an accessor. Neo's
            // generated options are data properties. Never read or replace someone else's getter.
            const result = Object.getOwnPropertyDescriptor(window, id);
            current.options = result?.value;
            current.map = current.options?.map ?? map;
            if (!live.has(current)) current.map?.remove();
            target.finish(ready && !!current.map);
            if (!result || 'value' in result) {
                if (foreignGlobal) Object.defineProperty(window, id, foreignGlobal);
                else publish(id);
            }
        }
        if (!isCurrent() || !current.map) return;
        target.followPanel(panel, (width, height) => {
            const size = current.map.getSize();
            if (size.x !== width || size.y !== height) current.map.invalidateSize({ debounceMoveend: true });
        });
        if (typeof zoom !== 'boolean') return;
        for (const control of ['touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard', 'dragging']) {
            current.map[control]?.[zoom ? 'enable' : 'disable']();
        }
        element.querySelector<HTMLElement>('.leaflet-control-zoom')?.style.setProperty('visibility', zoom ? 'visible' : 'hidden');
    };
}
