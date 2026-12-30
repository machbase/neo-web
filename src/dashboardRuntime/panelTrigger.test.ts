import { decidePanelTrigger, type TriggerInput, type TriggerSnapshot } from './panelTrigger';

const intent = { plan: {}, force: 0, retriggerSeq: 0 };
const ready: TriggerInput = { wanted: intent, visible: true, canStart: true, activeTick: 0 };
const idle: TriggerSnapshot = { seen: { ...ready, wanted: null }, started: null };
const running = { seen: ready, started: intent };

test('only accepted starts consume the latest intent, including StrictMode replay', () => {
    const first = decidePanelTrigger(idle, ready);
    expect(first.kind).toBe('latest');
    const refused = { ...idle, seen: first.nextSnapshot.seen };
    expect(decidePanelTrigger(refused, ready).kind).toBe('latest');
    expect(decidePanelTrigger(first.nextSnapshot, { ...ready, wanted: { ...intent } }).kind).toBe('none');
});

test.each(['time', 'rollup'])('waiting for %s first coalesces a force, a resize and a tick', first => {
    const waiting = { ...ready, wanted: { ...intent, force: 1, retriggerSeq: 2 }, activeTick: 10 };
    const partial = first === 'time' ? { ...waiting, canStart: false } : { ...waiting, wanted: null };
    const blocked = decidePanelTrigger(running, partial);
    expect(blocked.kind).toBe('none');
    expect(blocked.nextSnapshot.started).toBe(intent);
    const launch = decidePanelTrigger(blocked.nextSnapshot, waiting);
    expect(launch.kind).toBe('latest');
    expect(decidePanelTrigger(launch.nextSnapshot, waiting).kind).toBe('none');
});

test('hidden changes collapse into one latest start and an unselected preview never starts', () => {
    const changed = { ...ready, visible: false, wanted: { ...intent, retriggerSeq: 1 } };
    const hidden = decidePanelTrigger(running, changed);
    expect(hidden.kind).toBe('defer-hidden');
    expect(hidden.nextSnapshot.started).toBe(intent);
    expect(decidePanelTrigger(hidden.nextSnapshot, { ...changed, visible: true }).kind).toBe('latest');
    expect(decidePanelTrigger(running, { ...ready, wanted: null, activeTick: 1 }).kind).toBe('none');
});

test('the active source alone ticks, hidden ticks expire, and changing plan wins over a tick', () => {
    const tick = { ...ready, activeTick: 1 };
    expect(decidePanelTrigger(running, tick).kind).toBe('periodic');
    const hidden = decidePanelTrigger(running, { ...tick, visible: false });
    expect(hidden.kind).toBe('none');
    expect(decidePanelTrigger(hidden.nextSnapshot, tick).kind).toBe('none');
    expect(decidePanelTrigger(running, { ...tick, wanted: { ...intent, plan: {} } }).kind).toBe('latest');
    expect(decidePanelTrigger(running, { ...tick, wanted: { ...intent, force: 1 } }).kind).toBe('latest');
});
