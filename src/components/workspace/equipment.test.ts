import { assetPath, sensorState } from './sensors';
test('server availability cannot make an idle sensor current', () => {
    const now = 1700000000000;
    expect([NaN, now, now - 120000, now - 300000, now + 61000].map((n) => sensorState(n, now, 60))).toEqual([
        'No samples',
        'Current',
        'Delayed',
        'Stopped',
        'Future timestamp',
    ]);
});
test('order comes from schema and preserves the parent, tag paths are fallback only', () => {
    expect(assetPath('P01', '{"line":"L","unit":"P","site":"A"}', ['site', 'line', 'unit'])).toEqual(['A', 'L', 'P']);
    expect(assetPath('Plant.A.Sensor', 'broken', [])).toEqual(['Plant', 'A']);
    expect(assetPath('Sensor', null, [])).toEqual(['Unassigned']);
});
