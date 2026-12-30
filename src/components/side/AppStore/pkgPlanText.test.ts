// issue #1587 — the detail page's checks of what is installed now (`installedChecks`):
// the server range and the packages it needs go left, the packages that use it right.

import i18n from '@/i18n';
import { getTqlChart } from '@/api/repository/machiot';
import { runStart } from './pkgLifecycle/startFlow';
import { runStop } from './pkgLifecycle/stopFlow';
import { runInstall } from './pkgLifecycle/installFlow';
import { runStrayRemove } from './pkgLifecycle/strayRemove';
import { readVersionMeta } from '@/utils/version/utils';
import { packageStatus, planPackageChange, type Plan, type PlanPackage, type PlanState, type PlanStep } from './pkgPlan';
import { andList, blockText, brokenSentence, installedChecks, planChecks, planChanges, statusText, stepFailureText, ver } from './pkgPlanText';

jest.mock('@/api/repository/api', () => ({ getFileList: async () => ({ data: { version: '3.2.0', scripts: {} } }) }));
jest.mock('@/api/repository/appStore', () => ({
    ...jest.requireActual('@/api/repository/appStore'),
    postPackageJob: (tql: string, params: Record<string, string>, current: () => boolean) => {
        if (!current()) throw new Error('Login session changed.');
        return jest.requireMock('@/api/repository/machiot').getTqlChart(tql, 'pkg', undefined, params);
    },
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ deleteFile: jest.fn().mockResolvedValue(undefined) }));
jest.mock('./pkgLifecycle/fsProbe', () => ({ waitForPkgPopulated: async () => true, waitForPkgInstalled: async () => false }));

test.each([
    { dir: 'neo-pkg-demo..backup', known: false, ko: '폴더 이름', ja: 'フォルダー名', zh: '文件夹名称' },
    { dir: 'neo-pkg-demo', known: true, ko: '설치된 패키지', ja: 'インストール済み', zh: '已安装' },
])('only translates the local removal refusal for $dir and sends no command', async ({ dir, known, ko, ja, zh }) => {
    const tql = jest.mocked(getTqlChart).mockClear();
    const result = await runStrayRemove(dir, new Set(known ? [dir] : []));
    if (result.ok) throw new Error('Expected a local refusal');
    expect(tql).not.toHaveBeenCalled();
    expect(stepFailureText(result, i18n.getFixedT('en'))).toBe(result.reason);
    for (const [lang, phrase] of Object.entries({ ko, ja, zh })) {
        const t = i18n.getFixedT(lang);
        const message = stepFailureText(result, t);
        expect(message).toContain(phrase);
        expect(message).toContain(dir);
        expect(stepFailureText({ reason: result.reason }, t)).toBe(result.reason);
    }
});

test.each([
    { run: runStart, command: 'start', requests: 0, details: ['package.json', 'start'], raw: 'no start script in package.json' },
    { run: runStop, command: 'stop', requests: 0, details: ['package.json', 'stop'], raw: 'no stop script in package.json' },
    { run: runInstall, command: 'install', requests: 1, details: ['/public/neo-pkg-Media'], raw: 'archive extract reported success but /public/neo-pkg-Media is not there, or could not be checked' },
])('localizes the $command check but keeps matching server text and the original log', async ({ run, command, details, raw, requests }) => {
    const tql = (getTqlChart as jest.Mock).mockClear();
    const job = { installName: 'neo-pkg-Media', jobId: 'id', generation: 'generation', owner: 'owner' };
    const marker = { marker: 'neo.job.v1', jobId: job.jobId, generation: job.generation, operation: 'archive-release',
        result: { ok: true, value: { name: job.installName, version: '3.3.2' } } };
    tql.mockResolvedValue({ data: { success: true, data: { rows: [JSON.stringify(marker)] } } });
    const result = await run({
        ...(command === 'install' && { job }), appName: 'neo-pkg-Media', fullName: 'machbase/neo-pkg-Media', tag: '3.3.2', source: command === 'install' ? 'local' : 'hub', logs: [],
    });
    if (result.ok) throw new Error('Expected a failed package check');
    expect(result.reason).toBe(raw);
    const log = result.log;
    expect(stepFailureText(result, i18n.getFixedT('en'))).toBe(raw);
    for (const [lang, alphabet] of [['ko', /[가-힣]/], ['ja', /[ぁ-ん]/], ['zh', /[一-鿿]/]] as const) {
        const t = i18n.getFixedT(lang);
        const text = stepFailureText(result, t);
        expect(text).toMatch(alphabet);
        for (const detail of details) expect(text).toContain(detail);
        expect(stepFailureText({ reason: raw }, t)).toBe(raw);
    }
    expect(result.log).toBe(log);
    expect(tql).toHaveBeenCalledTimes(requests);
});

