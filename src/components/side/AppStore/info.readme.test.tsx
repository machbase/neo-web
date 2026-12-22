import moment from 'moment';
import i18n from '@/i18n';
// issue #1452 — an INSTALLED package's README comes from disk and nowhere else
// (the same rule as its icon), and must not be blocked by the github-metadata
// guard. Only a package that is not installed goes to GitHub.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { AppInfo } from './info';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { getPkgMarkdown } from '@/api/repository/appStore';
import { readLocalReadme } from '@/api/repository/onpremCatalog';

jest.mock('@/api/repository/appStore', () => ({
    getPkgMarkdown: jest.fn(),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({
    readLocalReadme: jest.fn(),
}));
jest.mock('./pkgLifecycle/usePkgCommand', () => ({
    usePkgCommand: () => jest.fn(),
}));
jest.mock('./PkgDetailChecks', () => ({
    ...jest.requireActual('./PkgDetailChecks'),
    PkgDetailChecks: ({ onFinished }: { onFinished: (o: object) => void }) => <button onClick={() => onFinished({ ok: false, completed: 0, log: 'port 8080 is in use' })}>ran</button>,
}));
jest.mock('@/components/worksheet/Markdown', () => ({
    Markdown: ({ pContents, isActiveTab }: { pContents: string; isActiveTab?: boolean }) => (
        <div data-testid="readme" data-active={String(isActiveTab)}>{pContents}</div>
    ),
}));

// The detail view is wrapped in split-pane-react, which observes its container on
// mount. jsdom has no ResizeObserver and the pane geometry is irrelevant here.
class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}
(global as any).ResizeObserver = (global as any).ResizeObserver ?? ResizeObserverStub;

const mockGetPkgMarkdown = getPkgMarkdown as jest.MockedFunction<any>;
const mockReadLocalReadme = readLocalReadme as jest.MockedFunction<any>;

const GITHUB = { full_name: 'machbase/neo-pkg-demo', default_branch: 'main' };

const renderInfo = (app: any, isActiveTab?: boolean) =>
    render(
        <RecoilRoot>
            <AppInfo pCode={{ app }} pIsActiveTab={isActiveTab} />
        </RecoilRoot>
    );

beforeEach(() => {
    jest.clearAllMocks();
});

test.each([
    { types: ['app', 'library'], labels: ['Type: App, Library', '유형: 앱, 라이브러리', '種類：アプリ, ライブラリ', '类型：应用, 库'] },
    { types: undefined, labels: ['Type: Unspecified', '유형: 미지정', '種類：未指定', '类型：未指定'] },
])('the detail page uses the filter labels without changing package metadata ($types)', async ({ types, labels }) => {
    mockReadLocalReadme.mockResolvedValue('# Example');
    const app = { name: 'neo-pkg-demo', installed_frontend: true, installed_neoTypes: types, github: GITHUB };
    const before = JSON.stringify(app);
    renderInfo(app);
    await screen.findByTestId('readme');
    try {
        for (const [index, language] of ['en', 'ko', 'ja', 'zh'].entries()) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(screen.getByTestId('package-types').textContent).toBe(labels[index]);
        }
        expect(mockReadLocalReadme).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(app)).toBe(before);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('background AppInfo forwards isActiveTab=false to Markdown until activated', async () => {
    mockReadLocalReadme.mockResolvedValue('# background readme');
    const app = { name: 'neo-pkg-demo', installed_frontend: true, github: GITHUB };

    const view = renderInfo(app, false);
    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('background readme'));
    expect(screen.getByTestId('readme')).toHaveAttribute('data-active', 'false');

    view.rerender(
        <RecoilRoot>
            <AppInfo pCode={{ app }} pIsActiveTab />
        </RecoilRoot>
    );
    expect(screen.getByTestId('readme')).toHaveAttribute('data-active', 'true');
});

test('installed package with a local README never touches the remote path', async () => {
    mockReadLocalReadme.mockResolvedValue('# from disk');

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: true, github: GITHUB });

    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('from disk'));
    expect(mockReadLocalReadme).toHaveBeenCalledWith('neo-pkg-demo');
    expect(mockGetPkgMarkdown).not.toHaveBeenCalled();
});

// THE RULE: an installed package never falls through to GitHub. The pane would
// otherwise follow the network rather than what is installed, and show the
// default branch's README instead of the installed version's.
test('installed package with NO local README says so — and never goes remote', async () => {
    mockReadLocalReadme.mockResolvedValue(null);
    mockGetPkgMarkdown.mockResolvedValue('# from hub');

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: true, github: GITHUB });

    await waitFor(() => expect(screen.getByText('This package has no README.md installed on this server.')).toBeInTheDocument());
    expect(mockGetPkgMarkdown).not.toHaveBeenCalled();
    expect(screen.queryByText('No repository information available.')).not.toBeInTheDocument();
});

