import path from 'node:path';
const config = jest.requireActual('../../vite.config').default;

jest.mock('vite', () => ({ defineConfig: (config: unknown) => config, normalizePath: (p: string) => p.replace(/\\/g, '/') }));
jest.mock('@vitejs/plugin-react', () => () => ({}));
jest.mock('vite-plugin-svgr', () => () => ({}));

test('Vite injects the import map with normalized Windows HTML and mixed host entry IDs', () => {
    const root = 'C:\\work\\neo-web';
    const plugin = (config as any).plugins.find((plugin: any) => plugin.name === 'neo-panel-import-map');
    const resolve = jest.spyOn(path, 'resolve').mockImplementation((_root, file) => path.win32.join(root, file));
    try {
        const filename = 'C:/work/neo-web/index.html';
        const transform = plugin.transformIndexHtml.handler;
        expect(transform('', { filename })[0]).toMatchObject({ tag: 'script', attrs: { type: 'importmap' } });
        const chunk = (file: string, source: string) => ({ type: 'chunk', isEntry: true, fileName: file, facadeModuleId: source });
        const bundle = {
            react: chunk('react.js', path.win32.join(root, 'src/extensions/host/panelReact.ts')),
            jsx: chunk('jsx.js', 'C:/work/neo-web/src/extensions/host/panelJsx.ts'),
        };
        const [tag] = transform('', { filename, bundle });
        expect(JSON.parse(tag.children).imports).toEqual({ react: '/web/ui/react.js', 'react/jsx-runtime': '/web/ui/jsx.js' });
        expect(transform('', { filename: 'C:/work/neo-web/other.html' })).toBeUndefined();
    } finally { resolve.mockRestore(); }
});
