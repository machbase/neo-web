import { getEcharts } from '@/plugin/echartsRuntime';
import { RenderAttempt } from './attempt';
import { ChartRequestSchedule } from './chartRequestSchedule';
import { activateChartRender, adoptSeries, releaseSeries } from './chartRender';
import { handoff } from './chartHandoff';
import { VisualizationTarget } from './visualizationTarget';
import { prepareVisualization } from './useVisualizationAssets';
import { appendScriptAlways } from '@/assets/ts/ScriptRegister';

const mockInstances = new Map<HTMLElement, { dispose: jest.Mock }>();
jest.mock('@/plugin/echartsRuntime', () => ({ getEcharts: () => ({ getInstanceByDom: (node: HTMLElement) => mockInstances.get(node) }), loadEcharts: async () => {} }));
jest.mock('@/assets/ts/ScriptRegister', () => ({ appendScriptAlways: jest.fn() }));
const original = global.fetch;
afterEach(() => {
    global.fetch = original;
    mockInstances.clear();
    document.body.replaceChildren();
    jest.useRealTimers();
});

test('a synchronous newer bind owns the label before the older candidate resumes', () => {
    const panel = document.createElement('div'), host = document.createElement('div'), label = document.createElement('div');
    document.body.append(panel);
    panel.append(label, host);
    let owner: VisualizationTarget | undefined;
    const accepted: number[] = [];
    const move = (request: number, bind: () => void) => {
        const staging = document.createElement('div');
        document.body.append(staging);
        const target = new VisualizationTarget(staging, document.createElement('div'), String(request), 'chart');
        target.finish(false);
        const attempt = new RenderAttempt(request);
        attempt.run(request);
        attempt.text.innerText = String(request);
        const release = () => staging.remove();
        return handoff({
            panel, host, label, bind, current: () => !owner,
            candidate: { target, attempt, release, discard: () => { target.retire(false); release(); } },
            check: stage => { if (stage === 'response') accepted.push(request); return true; },
            commit: () => { owner = target; }, restore: jest.fn(),
        });
    };
    expect(move(73, () => { expect(move(99, jest.fn())).toBe(true); })).toBe(false);
    expect(host.firstElementChild?.id).toBe('99');
    expect(accepted).toEqual([99]);
    expect(label.innerText).toBe('99');
    owner?.retire();
});

test.each(['throw', 'updated', 'commit'])('a synchronous %s during binding keeps a live owner until the final check', mode => {
    const panel = document.createElement('div'), host = document.createElement('div'), label = document.createElement('div');
    const staging = document.createElement('div');
    const old = document.createElement('div'), next = document.createElement('div');
    document.body.append(panel, staging);
    panel.append(label, host);
    label.innerText = '42';
    const prior = new VisualizationTarget(host, old, 'old', 'chart');
    prior.finish(true);
    const schedule = new ChartRequestSchedule(panel);
    const request = schedule.start(false)!;
    schedule.check(request, 'response');
    schedule.finish(request);
    adoptSeries(panel, old);
    const rows = [0];
    const draw = () => rows.push(2);
    old.addEventListener('cancel-chart-series', () => old.removeEventListener('sibling', draw));
    old.addEventListener('sibling', draw);
    old.dataset.chartSeriesPending = String(request.id);
    const retry = schedule.start(false)!;
    const target = new VisualizationTarget(staging, next, 'next', 'chart');
    target.finish(false);
    const attempt = new RenderAttempt(retry.id);
    attempt.run(retry.id);
    attempt.text.innerText = '73';
    const dispose = jest.fn();
    mockInstances.set(old, { dispose });
    const discard = jest.fn(() => { target.retire(false); staging.remove(); });
    const release = () => staging.remove();
    const check = jest.fn(stage => schedule.check(retry, stage));
    const rollback = jest.fn();
    const move = () => handoff({
        panel, host, label, previous: prior, candidate: { target, attempt, discard, release },
        check, current: () => true, commit: jest.fn(), restore: rollback,
        bind() {
            expect(next.parentElement).toBe(host);
            expect(target.host).toBe(host);
            expect(panel.dataset.chartRequest).toBe(String(request.id));
            if (mode === 'throw') throw Error('resize');
            if (mode === 'updated') schedule.start(false);
        },
    });
    const commit = mode === 'commit';
    if (mode === 'throw') expect(move).toThrow('resize');
    else expect(move()).toBe(commit);
    old.dispatchEvent(new Event('sibling'));
    expect(rows).toEqual(commit ? [0] : [0, 2]);
    expect(staging.isConnected).toBe(false);
    expect(host.firstChild).toBe(commit ? next : old);
    expect(label.innerText).toBe(commit ? '73' : '42');
    expect(dispose).toHaveBeenCalledTimes(Number(commit));
    expect(check.mock.calls.filter(([s]) => s === 'response')).toHaveLength(Number(commit));
    expect(discard).toHaveBeenCalledTimes(Number(!commit));
    expect(rollback).toHaveBeenCalledTimes(Number(!commit));
    expect(document.getElementById(commit ? 'next' : 'old')).toBe(host.firstChild);
    schedule.dispose();
    target.retire();
    prior.retire();
});