test.each([
    { raw: 'shell command failed', ko: '셸 명령을 실행하지 못했습니다.', ja: 'シェルコマンドの実行に失敗しました。', zh: 'Shell 命令执行失败。' },
    { raw: 'shell error', ko: '셸 오류가 발생했습니다.', ja: 'シェルでエラーが発生しました。', zh: 'Shell 出错。' },
])('only translates the local "$raw" when an install fails', async ({ raw, ko, ja, zh }) => {
    const tql = (getTqlChart as jest.Mock).mockClear();
    // The request interceptor resolves a network error without a response.
    if (raw === 'shell command failed') tql.mockResolvedValueOnce(new Error('Network Error'));
    else tql.mockRejectedValueOnce(undefined);
    tql.mockResolvedValueOnce({ data: { success: false, reason: raw } });
    const install = () => runInstall({ appName: 'neo-pkg-demo', fullName: 'machbase/neo-pkg-demo', tag: '1.2.0', logs: [] });
    const local = await install();
    const remote = await install();
    if (local.ok || remote.ok) throw new Error('Expected both installs to fail');
    expect(local.reason).toBe(`could not download github.com/machbase/neo-pkg-demo@1.2.0 — ${raw}`);
    for (const [lang, text] of Object.entries({ en: raw, ko, ja, zh })) {
        const t = i18n.getFixedT(lang);
        expect(stepFailureText(local, t)).toContain(text);
        expect(stepFailureText(remote, t)).toContain(raw);
    }
    expect(tql).toHaveBeenCalledTimes(2);
    expect(tql.mock.calls[0]).toEqual(tql.mock.calls[1]);
});

const pkg = (name: string, installed?: PlanPackage['installed']): PlanPackage => ({ name, versions: [], installed });
const state = (packages: PlanPackage[]): PlanState => ({
    serverVersion: '8.7.3-snapshot',
    hub: 'online',
    packages: Object.fromEntries(packages.map((p) => [p.name, p])),
});
const lines = (s: PlanState, name: string) => installedChecks(s, name, i18n.t).map((c) => [c.group, c.mark, c.text]);

test('an invalid maxServerVersion has the same localized explanation in the plan, picker, card and installed details', () => {
    const name = 'neo-pkg-demo';
    const version = '1.0.0';
    const entry = { version, minServer: '', origin: { from: 'hub' as const, ref: version }, ...readVersionMeta('latest', undefined) };
    const s = state([{ name, versions: [entry] }]);
    const installed = state([pkg(name, entry)]);
    const before = JSON.stringify([s, installed]);
    const plan = planPackageChange(s, { kind: 'install', name, version });
    expect(plan.blocked?.code).toBe('invalid');
    expect(plan.steps).toEqual([]);
    const reasons = {
        en: 'maxServerVersion "latest" is not a version',
        ko: 'maxServerVersion에 지정된 "latest" 값은 올바른 버전 번호가 아닙니다',
        ja: 'maxServerVersion の値 "latest" は有効なバージョンではありません',
        zh: 'maxServerVersion 的值 "latest" 不是有效的版本号',
    };
    for (const [language, reason] of Object.entries(reasons)) {
        const t = i18n.getFixedT(language);
        expect(blockText(plan.blocked!, s.serverVersion, t).text).toContain(reason);
        expect(planChecks(plan, s, t)[0]).toMatchObject({ mark: 'bad', text: reason });
        expect(statusText(packageStatus(s, name), s.serverVersion, t).title).toContain(reason);
        expect(installedChecks(installed, name, t)[0].text).toBe(reason);
        expect(statusText(packageStatus(installed, name), s.serverVersion, t).title).toContain(reason);
    }
    expect(JSON.stringify([s, installed])).toBe(before);
});

