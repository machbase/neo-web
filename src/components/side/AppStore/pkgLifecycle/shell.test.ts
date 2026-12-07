// issue #1570 F-76 — a version typed in the experiment-mode "Custom version" box
// is a shell ARGUMENT: it must not split into more arguments, add a command, or
// end the SHELL(`…`) literal it travels in.

import { postPackageJob } from '@/api/repository/appStore';
jest.mock('@/api/repository/appStore', () => ({ postPackageJob: jest.fn() }));
import { getTqlChart } from '@/api/repository/machiot';
import { runShell, shellQuote } from './shell';
import { stepPkgCopy } from './steps/pkgCopy';
import { waitForPkgPopulated } from './fsProbe';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('./fsProbe', () => ({ waitForPkgPopulated: jest.fn() }));

const mockTql = getTqlChart as jest.MockedFunction<typeof getTqlChart>;
const okResponse = (rows: unknown[]) => ({ data: { success: true, data: { rows } } }) as any;

/** What the server answers: the line it ran, what the command printed, its exit code. */
const ran = (exit: string, ...said: string[]) => okResponse(['> repl …', ...said, `__PKG_EXIT__${exit}`]);
/** The arguments the command got, read back out of the one line that starts it. */
const sentArgv = (call = 0) => {
    const { code } = mockTql.mock.calls[call][3] as { code: string };
    const js = code.slice(1, -1).split(`'"'"'`).join("'");
    const exec = jest.fn();
    // eslint-disable-next-line no-new-func
    new Function('process', 'console', js)({ exec: { apply: (_: unknown, argv: string[]) => exec(argv) } }, { println: () => undefined });
    return exec.mock.calls[0][0];
};

beforeEach(() => {
    jest.resetAllMocks();
    mockTql.mockResolvedValue(ran('0'));
    (waitForPkgPopulated as jest.Mock).mockResolvedValue(true);
});

describe('shellQuote', () => {
    test.each([
        ['1.0.6', `'1.0.6'`],
        ['1.0 extra', `'1.0 extra'`],
        ['1.0;rm -rf /work', `'1.0;rm -rf /work'`],
        ['1.0$(id)', `'1.0$(id)'`],
        ["it's", `'it'"'"'s'`],
    ])('%s → %s', (value, quoted) => {
        expect(shellQuote(value)).toBe(quoted);
    });
});

describe('runShell', () => {
    test.each([
        ['{"success":false,"reason":"shell command failed"}', 'shell command failed'],
        ['Server offline {{name}}', 'Server offline {{name}}'],
    ])('keeps the original reason and log of an HTTP failure with body %s', async (data, reason) => {
        mockTql.mockResolvedValueOnce({ status: 503, data } as any);
        expect(await runShell('pkg', 'list')).toEqual({ ok: false, log: data, reason });
    });
    test.each([
        ['plain', ['pkg', 'copy', 'github.com/a/b', '/work/public/b']],
        ['hostile', ['pkg', 'copy', 'github.com/a/b@1.0 `x` $(id); rm -rf /work', "it's", '"q"\\']],
    ])('%s arguments reach the command one by one, and never as TQL text', async (_name, argv) => {
        await runShell(...argv);
        expect(mockTql.mock.calls[0][0]).toBe('FAKE(once(1))\nSHELL(`repl --no-history -e ` + param("code"))\nJSON(rowsFlatten(true))');
        expect(mockTql.mock.calls[0][1]).toBe('pkg');
        expect(sentArgv()).toEqual(argv);
    });

    test('exit code 0 → ok, with what it printed as the log', async () => {
        mockTql.mockResolvedValue(ran('0', 'one', '', 'two'));
        await expect(runShell('pkg')).resolves.toEqual({ ok: true, log: 'one\ntwo' });
    });

    test('the exit code has a line of its own, however the command ended its last one', async () => {
        await runShell('pkg');
        const { code } = mockTql.mock.calls[0][3] as { code: string };
        let out = '';
        // eslint-disable-next-line no-new-func
        new Function('process', 'console', code.slice(1, -1).split(`'"'"'`).join("'"))({ exec: { apply: () => ((out += 'done'), 0) } }, { println: (s: string) => (out += `${s}\n`) });
        expect(out.split('\n')).toContain('__PKG_EXIT__0');
    });

    // The TQL answers success for every one of these (measured on v8.7.3).
    test.each([
        ['a script that printed why', ran('1', 'installing', 'Error: port 8080 is in use'), 'Error: port 8080 is in use'],
        ['a script that said nothing', ran('3'), 'exit code 3'],
        ['a command that does not exist', ran('command not found'), 'command not found'],
        ['a server that ran nothing', okResponse([]), 'the server did not run "pkg run install"'],
    ])('%s is a failure', async (_name, answer, reason) => {
        mockTql.mockResolvedValue(answer);
        await expect(runShell('pkg', 'run', 'install')).resolves.toMatchObject({ ok: false, reason });
    });
});

describe('stepPkgCopy', () => {
    const ctx = (tag?: string) => ({ appName: 'neo-pkg-demo', fullName: 'machbase/neo-pkg-demo', tag, logs: [] as string[] }) as any;

    test.each(['1.0 extra', '1.0`id`', '1.0$(id)', '1.0.6-dev'])('the version %p stays one argument', async (tag) => {
        const c = ctx(tag);
        await stepPkgCopy(c);
        expect(sentArgv()).toEqual(['pkg', 'copy', `github.com/machbase/neo-pkg-demo@${tag}`, '/work/public/neo-pkg-demo']);
        expect(c.logs[0]).toBe(`== pkg copy github.com/machbase/neo-pkg-demo@${tag} /work/public/neo-pkg-demo ==`);
    });

    test('no version keeps the HEAD checkout', async () => {
        await stepPkgCopy(ctx(undefined));
        expect(sentArgv()).toEqual(['pkg', 'copy', 'github.com/machbase/neo-pkg-demo', '/work/public/neo-pkg-demo']);
    });
});

describe('Step 3 Hub release bindings', () => {
    test.each(['1.0 extra', '1.0`id`', '1.0$(id)', '1.0.6-dev', undefined])('a version stays a data parameter: %s', async tag => {
        const job = { installName: 'neo-pkg-demo', jobId: 'id', generation: 'generation', owner: 'owner' };
        const ctx = { appName: job.installName, fullName: 'machbase/neo-pkg-demo', tag, logs: [], job };
        const marker = { marker: 'neo.job.v1', jobId: job.jobId, generation: job.generation, operation: 'hub-release',
            result: { ok: true, value: { manifest: { name: ctx.appName }, targets: [] } } };
        jest.mocked(postPackageJob).mockResolvedValue(okResponse([JSON.stringify(marker)]));
        await stepPkgCopy(ctx);
        const [body, params, isCurrent] = jest.mocked(postPackageJob).mock.calls[0];
        expect(isCurrent()).toBe(true);
        expect(body).toContain('git.cloneRepository(');
        if (tag) expect(body).not.toContain(tag);
        expect(params).toMatchObject({ tag: tag ?? '', repo: ctx.fullName });
    });
});
