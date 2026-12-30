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

import { jobRequest } from '@/extensions/jobs';
import { runPkgHook } from '@/extensions/pkgHook';

jest.mock('@/extensions/jobs', () => ({ ...jest.requireActual('@/extensions/jobs'), jobRequest: jest.fn() }));
jest.mock('@/extensions/pkgHook', () => ({ runPkgHook: jest.fn() }));
const managedContext = () => ({
    appName: 'neo-pkg-demo', fullName: 'machbase/neo-pkg-demo', tag: '99.0.0', logs: [],
    job: { installName: 'neo-pkg-demo', jobId: 'id', generation: 'generation', owner: 'owner' },
});

test('clone failure cannot be established as success by a pre-existing directory', async () => {
    (jobRequest as jest.Mock).mockRejectedValue(new Error('Clone failed'));
    await expect(stepPkgCopy(managedContext(), { force: true })).rejects.toThrow('Clone failed');
    expect(runPkgHook).not.toHaveBeenCalled();
});
test.each([false, true])('takes the manifest from exactly one fresh checkout, force %s', async force => {
    const ctx1 = { ...managedContext(), onProgress: jest.fn() };
    (jobRequest as jest.Mock).mockResolvedValue({ manifest: { name: ctx1.appName }, targets: [] });
    await expect(stepPkgCopy(ctx1, { force })).resolves.toMatchObject({ ok: true });
    expect(jobRequest).toHaveBeenCalledTimes(1);
    expect(jobRequest).toHaveBeenCalledWith(ctx1.job, 'hub-release', expect.stringContaining('git.cloneRepository'), expect.objectContaining({ force: force ? '1' : '' }));
    expect(ctx1).toHaveProperty('releaseManifest.name', ctx1.appName);
    expect(ctx1.onProgress.mock.calls).toEqual([['fetch release'], ['verify copy']]);
    expect(runPkgHook).not.toHaveBeenCalled();
});
test('root and CGI dependency installations are individually verified', async () => {
    const c = managedContext();
    (jobRequest as jest.Mock).mockResolvedValue({ manifest: {}, targets: ['', '/cgi-bin'] });
    (runPkgHook as jest.Mock).mockResolvedValueOnce({ ok: true, log: '' }).mockResolvedValueOnce({ ok: false, log: '', reason: 'pkg exited with 1' });
    expect((await stepPkgCopy(c)).ok).toBe(false);
    expect((runPkgHook as jest.Mock).mock.calls.map(([, hook]) => hook)).toEqual(['dependencies', 'cgi-dependencies']);
});
