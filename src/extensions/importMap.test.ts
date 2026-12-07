import path from 'node:path';
const config = jest.requireActual('../../vite.config').default;

jest.mock('vite', () => ({ defineConfig: (config: unknown) => config, normalizePath: (p: string) => p.replace(/\\/g, '/') }));
jest.mock('@vitejs/plugin-react', () => () => ({}));
jest.mock('vite-plugin-svgr', () => () => ({}));

test('Vite injects the import map with normalized Windows HTML and mixed host entry IDs', () => {
    const root = 'C:\\work\\neo-web';
    const plugin = (config as any).plugins.find((plugin: any) => plugin.name === 'neo-extension-import-map');
    const resolve = jest.spyOn(path, 'resolve').mockImplementation((_root, file) => path.win32.join(root, file));
    try {
        const filename = 'C:/work/neo-web/index.html';
        const transform = plugin.transformIndexHtml.handler;
        expect(transform('', { filename })[0]).toMatchObject({ tag: 'script', attrs: { type: 'importmap' } });
        const chunk = (file: string, source: string) => ({ type: 'chunk', isEntry: true, fileName: file, facadeModuleId: source });
        const bundle = {
            react: chunk('react.js', path.win32.join(root, 'src/extensions/host/react.ts')),
            sdk: chunk('sdk.js', path.win32.join(root, 'src/extensions/host/neoWeb.ts')),
            jsx: chunk('jsx.js', 'C:/work/neo-web/src/extensions/host/jsxRuntime.ts'),
        };
        const [tag] = transform('', { filename, bundle });
        expect(JSON.parse(tag.children).imports).toEqual({ react: '/web/ui/react.js', 'react/jsx-runtime': '/web/ui/jsx.js', '@machbase/neo-web': '/web/ui/sdk.js' });
        expect(transform('', { filename: 'C:/work/neo-web/other.html' })).toBeUndefined();
    } finally { resolve.mockRestore(); }
});

test('a loaded host edit reloads native extensions, while unrelated updates follow normal HMR', () => {
    const plugin = config.plugins.find((plugin: any) => plugin.name === 'neo-extension-import-map');
    const send = jest.fn();
    const edit = (file: string, modules: unknown[]) => plugin.handleHotUpdate({
        file: path.resolve(__dirname, file), modules, server: { ws: { send } },
    });
    expect(edit('host/panelContext.ts', [{}])).toEqual([]);
    expect(edit('host/panelHooks.test.tsx', [])).toBeUndefined();
    expect(edit('host-neighbor/component.tsx', [{}])).toBeUndefined();
    expect(send.mock.calls).toEqual([[{ type: 'full-reload' }]]);
});
