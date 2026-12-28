import { canReplace, decide, RenderAttempt, type Slot } from './attempt';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';

test('a revoked, uninvoked or duplicate script never replaces a panel', async () => {
    expect(decide(['painted'], true, true)).toBe('aborted');
    expect(decide(['painted'], false, false)).toBe('failed');
    const attempt = new RenderAttempt(4);
    expect(attempt.run(4)).toBe(true);
    expect(attempt.run(4)).toBe(false);
    expect(attempt.invoked).toBe(false);
    expect(await attempt.ready).toBe('failed');
    expect(new RenderAttempt(3).run(4)).toBe(false);
});

test('pending siblings survive first paint, transport failures take precedence over empty and query errors', () => {
    const slots: Slot[] = ['painted', 'pending', 'failed', 'drawnError', 'empty'];
    for (const first of slots) for (const second of slots) {
        const state = decide([first, second], true, false);
        const winner = slots.find(slot => slot === first || slot === second)!;
        expect(state).toBe(winner === 'pending' ? 'waiting' : winner === 'drawnError' ? 'queryError' : winner);
        expect(canReplace('regular', state)).toBe(['painted', 'empty', 'drawnError'].includes(winner));
        expect(canReplace('overlap', state)).toBe(winner === 'painted');
    }
});

const success = (rows: unknown[]) => ({ success: true, data: { rows } });
const error = { success: false, reason: 'bad SQL' };
const ok = success([[1, 0]]);
const settle = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
function scene() {
    const element = document.createElement('div');
    document.body.append(element);
    const chart = { getDom: () => element, getModel: () => ({}), getWidth: () => 300, setOption: jest.fn() };
    const option = { series: [{ data: [], detail: {}, pointer: { itemStyle: { color: 'auto' } } }, { data: [] }] };
    let index = 0;
    const draw = async (type: string, results: unknown[], fake = -1) => {
        const request = ++index;
        const attempt = new RenderAttempt(request);
        Object.assign(element, { chartAttempt: attempt });
        element.dataset.chartRequest = String(request);
        const queries = results.map((_, idx) => ({ query: String(idx), color: idx ? 'yellow' : 'green', isFakePlaceholder: idx === fake,
            dataType: type === 'line' || type === 'text' ? 'TIME_VALUE' : 'NAME_VALUE' }));
        const js = DashboardChartCodeParser({ color: [['default', 'green']], digit: 0 }, type, queries, '1.0.1', false, 'panel', [], request);
        new Function('_chart', '_chartOption', 'fetch', js)(chart, option, async (_: string, args: any) => {
            const body: any = results[Number(args.body)];
            return { ok: body.success, status: 500, json: () => body };
        });
        await settle();
        expect(attempt.invoked).toBe(true);
        expect(element.dataset.chartSeriesPending).toBeUndefined();
        return attempt;
    };
    return { chart, option, draw, element };
}

test('one graphic removal per error lifetime leaves threshold graphics alone and later errors visible', async () => {
    const { chart, draw, element } = scene();
    expect(await (await draw('line', [error])).ready).toBe('queryError');
    await draw('line', [ok, ok]);
    const removals = () => chart.setOption.mock.calls.filter(([opt]) => opt.graphic?.some((item: any) => item.$action === 'remove'));
    expect(removals()).toEqual([[{ graphic: [{ id: 'neo-chart-error', $action: 'remove' }] }]]);
    await draw('line', [ok, error]);
    expect(removals()).toHaveLength(1);
    await draw('line', [ok]);
    expect(removals()).toHaveLength(2);
    expect(await (await draw('line', [{ success: false, reason: '  ' }])).ready).toBe('failed');
    element.remove();
});
test.each(['pie', 'gauge'])('%s assembles valid values even when the last response fails', async type => {
    const { option, draw, element } = scene();
    expect(await (await draw(type, [success([[{ value: 0 }]]), error])).ready).toBe('painted');
    expect(option.series[0].data).toEqual([type === 'pie' ? { value: 0, itemStyle: { color: 'green' } } : { value: 0 }]);
    if (type === 'gauge') expect(option.series[0].pointer?.itemStyle.color).toBe('auto');
    element.remove();
});

test.each(['pie', 'gauge'])('%s keeps a later SQL error beside 42 until the next successful paint', async type => {
    const { chart, option, draw, element } = scene();
    const value = success([[{ value: 42 }]]);
    const removals = () => chart.setOption.mock.calls.filter(([opt]) => opt.graphic?.[0]?.$action === 'remove');
    try {
        await draw(type, [value, error]);
        expect(option.series[0].data).toMatchObject([{ value: 42 }]);
        expect(removals()).toHaveLength(0);
        expect(option).toMatchObject({ graphic: [{ id: 'neo-chart-error', style: { text: 'bad SQL' } }] });
        await draw(type, [value, value]);
        expect(removals()).toHaveLength(1);
        expect(option).not.toHaveProperty('graphic');
        await draw(type, [error, value]);
        expect(removals()).toHaveLength(2);
        expect(option).not.toHaveProperty('graphic');
    } finally { element.remove(); }
});
test('Text binds label and spark together, rejects a failed pair and ignores a fake spark', async () => {
    const { draw, element } = scene();
    const label = document.createElement('div');
    const value = (n: number) => success([[{ value: n }]]);
    for (const n of [42, 500, 73]) {
        const attempt = await draw('text', [n === 500 ? error : value(n), ok], n === 73 ? 1 : -1);
        const verdict = await attempt.ready;
        expect(verdict).toBe(n === 500 ? 'failed' : 'painted');
        if (verdict === 'painted') attempt.bindText(label);
        expect(String(label.innerText)).toContain(n === 73 ? '73' : '42');
    }
    element.remove();
});

test('all 81 four-step sequences remove only the active error on the next paint', async () => {
    const empty = success([]);
    for (let sequence = 0; sequence < 81; sequence++) {
        const { chart, draw, element } = scene();
        let visible = false;
        for (let i = 0; i < 4; i++) {
            const result = [ok, error, empty][Math.floor(sequence / 3 ** i) % 3];
            chart.setOption.mockClear();
            await draw('line', [result]);
            const removed = chart.setOption.mock.calls.flatMap(([option]) =>
                option.graphic?.filter((item: any) => item.$action === 'remove') ?? []);
            expect(removed).toEqual(visible && result === ok ? [{ id: 'neo-chart-error', $action: 'remove' }] : []);
            visible = result !== ok;
        }
        element.remove();
    }
});
