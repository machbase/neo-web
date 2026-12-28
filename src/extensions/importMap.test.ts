import { createElement, useContext } from 'react';
import { renderHook } from '@testing-library/react';
import { useBoardActive, useBoardRefresh, useBoardTime, usePanelSync } from '@machbase/neo-web';
import { ExtensionPanelProvider } from './host/ExtensionPanelProvider';
import { BoardProviders } from '@/components/dashboard/extensions/BoardProviders';
import * as board from '@/dashboardRuntime/boardContext';
import * as hostTime from './host/boardTime';
import * as hostActivity from './host/boardActivity';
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

describe.each(['win32', 'posix'] as const)('%s reload scope', platform => {
    test.each([
        ['src/extensions/host/panelContext.ts', true, true],
        ['src/extensions/host/panelContext.ts', false, false],
        ['src/extensions/host-neighbor/panelContext.ts', true, false],
        ['src/dashboardRuntime/boardContext.ts', true, true],
        ['src/dashboardRuntime/boardContext.ts', false, false],
        ['src/dashboardRuntime/other.ts', true, false],
        ['src/dashboardRuntime/boardContext.tsx', true, false],
    ] as const)('%s loaded=%s reload=%s', (relative, loaded, reload) => {
        const plugin = config.plugins.find((item: any) => item.name === 'neo-extension-import-map');
        const root = platform === 'win32' ? 'C:\\work\\neo-web' : '/work/neo-web';
        const join = (file: string) => path[platform].join(root, file);
        const send = jest.fn();
        const resolve = jest.spyOn(path, 'resolve').mockImplementation((_root, file) => join(file));
        let result;
        try {
            result = plugin.handleHotUpdate({ file: join(relative), modules: loaded ? [{}] : [], server: { ws: { send } } });
        } finally { resolve.mockRestore(); }
        expect(result).toEqual(reload ? [] : undefined);
        expect(send.mock.calls).toEqual(reload ? [[{ type: 'full-reload' }]] : []);
    });
});

test('the native SDK reads panel links from the shared board context', () => {
    const panels = [{ id: 'self', type: 'Extension', extension: { syncController: true } }, { id: 'peer', type: 'Line' }];
    const groups = [{ id: 'g', name: '', panelIds: ['self', 'peer'] }];
    const refresh = new board.BoardRefreshChannel();
    const { result } = renderHook(() => ({ sdk: usePanelSync(), binding: useContext(board.BoardSyncContext) }), {
        wrapper: ({ children }) => createElement(BoardProviders, { refresh, panels, groups,
            children: createElement(ExtensionPanelProvider, { board: {}, panel: panels[0], surface: 'main', children }),
        }),
    });
    expect(result.current.binding?.groups).toEqual(groups);
    expect(result.current.sdk?.linkedPanelIds).toEqual(['peer']);
});

test('the native SDK reads the actual contexts supplied by BoardProviders', () => {
    expect(hostTime.BoardRangeContext).toBe(board.BoardRangeContext);
    expect(hostTime.BoardTimeContext).toBe(board.BoardTimeContext);
    expect(hostActivity.BoardActiveContext).toBe(board.BoardActiveContext);
    expect(hostActivity.BoardRefreshContext).toBe(board.BoardRefreshContext);
    const refresh = new board.BoardRefreshChannel();
    const listener = jest.fn();
    const { result } = renderHook(() => {
        useBoardRefresh(listener);
        return { sdk: useBoardTime(), board: useContext(board.BoardRangeContext), active: useBoardActive() };
    }, {
        wrapper: ({ children }) => createElement(BoardProviders, { refresh, active: false, boardRange: { min: 10, max: 20 }, children }),
    });
    expect(result.current.sdk).toBe(result.current.board);
    expect(result.current.sdk).toEqual({ start: 10, end: 20 });
    expect(result.current.active).toBe(false);
    refresh.emit();
    expect(listener).toHaveBeenCalledTimes(1);
});