test('package metadata errors preserve field names, dependency names, ranges and unstructured messages', () => {
    const name = 'neo-pkg-demo';
    const reason = (meta: ReturnType<typeof readVersionMeta>, language: string) =>
        installedChecks(state([pkg(name, { version: '1.0.0', ...meta })]), name, i18n.getFixedT(language))[0].text;
    const invalidRange = readVersionMeta(undefined, { 'neo-pkg-Media': 'latest!' });
    expect(reason(invalidRange, 'en')).toBe('neoDependencies "neo-pkg-Media": "latest!" is not a version range');
    expect(reason(readVersionMeta(9, undefined), 'en')).toBe('maxServerVersion is not a version');
    expect(reason(readVersionMeta(undefined, []), 'en')).toBe('neoDependencies is not an object');
    const raw = 'maxServerVersion "latest" is not a version';
    for (const language of ['ko', 'ja', 'zh']) {
        const range = reason(invalidRange, language);
        expect(range).toContain('neoDependencies');
        expect(range).toContain('neo-pkg-Media');
        expect(range).toContain('latest!');
        expect(range).not.toContain('is not a version range');
        expect(reason(readVersionMeta(9, undefined), language)).not.toContain('is not a version');
        expect(reason(readVersionMeta(undefined, []), language)).not.toContain('is not an object');
        expect(reason({ invalid: raw }, language)).toBe(raw);
    }
});

test('a script failure keeps the server text and reports that the files are already gone', () => {
    const raw = 'exit code 7';
    const failure = {
        reason: `its uninstall script failed — ${raw} (its files were removed)`,
        issue: { kind: 'command-failed', script: 'uninstall', detail: { reason: raw } },
        gone: true,
    } as const;
    expect(stepFailureText(failure, i18n.getFixedT('en'))).toBe(failure.reason);
    for (const [language, removed] of [['ko', '파일은 삭제되었습니다'], ['ja', 'ファイルは削除されました'], ['zh', '文件已删除']]) {
        const t = i18n.getFixedT(language);
        const message = stepFailureText(failure, t);
        expect(message).toContain(removed);
        expect(message).toContain(raw);
        expect(message).toContain('uninstall');
        expect(stepFailureText({ reason: raw, issue: { kind: 'exit-code', exit: '7' } }, t)).not.toBe(raw);
    }
});