test.each(['failed', 'not invoked', 'twice', 'timeout', 'abort', 'taken'])('a %s candidate loses its ECharts instance and private host', async mode => {
    jest.useFakeTimers();
    const panel = document.createElement('div');
    document.body.append(panel);
    const signal = new AbortController();
    const dispose = jest.fn();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    jest.mocked(appendScriptAlways).mockImplementationOnce(async () => {
        const element = document.getElementById('temporary')!;
        mockInstances.set(element, { dispose });
        expect(getEcharts()?.getInstanceByDom(element)).toBeDefined();
        const attempt = Reflect.get(element, 'chartAttempt') as RenderAttempt;
        if (mode !== 'not invoked') attempt.run(1);
        if (mode === 'twice') attempt.run(1);
        if (mode === 'failed') attempt.record(['failed']);
        if (mode === 'taken') attempt.record(['painted']);
    });
    const pending = prepareVisualization({ chartID: 'temporary', jsCodeAssets: ['/asset.js'] }, signal.signal, () => !signal.signal.aborted,
        { panel, generatedRequest: 1, inline: false, mode: 'regular' });
    await jest.advanceTimersByTimeAsync(1);
    expect(document.getElementById('temporary')).toBeNull();
    if (mode === 'abort') signal.abort();
    if (mode === 'timeout') await jest.advanceTimersByTimeAsync(120000);
    const result = await pending;
    if (mode === 'taken') {
        expect(result?.takeElement?.()).toBeDefined();
        result?.discard?.();
        result?.discard?.();
    } else expect(result).toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(document.body.children).toHaveLength(1);
});

test('only the matching request and node release the text, pending rows and painted flag', () => {
    const panel = document.createElement('div');
    const label = document.createElement('div');
    label.className = 'text-panel-value';
    const old = document.createElement('div');
    const next = document.createElement('div');
    panel.append(label, next);
    activateChartRender(old, 1);
    adoptSeries(panel, old);
    activateChartRender(next, 2);
    adoptSeries(panel, next);
    panel.dataset.chartRequest = '2';
    panel.dataset.processed = 'true';
    next.dataset.chartSeriesPending = '2';
    label.innerText = '42';
    const cancel = jest.fn();
    next.addEventListener('cancel-chart-series', cancel);
    releaseSeries(panel, old, 1);
    releaseSeries(panel, next, 1);
    expect(label.innerText).toBe('42');
    expect(panel.dataset.processed).toBe('true');
    expect(cancel).not.toHaveBeenCalled();
    releaseSeries(panel, next, 2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(panel.dataset.processed).toBeUndefined();
    expect(label.innerText).toBe('');
});
