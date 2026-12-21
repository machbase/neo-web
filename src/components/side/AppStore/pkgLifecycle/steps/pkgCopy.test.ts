// issue #1570 F-152 — `pkg copy` that could not fetch the package leaves an empty
// /public/<name>. That is a failed install, and the empty directory must not stay behind
// to make the card read "installed". Its exit code says so at once (issue #1587).

import { getTqlChart } from '@/api/repository/machiot';
import { deleteFile, getFiles } from '@/api/repository/fileTree';
import { stepPkgCopy } from './pkgCopy';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(), deleteFile: jest.fn() }));

const mockTql = getTqlChart as jest.MockedFunction<typeof getTqlChart>;
const mockGetFiles = getFiles as jest.MockedFunction<typeof getFiles>;
const mockDelete = deleteFile as jest.MockedFunction<typeof deleteFile>;

const ctx = () => ({ appName: 'neo-pkg-demo', fullName: 'machbase/neo-pkg-demo', tag: '99.0.0', logs: [] as string[] }) as any;
const answer = (exit: string, ...said: string[]) => mockTql.mockResolvedValue({ data: { success: true, data: { rows: ['> repl', ...said, `__PKG_EXIT__${exit}`] } } } as any);
const listing = (children: unknown[]) => ({ status: 200, data: { isDir: true, name: 'x', children } }) as any;

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    answer('0');
    mockDelete.mockResolvedValue({} as any);
});
afterEach(() => jest.useRealTimers());

const run = async (opts?: { force?: boolean }) => {
    const p = stepPkgCopy(ctx(), opts);
    await jest.runAllTimersAsync();
    return p;
};

test('an empty package directory is a failed install, and the empty directory is removed', async () => {
    mockGetFiles.mockResolvedValue(listing([]));
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toContain('could not download github.com/machbase/neo-pkg-demo@99.0.0');
    expect(mockDelete).toHaveBeenCalledWith('public', 'neo-pkg-demo');
});

test('a copy that failed is over at once, says why the download failed, and leaves no empty directory', async () => {
    answer('1', 'Clone failed, falling back to GitHub API download: reference not found', 'GitHub API returned 404');
    const r = await run();
    expect(r).toMatchObject({ ok: false, reason: 'could not download github.com/machbase/neo-pkg-demo@99.0.0 — reference not found' });
    expect(mockGetFiles).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith('public', 'neo-pkg-demo');
});

// The old files are all still there, so counting files said "updated".
test('an update that fetched nothing fails, though the old files are there', async () => {
    answer('1', 'Clone failed: could not resolve host');
    mockGetFiles.mockResolvedValue(listing([{ name: 'package.json', isDir: false }]));
    expect(await run({ force: true })).toMatchObject({ ok: false, reason: expect.stringContaining('could not resolve host') });
    expect(mockDelete).not.toHaveBeenCalled();
});

test('a directory that is not there at all is a failed install', async () => {
    mockGetFiles.mockRejectedValue(new Error('404'));
    expect((await run()).ok).toBe(false);
});

test('an update (force) never removes the installed directory', async () => {
    mockGetFiles.mockResolvedValue(listing([]));
    expect((await run({ force: true })).ok).toBe(false);
    expect(mockDelete).not.toHaveBeenCalled();
});

test('files present → ok, nothing removed', async () => {
    mockGetFiles.mockResolvedValue(listing([{ name: 'package.json', isDir: false }]));
    expect((await run()).ok).toBe(true);
    expect(mockDelete).not.toHaveBeenCalled();
});

test('files that appear on a later poll still count', async () => {
    mockGetFiles.mockResolvedValueOnce(listing([])).mockResolvedValue(listing([{ name: 'index.html', isDir: false }]));
    expect((await run()).ok).toBe(true);
});
