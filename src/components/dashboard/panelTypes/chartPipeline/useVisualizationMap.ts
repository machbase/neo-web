import { useLayoutEffect, useRef } from 'react';
import type { ExecuteVisualCode } from './visualizationTypes';
import { VisualizationTarget } from './visualizationTarget';

interface Viewport {
    center: { lat: number; lng: number };
    zoom: number;
}

interface MapView {
    initial?: Viewport;
    panelId?: string;
    basis?: string;
    target: VisualizationTarget;
    builtIn: boolean;
    options?: { map?: any };
    map?: any;
}

function viewport(map: MapView['map']): Viewport | undefined {
    const zoom = map?.getZoom?.();
    if (!Number.isFinite(zoom)) return;
    const center = map.getCenter?.();
    if (center) return { center: { lat: center.lat, lng: center.lng }, zoom };
}

// A live TQL map can follow a moving point. Built-in maps and previews
// should respect a new server center even when the panel ID stays the same.
function mapBasis(view: MapView, request: number | undefined, initial: Viewport) {
    const { panelId, target: { id } } = view;
    const { center, zoom } = initial;
    return !view.builtIn && request !== undefined && panelId
        ? JSON.stringify([panelId, zoom])
        : JSON.stringify([panelId ?? id, zoom, center.lat, center.lng]);
}

function sameViewport(a: Viewport, b: Viewport) {
    return a.zoom === b.zoom && a.center.lat === b.center.lat && a.center.lng === b.center.lng;
}

// Keep following the data until the user pans or zooms away from the generated view.
function movedViewport(view?: MapView) {
    const initial = view?.initial;
    if (!initial || view.target.drawing) return;
    const current = viewport(view.map);
    if (current && !sameViewport(current, initial)) return current;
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

export type MapOptions = NonNullable<MapView['options']>;

async function executeMap(
    view: { current?: MapView }, host: HTMLElement, next: HTMLElement, id: string,
    builtIn: boolean, execute: ExecuteVisualCode, prepared?: MapOptions, panelId?: string,
) {
    const previous = view.current;
    const reuse = !prepared && builtIn && previous?.builtIn && previous.panelId === panelId && !previous.target.drawing && previous.target.element.parentElement === host;
    const map = reuse ? previous.map : undefined;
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
    const current: MapView = { target, builtIn, map, panelId };
    view.current = current;
    live.add(current);
    let ready = false;
    try {
        map?.invalidateSize();
        if (prepared) Reflect.set(window, id, prepared);
        else await execute(url => {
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
    return current;
}

// Borrow the same ID and window property as a live draw. Release both before
// handing the Leaflet node to React, even if a later script in the batch fails.
export async function stageMap(host: HTMLElement, element: HTMLElement, id: string, execute: ExecuteVisualCode) {
    const view: { current?: MapView } = {};
    let ready = false;
    try {
        const current = await executeMap(view, host, element, id, false, execute);
        ready = !!current.map;
        if (ready) return current.options;
    } finally {
        retire(view.current, ready);
    }
}

/** Neo opens its options and its Leaflet container by the same public name. */
export function useVisualizationMap(isMap: boolean, preserveViewport: boolean, panelId?: string, request?: number) {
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
        prepared?: MapOptions,
    ) => {
        const previous = view.current;
        const moved = preserveViewport && previous?.target.host === host && previous.builtIn === builtIn ? movedViewport(previous) : undefined;
        const current = await executeMap(view, host, createElement(), id, builtIn, execute, prepared, panelId);
        const { target } = current;
        const { element } = target;
        if (!isCurrent() || !current.map) return;
        target.followPanel(panel, (width, height) => {
            const size = current.map.getSize();
            if (size.x !== width || size.y !== height) current.map.invalidateSize({ debounceMoveend: true });
        });
        if (preserveViewport) {
            const rendered = viewport(current.map);
            // Some scripts leave the reused map alone. Keep its server defaults
            // separate from the user's view for the next replacement.
            if (moved && rendered && previous && previous.map === current.map && sameViewport(moved, rendered)) {
                current.initial = previous.initial;
                current.basis = previous.basis;
            } else if (rendered) {
                current.initial = rendered;
                current.basis = mapBasis(current, request, rendered);
                if (moved && previous?.basis === current.basis) current.map.setView(moved.center, moved.zoom, { animate: false });
            }
        }
        if (!builtIn) return;
        for (const control of ['touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard', 'dragging']) {
            current.map[control]?.[zoom ? 'enable' : 'disable']();
        }
        element.querySelector<HTMLElement>('.leaflet-control-zoom')?.style.setProperty('visibility', zoom ? 'visible' : 'hidden');
    };
}
