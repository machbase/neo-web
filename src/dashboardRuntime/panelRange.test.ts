import { resolvePanelRange, previewFrame } from './panelRange';

const blocked = previewFrame();
const ready = previewFrame({ min: 1000, max: 2000 });
test('only a ready pick can be queried and published', () => {
    const pick = { id: {}, seed: { min: 1, max: 5 } };
    const preview = { ...blocked, kind: 'preview' as const, pick };
    expect(resolvePanelRange({}, blocked, null)).toMatchObject({ query: null, exportRange: null, publish: null });
    expect(resolvePanelRange({}, preview, null)).toEqual({ source: 'board', axis: 'time', query: null, exportRange: { start: 1, end: 5 }, publish: null });
    expect(resolvePanelRange({}, ready, null).readyPickId).toBe(ready.pick?.id);
});
test.each([blocked, ready])('custom queries have no dependency on a $kind board', frame => {
    const timeRange = { start: 'last-1h', end: 'last' };
    const tql = { type: 'Tql chart', useCustomTime: true, timeRange };
    expect(resolvePanelRange(tql, frame, null)).toEqual({ source: 'custom', axis: 'time', query: timeRange, exportRange: null, publish: timeRange });
    const distance = { type: 'Line', blockList: [{ timeBaseTime: true, timeType: 20 }], useCustomDistance: true, distanceRange: { start: 'first', end: 'last' } };
    const plan = resolvePanelRange(distance, frame, { start: 1, end: 2 });
    expect(plan.query).toEqual(distance.distanceRange);
    expect(plan.exportRange).toBeNull();
    expect(plan.axis).toBe('distance');
    expect(resolvePanelRange(distance, frame, null, { start: 10.5, end: 50 }).exportRange?.start).toBe(10.5);
    expect(resolvePanelRange(tql, frame, { start: 1, end: 2 }).source).toBe('group');
});
