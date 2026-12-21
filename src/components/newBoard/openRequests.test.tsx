import { act, renderHook } from '@testing-library/react';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { getTutorial } from '@/api/repository/api';
import { captureFileObservation, queueFileWrite } from '@/api/repository/fileWriteQueue';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { forgetFileIdentities, rememberFileIdentity } from '@/utils/fileIdentity';
import { applySaveAsResult } from '@/utils/boardSaveResult';
import { createNewBoardTab } from '../mainContent/tabCloseUtils';
import { loadBoardFromFile } from '../side/FileExplorer/loadBoardFromFile';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { useOpenFileTab } from '../side/FileExplorer/useOpenFileTab';
import { useNewBoardOpen } from './useNewBoardOpen';
import { useOpenTemplate } from './useOpenTemplate';
import { NEO_STATZ_DASHBOARD } from './starterTemplates';

jest.mock('@/api/repository/api', () => ({ getTutorial: jest.fn() }));
jest.mock('../side/FileExplorer/loadBoardFromFile', () => ({ loadBoardFromFile: jest.fn() }));

const neo = { ...NEO_STATZ_DASHBOARD, type: 'dsh' };
const source = { id: 'from-file', path: '/ignored/', dashboard: { title: 'Stats', panels: [] } };
const draft = { ...createNewBoardTab('draft'), name: 'SQL', type: 'sql', code: 'untouched' };
const a = createNewBoardTab('a'), b = createNewBoardTab('b');
function workspace() {
    const { result } = renderHook(() => ({
        a: useNewBoardOpen('a'), b: useNewBoardOpen('b'),
        open: useOpenTemplate(), references: useOpenTemplate(), file: useOpenFileTab(),
        tabs: useTabRuntimeCommands(), read: useReadTabsTransaction(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={[a, b, draft]}>{children}</TabsTestRoot> });
    return result.current;
}

beforeEach(() => jest.clearAllMocks());

it('예제를 내 파일로 저장하고 편집한 뒤 같은 예제를 열면 새 탭에 원본을 다시 받는다', async () => {
    const { a, b, open, tabs, read } = workspace();
    const example = { type: 'sql', title: 'Example', address: 'example.sql' };
    (getTutorial as jest.Mock).mockResolvedValue('SELECT 1');
    await act(async () => { await open(example, a.owner); });
    const owner = read.getBoards()[0];
    const target = { name: 'mine.sql', path: '/' };
    act(() => {
        tabs.updateBoards(boards => applySaveAsResult(boards, {
            owner, target, fileType: 'sql', submitted: owner.code,
            sourceIsCurrent: true, confirmed: true, isSaving: () => false,
        }));
        tabs.updateBoards(boards => boards.map(tab => tab.id === owner.id ? { ...tab, code: 'MY DRAFT' } : tab));
        tabs.selectTab('b');
    });
    const personal = read.getBoards()[0];
    await act(async () => { await open(example, b.owner); });
    expect(getTutorial).toHaveBeenCalledTimes(2);
    expect(read.getSelectedTabId()).toBe('b');
    expect(read.getBoards()[1]).toMatchObject({ id: 'b', path: '', templateKey: example.address, code: 'SELECT 1' });
    expect(read.getBoards()[0]).toBe(personal);
    expect(personal).toMatchObject({ id: 'a', ...target, code: 'MY DRAFT', savedCode: 'SELECT 1' });
    expect(personal).not.toHaveProperty('template');
    expect(personal).not.toHaveProperty('templateKey');
    expect(personal).not.toHaveProperty('_CHEAT_SHEET');
    expect(owner).toMatchObject({ path: '', templateKey: example.address, _CHEAT_SHEET: true });
});

it.each(['b', 'references', 'none'])('shares neo_statz and applies it once to the surviving requester (%s)', async survivor => {
    const { a, b, tabs, read, open, references } = workspace();
    let release!: (value: any) => void;
    (getTutorial as jest.Mock).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const pending: Promise<void>[] = [];
    act(() => {
        pending.push(open(neo, a.owner));
        tabs.selectTab('b');
        pending.push(survivor === 'references' ? references({ ...neo, address: '/web/tutorials/neo_statz.dsh' }) : open(neo, b.owner));
        tabs.closeTab('a');
        if (survivor === 'none') b.cancelReplacement();
    });
    expect(getTutorial).toHaveBeenCalledTimes(1);
    await act(async () => { release(source); await Promise.all(pending); });
    const boards = read.getBoards();
    expect(boards).toContainEqual(draft);
    expect(boards.some(board => board.id === 'a')).toBe(false);
    const opened = boards.filter(board => board.name === neo.title);
    expect(opened).toHaveLength(survivor === 'none' ? 0 : 1);
    if (survivor !== 'none') {
        expect(opened[0]).toMatchObject({ _CHEAT_SHEET: true, path: '', savedCode: JSON.stringify(source.dashboard) });
        expect(opened[0].template).toEqual({ canonicalKey: neo.address, origin: survivor === 'b' ? 'starter' : 'reference' });
        expect(opened[0].id === 'b').toBe(survivor === 'b');
        expect(opened[0].id).not.toBe(source.id);
    }
});

it('keeps a distinct neo_statz tutorial path separate from the built-in starter dashboard', async () => {
    const { references, read } = workspace();
    const alt = { type: 'dsh', title: 'neo_statz', address: './tutorials/v2/neo_statz.dsh' };
    const altSource = { dashboard: { title: 'Alt Statz', panels: [{ id: 'p2', type: 'Chart' }], variables: [] } };
    (getTutorial as jest.Mock).mockResolvedValueOnce(altSource);

    await act(async () => { await references(alt); });

    expect(getTutorial).toHaveBeenCalledWith('./tutorials/v2/neo_statz.dsh');
    const opened = read.getBoards().find(board => board.templateKey === alt.address)!;
    expect(opened).toMatchObject({
        name: 'neo_statz',
        type: 'dsh',
        dashboard: altSource.dashboard,
        savedCode: JSON.stringify(altSource.dashboard),
    });
});

it('starting Customize only revokes that specific New tab, even if it was the last applicant', async () => {
    const { a: first, b: second, tabs, read, open } = workspace();
    (getTutorial as jest.Mock).mockResolvedValue(source);
    await act(async () => {
        const initial = open(neo, first.owner);
        tabs.selectTab('b');
        const followup = open(neo, second.owner);
        second.cancelReplacement();
        await Promise.all([initial, followup]);
    });
    expect(read.getBoards()[0]).toMatchObject({ id: 'a', name: 'neo_statz' });
    expect(read.getBoards()[1]).toEqual(b);
    expect(read.getSelectedTabId()).toBe('b');
});

it('keeps distinct SQL examples, deduplicates a repeat click, and gives only the newest click focus', async () => {
    const { references, read } = workspace();
    const one = { type: 'sql', title: 'First', address: 'one.sql' };
    const two = { type: 'sql', title: 'Second', address: 'two.sql' };
    const finish = new Map<string, (value: string) => void>();
    (getTutorial as jest.Mock).mockImplementation(path => new Promise(resolve => finish.set(path, resolve)));
    const first = references(one);
    const second = references(two);
    const repeat = references(one);
    expect(getTutorial).toHaveBeenCalledTimes(2);
    await act(async () => { finish.get(one.address)!('SELECT 1'); await Promise.all([first, repeat]); });
    await act(async () => { finish.get(two.address)!('SELECT 2'); await second; });
    expect(read.getBoards().map(board => board.name)).toEqual(['new', 'new', 'SQL', 'First', 'Second']);
    expect(read.getSelectedTabId()).toBe(read.getBoards()[3].id);
    await act(async () => { await references(two); });
    expect(getTutorial).toHaveBeenCalledTimes(2);
    expect(read.getSelectedTabId()).toBe(read.getBoards()[4].id);
});

it('keeps concurrent SQL examples with the same title separate by address', async () => {
    const { references, read } = workspace();
    const first = { type: 'sql', title: 'Example', address: '/one/example.sql' };
    const second = { ...first, address: '/two/example.sql' };
    (getTutorial as jest.Mock).mockResolvedValueOnce('SELECT 1').mockResolvedValueOnce('SELECT 2');
    await act(async () => { await Promise.all([references(first), references(second)]); });
    const examples = read.getBoards().filter(board => board.name === first.title);
    expect(examples.map(board => board.code)).toEqual(['SELECT 1', 'SELECT 2']);
    expect(read.getSelectedTabId()).toBe(examples[1].id);
    await act(async () => { await references({ ...first, title: 'Renamed example' }); });
    expect(getTutorial).toHaveBeenCalledTimes(2);
    expect(read.getSelectedTabId()).toBe(examples[0].id);
    expect(read.getBoards()[2]).toEqual(draft);
});

it.each(['select', 'reselect', 'new', 'card'])('opens a delayed file in the background after %s', async action => {
    const { a: first, tabs, read, file } = workspace();
    const target = { path: '/d/', name: 'gap-03.TQL' };
    (loadBoardFromFile as jest.Mock).mockImplementation(async (_, id) => ({
        board: { ...draft, ...target, type: 'tql', id, code: 'FAKE()', savedCode: 'FAKE()' },
    }));
    let expected = '';
    await act(async () => {
        const pending = file(target);
        if (action === 'new') tabs.addNewTab();
        else if (action === 'card') first.replaceCurrentTab({ type: 'sql', code: 'SELECT 2' });
        else tabs.selectTab(action === 'select' ? draft.id : 'a');
        expected = read.getSelectedTabId();
        await pending;
    });
    expect(read.getSelectedTabId()).toBe(expected);
    expect(read.getBoards()).toContainEqual(draft);
    expect(read.getBoards().at(-1)).toMatchObject({ ...target, code: 'FAKE()', savedCode: 'FAKE()' });
});

it('pins the file picker before it returns and retains a shell label and icon on the original tab', async () => {
    const { a: first, tabs, read } = workspace();
    act(() => {
        first.openPicker();
        first.changeTabOption({ preventDefault: jest.fn() } as any, { type: 'term', label: 'Local', icon: 'powershell', id: 'local' });
        tabs.selectTab(draft.id);
    });
    await act(async () => { await first.openLocal(new File(['late'], 'late.sql'), true); });
    expect(read.getBoards()[0]).toMatchObject({ id: 'a', type: 'term', shell: { label: 'Local', icon: 'powershell' } });
    expect(read.getBoards()[2]).toEqual(draft);
    expect(read.getSelectedTabId()).toBe(draft.id);
});

it('does not overwrite an editor which appeared during a read', async () => {
    const { file, tabs, read } = workspace();
    const target = { name: 'gap-03.TQL', path: '/d/' };
    const modified = { ...draft, ...target, id: 'in-progress', type: 'tql', code: 'KEEP', savedCode: 'before' };
    (loadBoardFromFile as jest.Mock).mockImplementation(async (_, id) => ({
        board: { ...modified, id, code: 'old', savedCode: 'old' },
    }));
    await act(async () => {
        const pending = file(target);
        tabs.appendAndSelectTab(modified);
        tabs.selectTab(draft.id);
        await pending;
    });
    expect(read.getBoards()).toEqual([a, b, draft, modified]);
    expect(read.getSelectedTabId()).toBe(draft.id);
});

it('keeps distinct numbered, case-sensitive and nested files separate', async () => {
    const { file, read } = workspace();
    const targets = [
        { path: '/', name: 'gap-01.sql' }, { path: '/', name: 'gap-03.sql' },
        { path: '/', name: 'gap-03.SQL' }, { path: '/', name: 'gap-03.tql' },
        { path: '/gap-03.sql/', name: 'gap-03.sql' },
    ];
    (loadBoardFromFile as jest.Mock).mockImplementation(async (target, id) => ({
        board: { ...draft, ...target, id, code: target.name, savedCode: target.name },
    }));
    await act(async () => {
        for (const target of targets) await file(target);
        await file(targets[0]);
    });
    expect(loadBoardFromFile).toHaveBeenCalledTimes(targets.length);
    expect(read.getBoards().slice(3).map(({ path, name }) => ({ path, name }))).toEqual(targets);
    expect(read.getSelectedTabId()).toBe(read.getBoards()[3].id);
});

it('keeps a later SQL draft while a local reader completes on a hidden tab', async () => {
    const { a: first, b: second, tabs, read } = workspace();
    await act(async () => {
        const pending = first.openLocal(new File(['stored'], 'local.SQL'));
        tabs.selectTab('b');
        second.replaceCurrentTab({ type: 'sql', name: 'SQL', code: 'keep' });
        await pending;
    });
    expect(read.getBoards()[0]).toMatchObject({ id: 'a', path: '', name: 'local.SQL', code: 'stored' });
    expect(read.getBoards()[1]).toMatchObject({ id: 'b', code: 'keep' });
    expect(read.getSelectedTabId()).toBe('b');
});

it('opens distinct requested alias spellings even after physical identity maps them to one file', async () => {
    const { file, read } = workspace();
    const dir = '/mixed/';
    const upper = 'A가.sql';
    const lower = 'a가.sql';
    const nfd = lower.normalize('NFD');
    rememberFileIdentity(dir + upper, dir + upper);
    rememberFileIdentity(dir + lower, dir + upper);
    rememberFileIdentity(dir + nfd, dir + upper);
    (loadBoardFromFile as jest.Mock).mockImplementation(async (target, id) => ({
        board: { ...draft, ...target, id, code: target.name, savedCode: target.name },
    }));
    try {
        await act(async () => {
            await file({ path: dir, name: nfd });
            await file({ path: dir, name: upper });
            await file({ path: dir, name: lower });
        });
        expect(read.getBoards().slice(3).map(board => board.name)).toEqual([nfd, upper, lower]);
        expect(loadBoardFromFile).toHaveBeenCalledTimes(3);
    } finally {
        forgetFileIdentities();
    }
});

it.each(['recent-first', 'explorer-first'] as const)('저장 중 최근 파일과 탐색기에서 겹쳐 열면 미편집 구본문을 최신 재조회 본문으로 갱신한다 (%s)', async order => {
    const { a: first, read, file } = workspace();
    const target = { path: '/d/', name: 'gap-03.SQL' };
    let finishRecent!: (res: any) => void;
    let finishExplorer!: (res: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementation((_file, id) => new Promise(resolve => {
        if (id === first.owner.ownerTabId) finishRecent = resolve;
        else finishExplorer = resolve;
    }));
    const obsBefore = captureFileObservation();
    const pending: Promise<unknown>[] = [];
    if (order === 'recent-first') {
        pending.push(file(target, { replace: first.owner }));
        pending.push(file(target));
    } else {
        pending.push(file(target));
        pending.push(file(target, { replace: first.owner }));
    }
    await act(async () => {
        finishRecent({
            board: { ...draft, ...target, id: first.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
    });
    expect(read.getBoards().find(tab => tab.name === target.name)).toMatchObject({ code: 'SELECT 1;', savedCode: 'SELECT 1;' });
    await queueFileWrite(target.path + target.name, async () => ({ success: true }));
    const obsAfter = captureFileObservation();
    await act(async () => {
        finishExplorer({
            board: { ...draft, ...target, id: 'explorer-tab', type: 'sql', code: 'SELECT 2;', savedCode: 'SELECT 2;' },
            observation: obsAfter,
        });
        await Promise.all(pending);
    });
    const tab = read.getBoards().find(item => item.name === target.name)!;
    expect(tab).toMatchObject({ id: first.owner.ownerTabId, code: 'SELECT 2;', savedCode: 'SELECT 2;' });
    expect(read.getTabMeta(tab.id)).toMatchObject({ userEditRevision: 0, externalSyncRevision: 1 });
});

it('무관한 다른 파일 저장이나 동일 본문 재저장 뒤 늦게 도착한 동일 파일 열기는 리마운트하지 않는다', async () => {
    const { a: first, b: second, read, file } = workspace();
    const dsh = { path: '/d/', name: 'board.dsh' };
    const wrk = { path: '/d/', name: 'sheet.wrk' };
    const dshDoc = { title: 'Dash', panels: [] };
    const dshRaw = JSON.stringify(dshDoc);
    const wrkCells = [{ id: 'cell-1', type: 'sql', contents: 'SELECT 1;', minimal: true }];
    const wrkRaw = JSON.stringify(wrkCells);
    let finishDshRecent!: (res: any) => void;
    let finishDshExplorer!: (res: any) => void;
    let finishWrkRecent!: (res: any) => void;
    let finishWrkExplorer!: (res: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementation((target, id) => new Promise(resolve => {
        if (target.name === dsh.name) {
            if (id === first.owner.ownerTabId) finishDshRecent = resolve;
            else finishDshExplorer = resolve;
        } else if (id === second.owner.ownerTabId) finishWrkRecent = resolve;
        else finishWrkExplorer = resolve;
    }));
    const obsBefore = captureFileObservation();
    const pDsh = [file(dsh), file(dsh, { replace: first.owner })];
    const pWrk = [file(wrk, { replace: second.owner }), file(wrk)];
    await act(async () => {
        finishDshRecent({
            board: { ...draft, ...dsh, id: first.owner.ownerTabId, type: 'dsh', dashboard: dshDoc, savedCode: dshRaw },
            observation: obsBefore,
        });
        finishWrkExplorer({
            board: { ...draft, ...wrk, id: 'wrk-exp', type: 'wrk', sheet: wrkCells, savedCode: wrkRaw },
            observation: obsBefore,
        });
    });
    const dshTab = read.getBoards().find(item => item.name === dsh.name)!;
    const wrkTab = read.getBoards().find(item => item.name === wrk.name)!;
    const dshRevBefore = read.getTabMeta(dshTab.id)?.remountRevision;
    const wrkRevBefore = read.getTabMeta(wrkTab.id)?.remountRevision;
    // Unrelated file save bumps the global queue clock but must not remount dsh or wrk.
    await queueFileWrite('/other/unrelated.sql', async () => ({ success: true }));
    // Same-path save with identical bytes must also avoid remounting the open dashboard.
    await queueFileWrite(dsh.path + dsh.name, async () => ({ success: true }));
    const obsAfter = captureFileObservation();
    await act(async () => {
        finishDshExplorer({
            board: { ...draft, ...dsh, id: 'dsh-exp', type: 'dsh', dashboard: dshDoc, savedCode: dshRaw },
            observation: obsAfter,
        });
        finishWrkRecent({
            board: { ...draft, ...wrk, id: second.owner.ownerTabId, type: 'wrk', sheet: wrkCells, savedCode: wrkRaw },
            observation: obsAfter,
        });
        await Promise.all([...pDsh, ...pWrk]);
    });
    expect(read.getTabMeta(dshTab.id)?.remountRevision).toBe(dshRevBefore);
    expect(read.getTabMeta(wrkTab.id)?.remountRevision).toBe(wrkRevBefore);
    expect(isBoardSaved(read.getBoards().find(item => item.id === dshTab.id)!)).toBe(true);
});

it('쓰기 거절 후 같은 본문을 다시 읽으면 리마운트 없이 저장 기준만 최신화해 저장됨 표시를 복구한다', async () => {
    const { a: first, read, file } = workspace();
    const target = { path: '/d/', name: 'gap-03.SQL' };
    let finishRecent!: (res: any) => void;
    let finishExplorer!: (res: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementation((_file, id) => new Promise(resolve => {
        if (id === first.owner.ownerTabId) finishRecent = resolve;
        else finishExplorer = resolve;
    }));
    const obsBefore = captureFileObservation();
    const p1 = file(target, { replace: first.owner });
    const p2 = file(target);
    await act(async () => {
        finishRecent({
            board: { ...draft, ...target, id: first.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
    });
    await queueFileWrite(target.path + target.name, async () => ({ success: false, reason: 'write rejected' }));
    const staleTab = read.getBoards().find(item => item.name === target.name)!;
    const revBefore = read.getTabMeta(staleTab.id)?.remountRevision;
    expect(isBoardSaved(staleTab)).toBe(false);

    const obsAfter = captureFileObservation();
    await act(async () => {
        finishExplorer({
            board: { ...draft, ...target, id: 'explorer-tab', type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsAfter,
        });
        await Promise.all([p1, p2]);
    });
    const refreshedTab = read.getBoards().find(item => item.name === target.name)!;
    expect(isBoardSaved(refreshedTab)).toBe(true);
    expect(read.getTabMeta(refreshedTab.id)).toMatchObject({ remountRevision: revBefore, externalSyncRevision: 0, userEditRevision: 0 });
});

it('최근 파일로 먼저 열린 탭을 사용자가 편집했다면 뒤늦은 탐색기 재조회가 덮어쓰지 않는다', async () => {
    const { a: first, tabs, read, file } = workspace();
    const target = { path: '/d/', name: 'gap-03.SQL' };
    let finishRecent!: (res: any) => void;
    let finishExplorer!: (res: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementation((_file, id) => new Promise(resolve => {
        if (id === first.owner.ownerTabId) finishRecent = resolve;
        else finishExplorer = resolve;
    }));
    const obsBefore = captureFileObservation();
    const p1 = file(target, { replace: first.owner });
    const p2 = file(target);
    await act(async () => {
        finishRecent({
            board: { ...draft, ...target, id: first.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
    });
    act(() => {
        tabs.updateBoards(boards => boards.map(item => item.id === first.owner.ownerTabId ? { ...item, code: 'SELECT USER;' } : item));
    });
    await queueFileWrite(target.path + target.name, async () => ({ success: true }));
    const obsAfter = captureFileObservation();
    await act(async () => {
        finishExplorer({
            board: { ...draft, ...target, id: 'explorer-tab', type: 'sql', code: 'SELECT 2;', savedCode: 'SELECT 2;' },
            observation: obsAfter,
        });
        await Promise.all([p1, p2]);
    });
    const tab = read.getBoards().find(item => item.name === target.name)!;
    expect(tab).toMatchObject({ code: 'SELECT USER;' });
    expect(read.getTabMeta(tab.id)).toMatchObject({ userEditRevision: 1, externalSyncRevision: 0 });
});

it('연결 파일 탭을 닫기 전에 시작한 파일 열기 요청은 닫았다 다시 연 새 탭을 갱신하지 않는다', async () => {
    const { a: first, b: second, tabs, read, file } = workspace();
    const target = { path: '/d/', name: 'reopen.sql' };
    let finishExplorer!: (res: any) => void;
    let finishFirstRecent!: (res: any) => void;
    let finishSecondRecent!: (res: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementation((_file, id) => new Promise(resolve => {
        if (id === first.owner.ownerTabId) finishFirstRecent = resolve;
        else if (id === second.owner.ownerTabId) finishSecondRecent = resolve;
        else finishExplorer = resolve;
    }));
    const obsBefore = captureFileObservation();
    const explorerPending = file(target);
    const firstRecent = file(target, { replace: first.owner });
    await act(async () => {
        finishFirstRecent({
            board: { ...draft, ...target, id: first.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
        await firstRecent;
    });

    // Close the opened tab, then reopen the same path in another tab.
    act(() => { tabs.closeTab(first.owner.ownerTabId); });
    const secondRecent = file(target, { replace: second.owner });
    await act(async () => {
        finishSecondRecent({
            board: { ...draft, ...target, id: second.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
        await secondRecent;
    });

    // Even after a newer write on that path, the pre-close explorer request must be stale.
    await queueFileWrite(target.path + target.name, async () => ({ success: true }));
    const obsAfter = captureFileObservation();
    let result: unknown;
    await act(async () => {
        finishExplorer({
            board: { ...draft, ...target, id: 'stale-explorer', type: 'sql', code: 'SELECT 2;', savedCode: 'SELECT 2;' },
            observation: obsAfter,
        });
        result = await explorerPending;
    });
    expect(result).toEqual({ status: 'stale' });
    const reopened = read.getBoards().find(item => item.id === second.owner.ownerTabId)!;
    expect(reopened).toMatchObject({ code: 'SELECT 1;', savedCode: 'SELECT 1;' });
    expect(read.getTabMeta(reopened.id)).toMatchObject({ externalSyncRevision: 0 });
});

it('최근 파일로 시작한 파일 열기 요청도 같은 경로 탭을 닫았다 다시 연 새 탭을 갱신하지 않는다', async () => {
    const { a: first, b: second, tabs, read, file } = workspace();
    const target = { path: '/d/', name: 'reopen-recent.sql' };
    let finishFirstRecent!: (res: any) => void;
    let finishExplorer!: (res: any) => void;
    let finishSecondRecent!: (res: any) => void;
    let explorerId = '';
    (loadBoardFromFile as jest.Mock).mockImplementation((_file, id) => new Promise(resolve => {
        if (id === first.owner.ownerTabId) finishFirstRecent = resolve;
        else if (id === second.owner.ownerTabId) finishSecondRecent = resolve;
        else { explorerId = id; finishExplorer = resolve; }
    }));
    const obsBefore = captureFileObservation();
    const delayedRecent = file(target, { replace: first.owner });
    const explorerOpen = file(target);
    await act(async () => {
        finishExplorer({
            board: { ...draft, ...target, id: explorerId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
        await explorerOpen;
    });

    // Close the explorer-opened tab, then reopen the same path in New tab B.
    act(() => { tabs.closeTab(explorerId); });
    const secondRecent = file(target, { replace: second.owner });
    await act(async () => {
        finishSecondRecent({
            board: { ...draft, ...target, id: second.owner.ownerTabId, type: 'sql', code: 'SELECT 1;', savedCode: 'SELECT 1;' },
            observation: obsBefore,
        });
        await secondRecent;
    });

    // Even after a newer write on that path, the pre-close Recent request must be stale.
    await queueFileWrite(target.path + target.name, async () => ({ success: true }));
    const obsAfter = captureFileObservation();
    const revBefore = read.getTabMeta(second.owner.ownerTabId)!.remountRevision;
    let result: unknown;
    await act(async () => {
        finishFirstRecent({
            board: { ...draft, ...target, id: first.owner.ownerTabId, type: 'sql', code: 'SELECT 2;', savedCode: 'SELECT 2;' },
            observation: obsAfter,
        });
        result = await delayedRecent;
    });
    expect(result).toEqual({ status: 'stale' });
    const reopened = read.getBoards().find(item => item.id === second.owner.ownerTabId)!;
    expect(reopened).toMatchObject({ code: 'SELECT 1;', savedCode: 'SELECT 1;' });
    expect(read.getTabMeta(reopened.id)).toMatchObject({ remountRevision: revBefore, externalSyncRevision: 0 });
});

it.each([
    [{}, '서버에서 neo_statz Dashboard를 받지 못했습니다.'],
    [{ reason: 'Server is busy' }, 'Server is busy'],
])('예제를 읽는 도중 언어가 바뀌면 현재 언어로 오류를 표시하고 모든 탭을 유지한다 %#', async (response, expected) => {
    const { a: first, open, read } = workspace();
    const before = read.getBoards();
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    let finish!: () => void;
    (getTutorial as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(response); }));
    try {
        const pending = open(neo, first.owner);
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { finish(); await pending; });
        expect(error).toHaveBeenCalledWith(`neo_statz Dashboard를 열지 못했습니다: ${expected}`, expect.any(Object));
        expect(read.getBoards()).toEqual(before);
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates broken DSH template errors and falls back to taz-failed on non-Error TAZ decode throws', async () => {
    const { open } = workspace();
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        (getTutorial as jest.Mock).mockResolvedValueOnce('{}');
        await act(async () => { await open({ title: 'Broken', type: 'dsh', address: '/tutorials/broken1.dsh' } as never); });
        expect(error).toHaveBeenLastCalledWith(i18n.t('open-file-error.dashboard.error'), expect.any(Object));

        (getTutorial as jest.Mock).mockResolvedValueOnce('{"dashboard":{"panels":{}}}');
        await act(async () => { await open({ title: 'Broken2', type: 'dsh', address: '/tutorials/broken2.dsh' } as never); });
        expect(error).toHaveBeenLastCalledWith('Dashboard 파일이 아닙니다: "panels" 항목은 목록이어야 합니다.', expect.any(Object));

        const throwingTaz = Object.defineProperty({}, 'version', {
            enumerable: true,
            get() { throw 'bad'; },
        });
        (getTutorial as jest.Mock).mockResolvedValueOnce(throwingTaz);
        await act(async () => { await open({ title: 'BrokenTaz', type: 'taz', address: '/tutorials/broken.taz' } as never); });
        expect(error).toHaveBeenLastCalledWith(i18n.t('reference-install.taz-failed.message'), expect.any(Object));
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
