import { appendScriptAlways, appendScriptOnce } from './ScriptRegister';
import { __setEchartsRuntimeForTest, ECHARTS_SRC, loadEcharts } from '@/plugin/echartsRuntime';

test('concurrent panels keep their in-flight script and receive their own result', async () => {
    const result = appendScriptAlways('/first.js');
    const first = document.querySelector<HTMLScriptElement>('script[src="/first.js"]')!;
    const next = appendScriptAlways('/next.js');
    const second = document.querySelector<HTMLScriptElement>('script[src="/next.js"]')!;
    const bothConnected = first.isConnected && second.isConnected;
    expect(second.async).toBe(true);
    first.remove();
    first.dispatchEvent(new Event('error'));
    second.dispatchEvent(new Event('load'));
    await expect(result).rejects.toThrow('/first.js');
    await expect(next).resolves.toBeUndefined();
    expect(bothConnected).toBe(true);
    second.remove();
});

test('removing a pending tag without an error event rejects its loading promise', async () => {
    const pending = appendScriptAlways('/removed.js');
    document.querySelector('script[src="/removed.js"]')!.remove();
    await expect(pending).rejects.toThrow('/removed.js');
});

test.each(['load', 'error'])('a leased script waits for native %s even after its tag is removed', async event => {
    let settled = false;
    const pending = appendScriptAlways('/leased.js', { waitForExecution: true })
        .then(() => 'load', () => 'error')
        .finally(() => { settled = true; });
    const script = document.querySelector('script[src="/leased.js"]')!;
    script.remove();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    script.dispatchEvent(new Event(event));
    await expect(pending).resolves.toBe(event);
});

test('both consumers see the same theme error and the next panel can reload it', async () => {
    const first = appendScriptOnce('/shared-theme.js');
    expect(appendScriptOnce('/shared-theme.js')).toBe(first);
    const tag = document.querySelector('script[src="/shared-theme.js"]')!;
    tag.dispatchEvent(new Event('error'));
    await expect(first).rejects.toThrow('/shared-theme.js');

    expect(tag.isConnected).toBe(false);
    const retry = appendScriptOnce('/shared-theme.js');
    document.querySelector('script[src="/shared-theme.js"]')!.dispatchEvent(new Event('load'));
    await expect(retry).resolves.toBeUndefined();
});

test('a detached ECharts download installs one runtime for all callers', async () => {
    __setEchartsRuntimeForTest(undefined);
    const first = loadEcharts();
    // Record an early failure too, without leaving an unhandled rejection on the old loader.
    const settled = first.catch(error => error);
    const tag = document.querySelector<HTMLScriptElement>(`script[src="${ECHARTS_SRC}"]`)!;
    tag.remove();
    await new Promise(resolve => setTimeout(resolve, 0));
    const second = loadEcharts();
    const runtime = { registerTheme: jest.fn() };
    Reflect.set(window, 'echarts', runtime);
    tag.dispatchEvent(new Event('load'));
    expect(second).toBe(first);
    expect(document.querySelector(`script[src="${ECHARTS_SRC}"]`)).toBeNull();
    expect(await settled).toBe(runtime);
    expect(await second).toBe(Reflect.get(window, 'echarts'));
    __setEchartsRuntimeForTest(undefined);
});