test('a healthy installed package: its range, no dependencies, and who uses it', () => {
    const s = state([
        pkg('neo-pkg-media', { version: '3.3.2', minServer: '8.7.0' }),
        pkg('neo-pkg-player', { version: '2.1.0', neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.4.0' } }),
    ]);
    expect(lines(s, 'neo-pkg-media')).toEqual([
        ['server', 'ok', 'Server 8.7.0 or later'],
        ['deps', 'ok', 'No dependencies'],
        ['users', 'ok', 'neo-pkg-player v2.1.0 (needs >=3.2.0 <3.4.0)'],
    ]);
});

test('a package it needs is missing, or installed out of range', () => {
    const s = state([
        pkg('neo-pkg-report', { version: '1.0.0', neoDependencies: { 'neo-pkg-mailer': '^1.0.0', 'neo-pkg-auth-core': '^2.0.0' } }),
        pkg('neo-pkg-mailer'),
        pkg('neo-pkg-auth-core', { version: '3.0.0' }),
    ]);
    expect(lines(s, 'neo-pkg-report')).toEqual([
        ['server', 'ok', 'Any server version'],
        ['deps', 'bad', 'neo-pkg-mailer ^1.0.0 — not installed'],
        ['deps', 'bad', 'neo-pkg-auth-core v3.0.0 installed — needs ^2.0.0'],
        ['users', 'ok', 'No installed package uses it'],
    ]);
});

test('outside the server range, and a user it no longer satisfies', () => {
    const s = state([
        pkg('neo-pkg-legacy', { version: '0.9.0', minServer: '8.5.0', maxServer: '8.6.x' }),
        pkg('neo-pkg-old-view', { version: '1.0.0', neoDependencies: { 'neo-pkg-legacy': '^1.0.0' } }),
    ]);
    expect(lines(s, 'neo-pkg-legacy')).toEqual([
        ['server', 'bad', 'Server 8.5.0 – 8.6.x — this server is 8.7.3-snapshot'],
        ['deps', 'ok', 'No dependencies'],
        ['users', 'bad', 'neo-pkg-old-view v1.0.0 (needs ^1.0.0)'],
    ]);
});

test('not installed: nothing to say', () => {
    expect(installedChecks(state([pkg('neo-pkg-x')]), 'neo-pkg-x', i18n.t)).toEqual([]);
});

// The sentences the card's tooltip is made of: plain English however many there are.

test('a list reads "a", "a and b", "a, b and c"', () => {
    expect(andList(['a'], i18n.t)).toBe('a');
    expect(andList(['a', 'b'], i18n.t)).toBe('a and b');
    expect(andList(['a', 'b', 'c'], i18n.t)).toBe('a, b and c');
});

test('the missing dependencies share one sentence; each one out of range gets its own', () => {
    expect(brokenSentence([{ dep: 'neo-pkg-geo', range: '^2.0.0' }], i18n.t)).toBe('Needs neo-pkg-geo ^2.0.0, which is not installed.');
    expect(
        brokenSentence([
            { dep: 'neo-pkg-geo', range: '^2.0.0' },
            { dep: 'neo-pkg-media', range: '^3.3.0', installed: '3.2.0' },
            { dep: 'neo-pkg-mailer', range: '^1.0.0' },
        ], i18n.t)
    ).toBe('Needs neo-pkg-geo ^2.0.0 and neo-pkg-mailer ^1.0.0, which are not installed. Also needs neo-pkg-media ^3.3.0 — v3.2.0 is installed.');
});

test('what an install also brings, grouped by what happens to it', () => {
    const t = statusText(
        {
            level: 'info',
            code: 'alsoChanges',
            changes: [
                { name: 'neo-pkg-c3', kind: 'install' },
                { name: 'neo-pkg-c2', kind: 'install' },
                { name: 'neo-pkg-media', kind: 'update' },
            ],
        },
        '8.7.3',
        i18n.t
    );
    expect(t.title).toBe('Installing this also installs neo-pkg-c3 and neo-pkg-c2, and updates neo-pkg-media.');
});

test('a repair that cannot be done says why once, without repeating the reason', () => {
    const missing = { level: 'err' as const, code: 'depMissing' as const, dep: 'neo-pkg-geo', range: '^2.0.0' };
    expect(statusText({ ...missing, blocked: { code: 'unknown', name: 'neo-pkg-geo' } }, '8.7.3', i18n.t).title).toBe(
        'Needs neo-pkg-geo ^2.0.0, which is not installed. No catalog lists neo-pkg-geo, so it can\'t be repaired here.'
    );
    expect(statusText({ ...missing, blocked: { code: 'unknown', name: 'neo-pkg-geo', hubDown: true } }, '8.7.3', i18n.t).title).toBe(
        'Needs neo-pkg-geo ^2.0.0, which is not installed. neo-pkg-geo is not on this server and the hub is unreachable, so it can\'t be repaired here. Try again online, or put its archive in /public and press Refresh.'
    );
});

test('the server reports its version with a "v"; the sentence drops it, like the range beside it', () => {
    const s = { ...state([pkg('neo-pkg-legacy', { version: '0.9.0', maxServer: '8.6.x' })]), serverVersion: 'v8.7.3-snapshot' };
    expect(lines(s, 'neo-pkg-legacy')[0]).toEqual(['server', 'bad', 'Server up to 8.6.x — this server is 8.7.3-snapshot']);
});

test('a version that is not listed is named with its package', () => {
    const block = { name: 'neo-pkg-a', version: '1.0.0' };
    expect(blockText({ code: 'unknown', ...block }, '8.7.3', i18n.t).text).toBe('neo-pkg-a v1.0.0 is not in the catalog.');
    expect(blockText({ code: 'unknown', ...block, hubDown: true }, '8.7.3', i18n.t).text).toBe('neo-pkg-a v1.0.0 is not on this server, and the hub is unreachable.');
    expect(blockText({ code: 'waiting', ...block }, '8.7.3', i18n.t).text).toBe('Looking for neo-pkg-a v1.0.0 on the hub…');
});

describe('issue #1587 — a refusal says what to do about it, in words that are true', () => {
    const by = (range: string, who = 'neo-pkg-app') => ({ by: who, range });

    test('one package that needs something is not a conflict', () => {
        const block = { code: 'conflict' as const, name: 'neo-pkg-x', requirements: [by('^2.0.0')], serverExcluded: [], offlineExcluded: [] };
        expect(blockText(block, '8.7.3', i18n.t)).toEqual({ text: 'neo-pkg-app needs ^2.0.0 of neo-pkg-x, and no version in the catalog fits.', hint: undefined });
        expect(blockText({ ...block, hubDown: true }, '8.7.3', i18n.t)).toEqual({
            text: 'neo-pkg-app needs ^2.0.0 of neo-pkg-x, and no version on this server fits.',
            hint: 'The hub is unreachable — try again online, or put an archive of a version that fits in /public and press Refresh.',
        });
        const card = statusText({ level: 'warn', code: 'cannotInstall', block }, '8.7.3', i18n.t);
        expect(card.text).toBe('Needs x ^2.0.0');
        expect(statusText({ level: 'warn', code: 'cannotInstall', block: { ...block, requirements: [by('^2.0.0'), by('^1.0.0', 'neo-pkg-b')] } }, '8.7.3', i18n.t).text).toBe('Conflict over x');
    });

    test('several that are nowhere are one sentence', () => {
        const block = { code: 'unknown' as const, name: 'neo-pkg-x', neededBy: [by('^1.0.0')], also: [{ name: 'neo-pkg-y', neededBy: [by('^2.0.0')] }] };
        expect(blockText(block, '8.7.3', i18n.t).text).toBe('No catalog lists these packages: neo-pkg-x, needed by neo-pkg-app (^1.0.0); neo-pkg-y, needed by neo-pkg-app (^2.0.0).');
        expect(blockText({ ...block, hubDown: true }, '8.7.3', i18n.t).hint).toBe('Try again online, or put their archives in /public and press Refresh.');
    });

    test('a version on the server twice: which files, and that one has to go', () => {
        expect(blockText({ code: 'unknown', name: 'neo-pkg-x', duplicates: ['a.zip', 'b.zip'] }, '8.7.3', i18n.t).hint).toBe(
            'a.zip and b.zip hold the same version of it, so none of them can be used. Remove all but one and press Refresh.'
        );
    });

    test('a branch is not a version: no "v" in front of it', () => {
        expect([ver('main'), ver('1.0.0'), ver('v1.0.0'), ver('v2.0.0-dev')]).toEqual(['main', 'v1.0.0', 'v1.0.0', 'v2.0.0-dev']);
    });
});

// issue #1587 — a window that was open while things changed says what its button would do now.
describe('planChanges', () => {
    const step = { name: 'neo-pkg-x', kind: 'install', to: '1.0.0', origin: { from: 'local', ref: '1.0.0' }, reason: 'dependency', neededBy: [] } as PlanStep;
    const plan = (over: object = {}, more: object = {}): Plan =>
        ({ request: { kind: 'install', name: 'neo-pkg-app' }, target: { name: 'neo-pkg-app', version: '2.0.0' }, steps: [{ ...step, ...over }], keeps: [], dependents: [], ...more }) as Plan;

    test.each<[string, Plan, string[]]>([
        ['nothing', plan(), []],
        ['another version', plan({ to: '1.1.0' }), ['neo-pkg-x is now v1.1.0, not v1.0.0']],
        ['the same version from GitHub', plan({ origin: { from: 'hub', ref: 'v1.0.0' } }), ['neo-pkg-x now comes from GitHub']],
        ['installed meanwhile', plan({ kind: 'update', from: '0.9.0' }), ['neo-pkg-x is installed at v0.9.0 now']],
        ['one more', plan({}, { steps: [step, { ...step, name: 'neo-pkg-y' }] }), ['neo-pkg-y also changes to v1.0.0']],
        ['one less', plan({}, { steps: [] }), ['neo-pkg-x no longer changes']],
        ['a typed version left the catalog', plan({}, { unlisted: true }), ['neo-pkg-app v2.0.0 is not in the catalog any more']],
    ])('%s', (_, now, said) => {
        expect(planChanges(plan(), now).map(describe => describe(i18n.t))).toEqual(said);
    });
});
