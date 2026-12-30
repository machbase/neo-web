// Neo-generated scripts look up their target by a document-wide ID. The script lease
// serializes draws. Only mounted targets with the same name compete to reclaim it.
const groups = new Map<string, Set<VisualizationTarget>>();
const externalOwners = new Map<string, WeakRef<HTMLElement>>();
const collectedOwners = new FinalizationRegistry<{ id: string; ref: WeakRef<HTMLElement> }>(({ id, ref }) => {
    if (externalOwners.get(id) !== ref) return;
    externalOwners.delete(id);
    publish(id);
});

export function publish(id: string) {
    const group = groups.get(id);
    if (!group || externalOwners.get(id)?.deref()?.id === id || document.getElementById(id)) return;
    const targets = Array.from(group);
    if (targets.some(target => target.drawing)) return;
    const ready = targets.filter(target => target.canPublish);
    // A map also publishes window[id]. Both lookups must identify that same map.
    const next = ready.find(target => target.kind === 'map') ?? ready[0];
    if (next) next.element.id = id;
}

export class VisualizationTarget {
    drawing = true;
    private observer?: ResizeObserver;
    private ready = false;
    private readonly group: Set<VisualizationTarget>;
    private retired = false;
    private readonly width: number;
    private readonly height: number;

    constructor(public host: HTMLElement, readonly element: HTMLElement, readonly id: string, readonly kind: 'chart' | 'map') {
        this.group = groups.get(id) ?? new Set();
        const peer = document.getElementById(id);
        const ref = externalOwners.get(id);
        let external = ref?.deref();
        if (peer && !Array.from(this.group).some(target => target.element === peer) && peer !== external) {
            if (ref) collectedOwners.unregister(ref);
            const next = new WeakRef(peer);
            externalOwners.set(id, next);
            collectedOwners.register(peer, { id, ref: next }, next);
            external = peer;
        } else if (ref && external?.id !== id) {
            collectedOwners.unregister(ref);
            externalOwners.delete(id);
            external = undefined;
        }
        external?.removeAttribute('id');
        for (const target of this.group) {
            // A detached host can be reconnected while this script is loading.
            if (target.element.id === id) target.element.removeAttribute('id');
        }
        element.id = id;
        if (element.parentElement !== host) host.replaceChildren(element);
        this.group.add(this);
        groups.set(id, this.group);
        this.width = element.offsetWidth;
        this.height = element.offsetHeight;
    }

    commit() {
        this.ready = true;
    }

    get canPublish() {
        return this.ready && !this.drawing && this.host.isConnected && this.element.parentElement === this.host;
    }

    followPanel(panel: HTMLElement | undefined, resize: (width: number, height: number) => void) {
        if (!panel) return;
        const fit = () => {
            const { clientWidth: width, clientHeight: height } = panel;
            if (!width || !height || this.element.parentElement !== this.host) return;
            this.element.style.width = width + 'px';
            this.element.style.height = height + 'px';
            resize(width, height);
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return;
        this.observer = new ResizeObserver(fit);
        this.observer.observe(panel);
    }

    private forget() {
        this.group.delete(this);
        if (!this.group.size) groups.delete(this.id);
    }

    retire(keepElement = false) {
        this.observer?.disconnect();
        if (this.retired) return;
        this.retired = true;
        const element = this.element;
        if (this.drawing) {
            // React can already have removed the host on a type change. Retain its last
            // box so percentage-sized targets also remain measurable after reparenting.
            const width = element.offsetWidth || this.width;
            const height = element.offsetHeight || this.height;
            Object.assign(element.style, {
                position: 'fixed', top: '0', left: '-100000px', visibility: 'hidden', pointerEvents: 'none',
                boxSizing: 'border-box', width: width + 'px', height: height + 'px', margin: '0',
            });
            element.inert = true;
            document.body.appendChild(element);
            return;
        }
        this.forget();
        if (element.id === this.id) {
            element.removeAttribute('id');
            publish(this.id);
        }
        if (!keepElement) element.remove();
    }

    finish(ready: boolean) {
        this.ready = ready;
        this.drawing = false;
        this.element.removeAttribute('id');
        if (this.retired) {
            this.forget();
            this.element.remove();
        }
        const ref = externalOwners.get(this.id);
        const external = ref?.deref();
        const claimant = document.getElementById(this.id);
        if (claimant && claimant !== external) {
            // Another element claimed this ID while our script was running; drop the old owner.
            if (ref) {
                collectedOwners.unregister(ref);
                externalOwners.delete(this.id);
            }
        } else if (external && !external.id) {
            external.id = this.id;
        }
        publish(this.id);
    }
}
