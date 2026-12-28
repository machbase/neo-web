import {
    allocateTabId, applyExternalSync, bumpRemountRevision, bumpSelectedTableRevision,
    captureOverwriteSnapshot, closeOtherTabs, closeTab, createConfirmedBaseline,
    createInitialTabsState, createLinkedFile, createTabRecord, createUnsavedFile,
    createNoBaseline, deriveActiveSidebarState, matchesOwnerSnapshot, openTab,
    parseTabId, reorderTabById, replaceTabPayload, resetSession, selectTab,
    updateTabDocument,
} from '..';
import type { OwnerSnapshot, TabPayload, TabsState } from '..';

const id = (seq: number) => allocateTabId(3, seq);
const initial = createInitialTabsState(3);
/** A session whose first tab is an ordinary one, for what holds of any tab but the pinned home. */
const plain: TabsState = { ...initial, tabById: { [id(1)]: createTabRecord(id(1), { kind: 'new' }) } };
const add = (state: TabsState, seq: number, payload: TabPayload = { kind: 'new' }) =>
    openTab(state, createTabRecord(id(seq), payload));
const owner = (seq: number, remountRevision = 0): OwnerSnapshot =>
    ({ sessionRevision: 3, ownerTabId: id(seq), remountRevision });
const file = { path: '/data/', name: 'a.sql' };
const sql = {
    kind: 'sql', document: 'A', savedBaseline: createNoBaseline(), fileLink: createLinkedFile(file, 0),
} as const;

function expectValid(state: TabsState) {
    expect(state.order.length).toBeGreaterThan(0);
    expect(state.order).toContain(state.activeTabId);
    expect(state.tabById[state.activeTabId]?.meta.id).toBe(state.activeTabId);
    expect(Object.keys(state.tabById).sort()).toEqual([...state.order].sort());
}

it('uses canonical non-integer ids, including gaps and safe counter limits', () => {
    expect(id(10)).toBe('s3-t10');
    expect(parseTabId(id(10))).toEqual({ sessionRevision: 3, seq: 10 });
    expect(parseTabId(id(Number.MAX_SAFE_INTEGER))?.seq).toBe(Number.MAX_SAFE_INTEGER);
    for (const key of ['10', 's03-t1', 's1-t02', 's3-t1.5', 's1-t9007199254740992', 's-1-t1']) {
        expect(parseTabId(key)).toBeNull();
    }
    for (const value of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() => id(value)).toThrow(RangeError);
        expect(() => allocateTabId(value, 1)).toThrow(RangeError);
    }
});

it('moves only display order, preserving insertion order and all unrelated references', () => {
    const state = add(add(plain, 10, sql), 2);
    const next = reorderTabById(state, id(2), id(1));
    expect(next.order).toEqual([id(2), id(1), id(10)]);
    expect(state.order).toEqual([id(1), id(10), id(2)]);
    expect(next.tabById).toBe(state.tabById);
    expect(Object.keys(next.tabById)).toEqual([id(1), id(10), id(2)]);
    expect(selectTab(next, id(1)).tabById).toBe(next.tabById);
    expect(reorderTabById(next, id(3), id(1))).toBe(next);
    expect(reorderTabById(next, id(1), id(3))).toBe(next);
    expect(reorderTabById(next, id(1), id(1))).toBe(next);
    expectValid(next);
});

it('opens one app view per package and leaves focus on the draft for late background opens', () => {
    const first = { kind: 'appView', page: { appName: 'first' } } as const;
    const second = { kind: 'appView', page: { appName: 'second' } } as const;
    const draft = add(initial, 2, sql);
    const background = openTab(draft, createTabRecord(id(3), first), false);
    expect(background.activeTabId).toBe(id(2));
    expect(background.tabById[id(2)]).toBe(draft.tabById[id(2)]);
    const both = add(background, 4, second);
    expect(openTab(both, createTabRecord(id(5), first), false)).toBe(both);
    const focused = add(both, 6, first);
    expect(focused.order).toEqual([id(1), id(2), id(3), id(4)]);
    expect(focused.activeTabId).toBe(id(3));
    expect(focused.tabById).toBe(both.tabById);
    expectValid(focused);
});

