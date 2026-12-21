// The saved names predate localization. Keep the original plurals for existing consumers.
const periods = [
    [1, '5s', '5 seconds'],
    [2, '10s', '10 seconds'],
    [3, '5m', '5 minutes'],
    [4, '10m', '10 minutes'],
    [5, '1h', '1 hour'],
    [6, '3h', '3 hour', '3 hours'],
    [7, '1d', '1 days', '1 day'],
    [8, '3d', '3 days'],
    [9, '1M', '1 months', '1 month'],
    [10, '1y', '1 year'],
] as const;

export type TimePresetKey = { id: (typeof periods)[number][0]; variant: 'label' | 'data' | 'first' };

function numericPresets(variant: 'label' | 'data') {
    const data = variant === 'data';
    const end = data ? 'last' : 'now';
    return periods.map(([id, duration, label]) => ({
        key: data ? id + 49 : id,
        name: `Last ${label}${data ? ' of data' : ''}`,
        value: [`${end}-${duration}`, end],
        presetKey: { id, variant } as TimePresetKey,
    }));
}

function firstPresets() {
    return periods.map(([id, duration, label, firstLabel = label]) => {
        const end = `first+${duration}`;
        return {
            key: end,
            name: `First ${firstLabel} of data`,
            value: ['first', end],
            presetKey: { id, variant: 'first' } as TimePresetKey,
        };
    });
}

export const TIME_RANGE_NOW = numericPresets('label');
export const TIME_RANGE = [numericPresets('label'), numericPresets('data')];
export const TIME_RANGE_PRESETS = [...TIME_RANGE, firstPresets()];
