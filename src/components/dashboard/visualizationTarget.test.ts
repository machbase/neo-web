import type { VisualizationTarget } from './panelTypes/chartPipeline/visualizationTarget';

test('a queued cleanup for an old owner cannot release its replacement, even during a draw', () => {
    const descriptor = Object.getOwnPropertyDescriptor(global, 'FinalizationRegistry');
    const cleanups: (() => void)[] = [];
    class TestRegistry<T> {
        constructor(readonly finalize: (held: T) => void) {}
        register(_element: HTMLElement, held: T) { cleanups.push(() => this.finalize(held)); }
        unregister() { return true; }
    }
    Object.defineProperty(global, 'FinalizationRegistry', { configurable: true, value: TestRegistry });
    const slot = document.createElement('section');
    document.body.append(slot);
    try {
        jest.isolateModules(() => {
            const { VisualizationTarget: Target } = jest.requireActual<typeof import('./panelTypes/chartPipeline/visualizationTarget')>('./panelTypes/chartPipeline/visualizationTarget');
            const id = 'gcOwner';
            const external = () => {
                const element = document.createElement('label');
                element.id = id;
                slot.append(element);
                return element;
            };
            const draw = (): VisualizationTarget => {
                const host = document.createElement('div');
                slot.append(host);
                return new Target(host, document.createElement('div'), id, 'chart');
            };
            const a = external();
            const first = draw();
            first.finish(true);
            a.id = 'renamedOwner';
            a.remove();
            const b = external();
            const second = draw();
            b.remove();
            second.finish(true);
            expect(cleanups).toHaveLength(2);
            cleanups[0](); // A callback already queued before replacement.
            expect(document.getElementById(id)).toBeNull();
            const third = draw();
            expect(b.id).toBe('');
            third.host.remove(); // A render can reattach before the native tag executes.
            cleanups[1]();
            expect(document.getElementById(id)).toBeNull();
            slot.append(third.host);
            third.retire(); // The native tag still owns this parked target until it finishes.
            expect([...document.querySelectorAll('#' + id)]).toEqual([third.element]);
            third.finish(false);
            expect(document.getElementById(id)).toBe(first.element);
            first.retire();
            second.retire();
        });
    } finally {
        slot.remove();
        if (descriptor) Object.defineProperty(global, 'FinalizationRegistry', descriptor);
        else Reflect.deleteProperty(global, 'FinalizationRegistry');
    }
});
