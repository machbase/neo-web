import { act, render, waitFor } from '@testing-library/react';
import { rpcMarkdownRender } from '@/api/repository/markdown';
import { rpcMarkdownRender as renderPublic } from '@/public-dashboard/api/repository/api';
import { Markdown as PublicMarkdown } from '@/public-dashboard/components/worksheet/Markdown';
import { Markdown } from './Markdown';

jest.mock('../../assets/md/md.css?inline', () => '', { virtual: true });
jest.mock('@/plugin/mermaid', () => ({ __esModule: true, default: jest.fn(), redrawMermaid: jest.fn() }));
jest.mock('@/public-dashboard/plugin/mermaid', () => jest.fn());
jest.mock('@/api/repository/markdown', () => ({ rpcMarkdownRender: jest.fn() }));
jest.mock('@/public-dashboard/api/repository/api', () => ({ rpcMarkdownRender: jest.fn() }));
let mockScheme = 'dark';
jest.mock('@/design-system/theme', () => ({
    ...jest.requireActual('@/design-system/theme'),
    useThemeVersion: () => mockScheme === 'dark' ? 0 : 1,
    currentScheme: () => mockScheme,
}));

const root = window.location.origin + '/web/api/tql';

// No Recoil root. Identical contents in different directories must still get distinct referers.
describe.each([
    { name: 'app', Component: Markdown, rpc: jest.mocked(rpcMarkdownRender) },
    { name: 'public', Component: PublicMarkdown, rpc: jest.mocked(renderPublic) },
])('$name markdown', ({ Component, rpc }) => {
    const page = (contents: string, path?: string, active = true) =>
        <Component pIdx={1} pType="mrk" pContents={contents} pBasePath={path} isActiveTab={active} />;
    const article = (container: HTMLElement) => {
        const shadow = [...container.querySelectorAll('div')].find(node => node.shadowRoot)?.shadowRoot;
        return (shadow ?? container)?.querySelector('article')?.textContent;
    };

    beforeEach(() => {
        mockScheme = 'dark';
        rpc.mockReset().mockResolvedValue('<div>rendered</div>');
    });

    it('uses only the supplied server file, with segment encoding and a bare root for drafts/local files', async () => {
        const { rerender, container } = render(page('same', '/a.DSH/1 #.MD'));
        await waitFor(() => expect(article(container)).toBe('rendered'));
        rerender(page('same', '/b/1 #.MD'));
        rerender(page('same', ''));
        rerender(page('local'));
        await act(async () => {});
        expect(rpc.mock.calls.map(call => call[2])).toEqual([root + '/a.DSH/1%20%23.MD', root + '/b/1%20%23.MD', root, root]);
    });

    it('defers mount, overwrite, move and scheme changes until active, then renders the current worksheet once', async () => {
        const hidden = (contents: string, path: string, active = false) =>
            <Component pIdx={1} pType="wrk-mrk" pContents={contents} pFilePath={path} isActiveTab={active} />;
        const { rerender } = render(hidden('old', '/a.wrk'));
        rerender(hidden('new', '/a.wrk'));
        rerender(hidden('new', '/folder/b.wrk'));
        mockScheme = 'light';
        rerender(hidden('new', '/folder/b.wrk'));
        expect(rpc).not.toHaveBeenCalled();
        await act(async () => rerender(hidden('new', '/folder/b.wrk', true)));
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith('new', false, root + '/folder/b.wrk');
        mockScheme = 'dark';
        await act(async () => rerender(hidden('new', '/folder/b.wrk', true)));
        expect(rpc).toHaveBeenLastCalledWith('new', true, root + '/folder/b.wrk');
    });

    it('discards an older response and an in-flight response after hiding', async () => {
        let release!: (value: string) => void;
        const delay = () => new Promise<string>(resolve => { release = resolve; });
        rpc.mockImplementationOnce(delay);
        const { rerender, container } = render(page('slow'));
        rerender(page('latest'));
        await waitFor(() => expect(article(container)).toBe('rendered'));
        await act(async () => release('stale'));
        expect(article(container)).toBe('rendered');
        rpc.mockImplementationOnce(delay);
        rerender(page('loading'));
        rerender(page('hidden', '', false));
        await act(async () => release('also stale'));
        expect(article(container)).not.toBe('also stale');
        expect(rpc).toHaveBeenCalledTimes(3);
    });
});