test('a failing remote README (not installed) keeps the existing error message', async () => {
    mockGetPkgMarkdown.mockRejectedValue(new Error('Network Error'));

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: false, github: GITHUB });

    await waitFor(() => expect(screen.getByText('Network Error')).toBeInTheDocument());
    expect(screen.queryByTestId('readme')).not.toBeInTheDocument();
});

// REGRESSION: the github guard is an early return. A package installed from a
// local archive has no github block, so reading the local README after that guard
// would mean its README could never render.
test('installed package with NO github block still renders its local README', async () => {
    mockReadLocalReadme.mockResolvedValue('# offline package');

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: true });

    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('offline package'));
    expect(mockGetPkgMarkdown).not.toHaveBeenCalled();
    expect(screen.queryByText('No repository information available.')).not.toBeInTheDocument();
});

test('not-installed package skips the local read entirely', async () => {
    mockGetPkgMarkdown.mockResolvedValue('# from hub');

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: false, github: GITHUB });

    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('from hub'));
    expect(mockReadLocalReadme).not.toHaveBeenCalled();
});

test('not installed and no github metadata keeps the original message', async () => {
    renderInfo({ name: 'neo-pkg-demo', installed_frontend: false });

    await waitFor(() => expect(screen.getByText('No repository information available.')).toBeInTheDocument());
    expect(mockGetPkgMarkdown).not.toHaveBeenCalled();
});

test('the local README is rendered verbatim — no raw.githubusercontent rewriting', async () => {
    mockReadLocalReadme.mockResolvedValue('![shot](./docs/shot.png)');

    renderInfo({ name: 'neo-pkg-demo', installed_frontend: true, github: GITHUB });

    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('![shot](./docs/shot.png)'));
    expect(screen.getByTestId('readme').textContent).not.toContain('raw.githubusercontent.com');
});

// issue #1570 F-26 — catalog homepage/license values are opened only as http(s),
// detached from this tab.
describe('catalog links', () => {
    let open: jest.SpyInstance;
    beforeEach(() => {
        mockGetPkgMarkdown.mockResolvedValue('# from hub');
        open = jest.spyOn(window, 'open').mockImplementation(() => null);
    });
    afterEach(() => open.mockRestore());

    test('a script homepage or license url is not opened', async () => {
        renderInfo({
            name: 'neo-pkg-demo',
            installed_frontend: false,
            github: { ...GITHUB, homepage: "javascript:opener.document.title='x'", license: { name: 'MIT', url: 'javascript:alert(1)' } },
        });
        await waitFor(() => expect(screen.getByTestId('readme')).toBeInTheDocument());
        screen.getByText("javascript:opener.document.title='x'").click();
        screen.getByText('MIT').click();
        expect(open).not.toHaveBeenCalled();
    });

    test('an https homepage or license url opens with noopener', async () => {
        renderInfo({
            name: 'neo-pkg-demo',
            installed_frontend: false,
            github: { ...GITHUB, homepage: 'https://example.com', license: { name: 'MIT', url: 'https://example.com/LICENSE' } },
        });
        await waitFor(() => expect(screen.getByTestId('readme')).toBeInTheDocument());
        screen.getByText('https://example.com').click();
        screen.getByText('MIT').click();
        expect(open).toHaveBeenNthCalledWith(1, 'https://example.com', '_blank', 'noopener,noreferrer');
        expect(open).toHaveBeenNthCalledWith(2, 'https://example.com/LICENSE', '_blank', 'noopener,noreferrer');
    });
});

// issue #1587 — a page opened before the hub answered keeps the card it was opened with.
// What it shows is the catalog's card of now, not half of each.
test('the hub answers after the page was opened: the header and the README follow', async () => {
    mockReadLocalReadme.mockResolvedValue(null);
    mockGetPkgMarkdown.mockResolvedValue('# from hub');
    const opened = { name: 'neo-pkg-demo', latest_version: '1.0.0', github: { full_name: '', description: '' }, versions: [] };
    const now = { ...opened, latest_version: '2.0.0', github: { ...GITHUB, description: 'what the hub says it is' } };

    render(
        <RecoilRoot initializeState={({ set }) => set(gCatalogAll, [now] as any)}>
            <AppInfo pCode={{ app: opened }} />
        </RecoilRoot>
    );

    await waitFor(() => expect(screen.getByTestId('readme')).toHaveTextContent('from hub'));
    expect(screen.getByText('v2.0.0')).toBeInTheDocument();
    expect(screen.getByText('what the hub says it is')).toBeInTheDocument();
});