it('closes to the next or previous neighbor and uses a pre-reserved fresh id for the last tab', () => {
    const state = add(add(plain, 42), 2);
    const middle = closeTab(selectTab(state, id(42)), id(42), id(43));
    expect(middle.activeTabId).toBe(id(2));
    expect(middle.tabById[id(2)]).toBe(state.tabById[id(2)]);
    const left = closeTab(middle, id(2), id(44));
    expect(left.activeTabId).toBe(id(1));
    const last = closeTab(left, id(1), id(45));
    expect(last.order).toEqual([id(45)]);
    expect(last.tabById[id(45)]?.payload).toEqual({ kind: 'new' });
    expect(closeTab(state, id(1), id(46)).activeTabId).toBe(id(2));
    expect(closeTab(state, id(9), id(47))).toBe(state);
    expect(closeOtherTabs(state, id(9))).toBe(state);
    const only = closeOtherTabs(state, id(42));
    expect(only.activeTabId).toBe(id(42));
    expect(only.order).toEqual([id(42)]);
    expect(only.tabById[id(42)]).toBe(state.tabById[id(42)]);
    expect(closeOtherTabs(only, id(42))).toBe(only);
    [state, middle, left, last, only].forEach(expectValid);
});

it('keeps the home screen first whatever closes, moves or replaces a tab (#1610)', () => {
    const state = add(add(initial, 2, sql), 3);
    expect(closeTab(state, id(1), id(9))).toBe(state);
    expect(closeTab(initial, id(1), id(9))).toBe(initial);
    expect(reorderTabById(state, id(1), id(3))).toBe(state);
    expect(reorderTabById(state, id(3), id(1))).toBe(state);
    expect(replaceTabPayload(state, owner(1), sql)).toBe(state);

    const others = closeOtherTabs(state, id(2));
    expect(others.order).toEqual([id(1), id(2)]);
    expect(others.activeTabId).toBe(id(2));
    expect(closeOtherTabs(others, id(2))).toBe(others);
    const home = closeOtherTabs(state, id(1));
    expect(home.order).toEqual([id(1)]);
    expect(closeTab(others, id(2), id(9))).toMatchObject({ order: [id(1)], activeTabId: id(1) });

    // a session without one gets it at the front
    const opened = add(add(plain, 2, sql), 3, { kind: 'home', page: {} });
    expect(opened.order).toEqual([id(3), id(1), id(2)]);
    [state, others, home, opened].forEach(expectValid);
});

it('edits a background owner only, preserving selection and ignoring stale or mismatched editors', () => {
    const state = add(add(initial, 2, sql), 3);
    const change = { kind: 'sql', document: 'B' } as const;
    const next = updateTabDocument(state, owner(2), change);
    expect(next.tabById[id(2)]).toMatchObject({ meta: { userEditRevision: 1, remountRevision: 0 }, payload: change });
    expect(state.tabById[id(2)]?.payload).toBe(sql);
    expect(next.activeTabId).toBe(id(3));
    expect(next.tabById[id(3)]).toBe(state.tabById[id(3)]);
    expect(next.order).toBe(state.order);
    expect(updateTabDocument(next, owner(2), change)).toBe(next);
    expect(updateTabDocument(state, owner(2), { ...change, kind: 'txt' })).toBe(state);
    const remounted = bumpRemountRevision(state, id(2));
    expect(updateTabDocument(remounted, owner(2), change)).toBe(remounted);
    const closed = closeTab(next, id(2), id(4));
    expect(updateTabDocument(closed, owner(2), change)).toBe(closed);
    const reset = resetSession(state);
    expect(reset).toEqual(createInitialTabsState(4));
    expect(updateTabDocument(reset, owner(2), change)).toBe(reset);
    expect(openTab(reset, createTabRecord(id(5), sql))).toBe(reset);
    expect(openTab(state, createTabRecord(id(2), { kind: 'new' }))).toBe(state);
    expect(selectTab(reset, id(1))).toBe(reset);
});

