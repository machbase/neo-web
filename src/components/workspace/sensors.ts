export function sensorState(last: number, now: number, expected: number) {
    if (!Number.isFinite(last) || last <= 0) return 'No samples';
    const dt = (now - last) / 1000;
    if (dt < -expected) return 'Future timestamp';
    if (dt >= expected * 5) return 'Stopped';
    if (dt >= expected * 2) return 'Delayed';
    return 'Current';
}
export function assetPath(name: string, doc: unknown, keys: string[]) {
    try {
        const obj = typeof doc === 'string' ? JSON.parse(doc) : doc;
        if (obj && typeof obj === 'object') {
            const fields = keys.length ? keys : ['factory', 'plant', 'line', 'equipment', 'device', 'sensor'];
            const values = fields
                .map((k) => obj[k])
                .filter((v) => typeof v === 'string' || typeof v === 'number')
                .map(String);
            if (values.length) return values;
        }
    } catch {
        /* A malformed metadata value must not hide the tag itself. */
    }
    const parts = name.split(/[./:]/).filter(Boolean);
    return parts.length > 1 ? parts.slice(0, -1) : ['Unassigned'];
}