// issue #1587 — the refresh that follows a run writes the open tab anew.
test('the log of a run stays through the refresh after it, and goes with the package', async () => {
    mockReadLocalReadme.mockResolvedValue('# readme');
    const app = { name: 'neo-pkg-demo', installed_frontend: true, github: GITHUB };
    const page = (a: any) => (
        <RecoilRoot>
            <AppInfo pCode={{ app: a }} />
        </RecoilRoot>
    );
    const { rerender } = render(page(app));
    await act(async () => void fireEvent.click(screen.getByText('ran')));
    expect(screen.getByText('port 8080 is in use')).toBeInTheDocument();
    await act(async () => rerender(page({ ...app, installed_version: '1.0.0' })));
    expect(screen.getByText('port 8080 is in use')).toBeInTheDocument();
    await act(async () => rerender(page({ ...app, name: 'neo-pkg-other' })));
    expect(screen.queryByText('port 8080 is in use')).not.toBeInTheDocument();
});

// issue #1587 — the header, the button beside it and the card name one version.
test('the header names the version that can be installed, and offers no update that cannot be', async () => {
    mockReadLocalReadme.mockResolvedValue('# readme');
    mockGetPkgMarkdown.mockResolvedValue('# readme');
    const hub = (version: string, minServer = '') => ({ version, minServer, origin: { from: 'hub', ref: version } });
    const show = (app: any) =>
        render(
            <RecoilRoot
                initializeState={({ set }) => {
                    set(gCatalogAll, [app]);
                    set(gCatalogStatus, { mode: 'online' });
                    set(gServerVersion, '8.7.3');
                }}
            >
                <AppInfo pCode={{ app }} />
            </RecoilRoot>
        );
    const app = { name: 'neo-pkg-demo', latest_version: '2.0.0', github: GITHUB, versions: [hub('2.0.0', '9.0.0'), hub('1.1.0')] };
    const header = () => document.querySelector('.app-store-item-info-contents-top-version')?.textContent;

    const view = show(app);
    await waitFor(() => expect(header()).toBe('v1.1.0'));
    view.unmount();
    const second = show({ ...app, installed_frontend: true, installed_version: '1.1.0' });
    await waitFor(() => expect(header()).toBe('v1.1.0'));
    expect(screen.queryByText('Update available')).not.toBeInTheDocument();
    second.unmount();
    show({ ...app, installed_frontend: true, installed_version: '1.0.0' });
    expect(await screen.findByText('Update available')).toBeInTheDocument();
});

test('translates local README status and metadata without changing package values or links', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    try {
        mockReadLocalReadme.mockResolvedValue(null);
        const app = { name: 'neo-pkg-demo', installed_frontend: true, installed_version: 'v1.2.3', docs: 'https://raw.githubusercontent.com/machbase/demo/main/doc.md', github: { ...GITHUB, organization: 'machbase', description: 'SQL user description', forks_count: 7 } };
        renderInfo(app);
        expect(await screen.findByText('이 서버에 설치된 패키지에 README.md가 없습니다.')).toBeInTheDocument();
        expect(screen.getByText('SQL user description')).toBeInTheDocument();
        expect(screen.getByText('v1.2.3')).toBeInTheDocument();
        expect(screen.getByText('machbase 제공')).toBeInTheDocument();
        fireEvent.click(screen.getByText('문서'));
        expect(open).toHaveBeenCalledWith('https://github.com/machbase/demo/blob/main/doc.md', '_blank', 'noopener,noreferrer');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('This package has no README.md installed on this server.')).toBeInTheDocument();
        expect(mockReadLocalReadme).toHaveBeenCalledTimes(1);
    } finally {
        open.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('localizes relative publication time while leaving the global date locale unchanged', async () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const globalLocale = moment.locale();
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        mockReadLocalReadme.mockResolvedValue('# content');
        const app = { name: 'neo-pkg-demo', installed_frontend: true, published_at: '2026-11-01T12:00:00Z' };
        renderInfo(app);
        expect(screen.getByText('게시 2일 전')).toBeInTheDocument();
        expect(moment.locale()).toBe(globalLocale);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Published 2 days ago')).toBeInTheDocument();
        expect(app.published_at).toBe('2026-11-01T12:00:00Z');
        expect(moment.locale()).toBe(globalLocale);
    } finally {
        now.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