it('syncs external text in place and keeps late edits while accepting the new baseline', () => {
    const state = add(initial, 2, sql);
    const snapshot = captureOverwriteSnapshot(state.tabById[id(2)]!);
    const savedBaseline = createConfirmedBaseline('WRITTEN', 'token', file, 12);
    const synced = applyExternalSync(state, id(2), snapshot, 'WRITTEN', savedBaseline);
    expect(synced.tabById[id(2)]).toMatchObject({
        meta: { remountRevision: 0, externalSyncRevision: 1, userEditRevision: 0 },
        payload: { document: 'WRITTEN', savedBaseline },
    });
    const edited = updateTabDocument(state, owner(2), { kind: 'sql', document: 'LATE_EDIT' });
    for (const proof of [snapshot, undefined]) {
        const kept = applyExternalSync(edited, id(2), proof, 'WRITTEN', savedBaseline);
        expect(kept.tabById[id(2)]).toMatchObject({
            meta: { remountRevision: 0, externalSyncRevision: 0, userEditRevision: 1 },
            payload: { document: 'LATE_EDIT', savedBaseline },
        });
    }
    const draft = add(initial, 2, { ...sql, fileLink: createUnsavedFile('a.sql', 1) });
    expect(applyExternalSync(draft, id(2), snapshot, 'WRITTEN', savedBaseline)).toBe(draft);
});

it('uses the caller’s confirmed file identity for case aliases, keeping unrelated folders intact', () => {
    const state = add(initial, 2, sql);
    const snapshot = captureOverwriteSnapshot(state.tabById[id(2)]!);
    const alias = { ...file, name: 'A.SQL' };
    const baseline = createConfirmedBaseline('NEW', 'token', alias, 1);
    expect(applyExternalSync(state, id(2), snapshot, 'NEW', baseline)).toBe(state);
    const sameFile = (left: string, right: string) => left === '/data/a.sql' && right === '/data/A.SQL';
    const next = applyExternalSync(state, id(2), snapshot, 'NEW', baseline, sameFile);
    expect(next.tabById[id(2)]).toMatchObject({
        payload: { fileLink: { file: alias, fileLinkRevision: 1 }, document: 'NEW' },
        meta: { remountRevision: 0, externalSyncRevision: 1 },
    });
    const elsewhere = createConfirmedBaseline('NEW', 'token', { ...alias, path: '/data/a.sql/' }, 1);
    expect(applyExternalSync(state, id(2), snapshot, 'NEW', elsewhere, sameFile)).toBe(state);
});

it('keeps background details, including id 0, but derives camera and event from the active page alone', () => {
    let state = initial;
    const detail = { mode: 'detail', id: 0, name: 'create', isDirty: false } as const;
    for (const kind of ['timer', 'key', 'token', 'subscriber'] as const) {
        state = add(state, state.order.length + 1, { kind, page: detail });
    }
    state = add(state, 6, { kind: 'bridge', page: { mode: 'detail', name: 'b', isDirty: false } });
    state = add(state, 7, { kind: 'camera', page: { mode: 'readonly', alias: 'a', cameraId: 'New' } });
    state = add(state, 8, { kind: 'event', page: { alias: 'a' } });
    const background = { timer: 0, key: 0, token: 0, subscriber: 0, bridge: 'b' };
    expect(deriveActiveSidebarState(state)).toEqual({ ...background, event: 'a::__events__' });
    expect(deriveActiveSidebarState(selectTab(state, id(7)))).toEqual({ ...background, camera: 'a::New' });
    expect(deriveActiveSidebarState(selectTab(state, id(1)))).toEqual(background);
    expect(deriveActiveSidebarState(closeOtherTabs(state, id(1)))).toEqual({});
    expect(deriveActiveSidebarState(add(initial, 2, { kind: 'timer', page: { mode: 'create' } }))).toEqual({});
});

