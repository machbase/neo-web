import { createModuleLoader } from './moduleLoader';

const url = (hash: string) => `/public/.neo-extensions-assets/field-note/panels/note.${hash.repeat(64)}.mjs`;
const first = url('a'), second = url('b');
const definition = { View: () => null };

test('caches a shared import by immutable URL, including simultaneous consumers', async () => {
    const importer = jest.fn().mockResolvedValue({ default: definition });
    const load = createModuleLoader(importer);
    const refresh = jest.fn();
    await Promise.all([load(first, refresh), load(first, refresh)]);
    expect(await load(first, refresh)).toEqual({ status: 'loaded', url: first, definition });
    expect(importer).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
});

test('any module failure refreshes once and retries only the changed URL', async () => {
    const importer = jest.fn().mockRejectedValueOnce(Error('syntax or network')).mockResolvedValueOnce({ default: definition });
    const refresh = jest.fn().mockResolvedValue(second);
    expect(await createModuleLoader(importer)(first, refresh)).toEqual({ status: 'loaded', url: second, definition });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(importer.mock.calls).toEqual([[first], [second]]);
});

test.each([[first, 'error', 1], [undefined, 'withdrawn', 1], [second, 'error', 2]] as const)('recovery returning %s ends with %s', async (replacement, status, calls) => {
    const importer = jest.fn().mockRejectedValue(Error('opaque'));
    const refresh = jest.fn().mockResolvedValue(replacement);
    expect((await createModuleLoader(importer)(first, refresh)).status).toBe(status);
    expect(importer).toHaveBeenCalledTimes(calls);
    expect(refresh).toHaveBeenCalledTimes(1);
});

test('a registry outage is distinct from a withdrawn panel', async () => {
    const load = createModuleLoader(jest.fn().mockRejectedValue(Error('failed')));
    expect(await load(first, jest.fn().mockRejectedValue(Error('offline')))).toEqual({ status: 'error', url: first, message: 'offline' });
});

test('a subsequent retry of a transiently failed URL uses a bounded retry query to bypass cached browser ESM rejections', async () => {
    const importer = jest.fn()
        .mockRejectedValueOnce(Error('HTTP 500'))
        .mockResolvedValueOnce({ default: definition });
    const load = createModuleLoader(importer);
    expect(await load(first, jest.fn().mockResolvedValue(first))).toEqual({ status: 'error', url: first, message: 'HTTP 500' });
    expect(await load(first, jest.fn().mockResolvedValue(first))).toEqual({ status: 'loaded', url: first, definition });
    expect(importer.mock.calls).toEqual([[first], [`${first}?retry=1`]]);
    // Once loaded, canonical URL is cached for all consumers.
    expect(await load(first, jest.fn())).toEqual({ status: 'loaded', url: first, definition });
    expect(importer).toHaveBeenCalledTimes(2);
});

test('after five failed retries a refresh is required for the same URL, but a replacement can still load', async () => {
    const importer = jest.fn().mockRejectedValue(Error('offline'));
    const load = createModuleLoader(importer);
    const refresh = jest.fn().mockResolvedValue(first);
    for (let i = 0; i < 5; i++) expect((await load(first, refresh)).status).toBe('error');
    const exhausted = await load(first, refresh);
    expect(exhausted).toMatchObject({ status: 'exhausted', message: expect.stringMatching(/retry limit.*refresh the page/i) });
    expect(await load(first, refresh)).toEqual(exhausted);
    expect(importer.mock.calls.flat()).toEqual([first, ...[1, 2, 3, 4, 5].map(n => first + '?retry=' + n)]);
    importer.mockResolvedValueOnce({ default: definition });
    refresh.mockResolvedValue(second);
    expect(await load(first, refresh)).toEqual({ status: 'loaded', url: second, definition });
});

test('non-stringifiable thrown values still return a structured error result', async () => {
    const importer = jest.fn();
    const load = createModuleLoader(importer);
    const refresh = jest.fn().mockResolvedValue(first);
    importer.mockRejectedValueOnce(Object.create(null));
    expect(await load(first, refresh)).toEqual({ status: 'error', url: first, message: 'Failed to load extension module.' });

    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    importer.mockRejectedValueOnce(proxy);
    expect(await load(first, refresh)).toEqual({ status: 'error', url: first, message: 'Failed to load extension module.' });
});