it('marks the shell of the open shell page, not one being created', () => {
    const page = { shell: { id: 's1', label: 'a', icon: 'i' }, isDirty: false };
    expect(deriveActiveSidebarState(add(initial, 2, { kind: 'shell-manage', page: { mode: 'detail', ...page } }))).toEqual({ shell: 's1' });
    expect(deriveActiveSidebarState(add(initial, 2, { kind: 'shell-manage', page: { mode: 'create', isDirty: false } }))).toEqual({});
});

it('invalidates A→B→A table callbacks without remounting and keeps backup layout on mode change', () => {
    const viewer = add(initial, 2, { kind: 'DataViewer', page: { tableName: 'A', selectedTableRevision: 0 } });
    const snapshot = { ...owner(2), selectedTableRevision: 0 };
    const b = bumpSelectedTableRevision(viewer, id(2), { tableName: 'B' });
    const a = bumpSelectedTableRevision(b, id(2), { tableName: 'A' });
    expect(a.tabById[id(2)]).toMatchObject({
        meta: { remountRevision: 0 }, payload: { page: { tableName: 'A', selectedTableRevision: 2 } },
    });
    expect(matchesOwnerSnapshot(a, snapshot)).toBe(false);
    expect(bumpSelectedTableRevision(a, id(1))).toBe(a);
    const backup = add(initial, 2, { kind: 'backupdb', page: { mode: 'CREATE', path: '' } });
    const view = replaceTabPayload(backup, owner(2), { kind: 'backupdb', page: { mode: 'VIEW', path: '/db' } });
    expect(view.tabById[id(2)]?.meta.remountRevision).toBe(0);
});

it('카메라 응답의 필드 순서만 바뀌면 같은 탭을 유지하고 목록 순서가 바뀌면 반영한다', () => {
    const page = { mode: 'edit', alias: 'east', cameraId: 'A', detail: { name: 'front', labels: ['a', 'b'] } } as const;
    const state = add(initial, 2, { kind: 'camera', page });
    const copy = { ...page, detail: { labels: ['a', 'b'], name: 'front' } };
    expect(replaceTabPayload(state, owner(2), { kind: 'camera', page: copy })).toBe(state);
    expect(add(state, 3, { kind: 'camera', page: copy })).toBe(state);
    const edited = { ...page, detail: { name: 'front', labels: ['b', 'a'] } };
    expect(add(state, 3, { kind: 'camera', page: edited }).tabById[id(2)]?.payload).toEqual({ kind: 'camera', page: edited });
});

it('remounts on kind, target, camera mode, event refresh and timer/bridge creation, preserving one-time issuance', () => {
    for (const kind of ['timer', 'bridge', 'key', 'token'] as const) {
        const create = { kind, page: { mode: 'create' } } as const;
        const state = add(initial, 2, create);
        const next = add(state, 3, create);
        expect(next.order).toEqual(state.order);
        expect(next.tabById[id(2)]?.meta.remountRevision).toBe(kind === 'timer' || kind === 'bridge' ? 1 : 0);
    }
    const event = { kind: 'event', page: { alias: 'a' } } as const;
    const refreshed = add(add(initial, 2, event), 3, event);
    expect(refreshed.tabById[id(2)]?.meta.remountRevision).toBe(1);
    let state = plain;
    for (const [index, mode] of (['readonly', 'edit', 'readonly', 'create'] as const).entries()) {
        state = replaceTabPayload(state, owner(1, index), { kind: 'camera', page: { mode, alias: 's', cameraId: 'A' } });
        expect(state.tabById[id(1)]?.meta.remountRevision).toBe(index + 1);
    }
    const timer = { mode: 'detail', name: 'same name', isDirty: false } as const;
    for (const [index, target] of [0, 1, 0].entries()) {
        state = add(state, index + 2, { kind: 'timer', page: { ...timer, id: target } });
        expect(state.tabById[id(2)]?.meta.remountRevision).toBe(index);
    }
});
