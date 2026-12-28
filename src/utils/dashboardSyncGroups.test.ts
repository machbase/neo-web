import { PANEL_SPECS } from './dashboardTypes/panelSpecs';
import { decodeDsh, encodeDsh } from '@/features/tabs/codecs/dshCodec';
import {
    commitSyncGroupChanges, createSyncGroupDraft, isSyncController, pruneSyncGroups, leaveSyncGroup, linkSyncPanel, readSyncGroups, readSyncPeerPanels,
    removeDashboardPanel, resolveSyncGroupDraft, setSyncGroupColor, syncPanelLabel, unlinkSyncPanel,
} from './dashboardSyncGroups';

const ac = { id: 'one', name: 'First', panelIds: ['A', 'C'], color: 'blue' };
const bd = { id: 'two', name: '', panelIds: ['B', 'D'] };
const abc = { ...ac, panelIds: ['A', 'C', 'B'] };

test('peers use trimmed old and new titles and only real unique grid IDs', () => {
    const invalid = [null, {}, [], 0, false, '', 'dup', 'dup'].map(id => ({ id }));
    const panels = [null, ...invalid, { id: 'A' }, { id: 'B', title: '  Video B ', type: 'Extension' },
        { id: 'C', title: { text: ' Chart 1 ' }, type: 'Line' }, { id: 'D', title: { text: 12 }, type: {} }];
    expect(readSyncPeerPanels(panels, 'A')).toEqual([
        { id: 'B', title: 'Video B', type: 'Extension' },
        { id: 'C', title: 'Chart 1', type: 'Line' },
        { id: 'D', title: 'D', type: '' },
    ]);
    expect(syncPanelLabel({ id: 'B', title: '  ' })).toBe('B');
    expect(readSyncPeerPanels(null, 'A')).toEqual([]);
});

test('two unlinked panels form a readable group without a visible group name', () => {
    const create = jest.fn(() => 'new');
    const result = linkSyncPanel([bd], 'A', 'C', create, 'blue');
    expect(result).toEqual([bd, { ...ac, id: 'new', name: '' }]);
    expect(readSyncGroups(result)).toEqual(result);
    expect(create).toHaveBeenCalledTimes(1);
});

test('link adds to the current group and uses the pending color only if missing', () => {
    expect(linkSyncPanel([bd], 'B', 'C', jest.fn(), 'red')).toEqual([{ ...bd, panelIds: ['B', 'D', 'C'], color: 'red' }]);
    expect(linkSyncPanel([ac], 'A', 'B', jest.fn(), 'red')).toEqual([abc]);
});

test('link joins the existing target group and keeps its identity, order and color', () => {
    const create = jest.fn();
    expect(linkSyncPanel([ac], 'B', 'C', create, 'red')).toEqual([abc]);
    expect(linkSyncPanel([bd], 'A', 'D', create, 'red')).toEqual([{ ...bd, panelIds: ['B', 'D', 'A'], color: 'red' }]);
    expect(create).not.toHaveBeenCalled();
});

test('linking an existing peer or unlinking an unrelated peer does nothing', () => {
    const groups = [ac, bd];
    expect(linkSyncPanel(groups, 'C', 'A', jest.fn(), 'red')).toBe(groups);
    expect(unlinkSyncPanel(groups, 'C', 'B')).toBe(groups);
    expect(unlinkSyncPanel(groups, 'absent', 'A')).toBe(groups);
    expect(leaveSyncGroup(groups, 'absent')).toBe(groups);
});

test('joining groups deduplicates members, favoring own color and name, then target, then pending color', () => {
    const merged = { ...bd, name: ac.name, color: ac.color, panelIds: ['B', 'D', 'A', 'C'] };
    expect(linkSyncPanel([{ ...ac, panelIds: ['A', 'C', 'A'] }, bd], 'B', 'C', jest.fn(), 'red')).toEqual([merged]);
    const mine = { ...bd, name: 'Second', color: 'green', extra: 12 };
    expect(linkSyncPanel([mine, ac], 'B', 'C', jest.fn(), 'red')).toEqual([{ ...merged, ...mine, panelIds: merged.panelIds }]);
    expect(linkSyncPanel([bd, { ...ac, color: undefined }], 'B', 'C', jest.fn(), 'red')).toEqual([{ ...merged, color: 'red' }]);
    expect(bd.panelIds).toEqual(['B', 'D']);
    expect(ac.panelIds).toEqual(['A', 'C']);
});

test('unlink removes only the peer, pruning a singleton and preserving unrelated groups', () => {
    expect(unlinkSyncPanel([abc], 'A', 'B')).toEqual([ac]);
    expect(unlinkSyncPanel([ac, bd], 'A', 'C')).toEqual([bd]);
});

test('leaving preserves the other two peers or prunes a singleton', () => {
    expect(leaveSyncGroup([abc], 'B')).toEqual([ac]);
    expect(leaveSyncGroup([ac, bd], 'A')).toEqual([bd]);
});

test('group color can be normalized and cleared without changing the source', () => {
    const groups = [bd];
    const colored = setSyncGroupColor(groups, 'B', ' red ');
    expect(colored).toEqual([{ ...bd, color: 'red' }]);
    expect(setSyncGroupColor(colored, 'D', 'red')).toBe(colored);
    expect(setSyncGroupColor(colored, 'D', undefined)).toStrictEqual(groups);
    expect(setSyncGroupColor(groups, 'A', 'red')).toBe(groups);
    expect(setSyncGroupColor(colored, 'B', 'var(--bad)')).toBe(colored);
    expect(bd).not.toHaveProperty('color');
});

test('merge and subsequent pruning retain opaque file records without reviving stale duplicates', () => {
    const future = { id: 'future', name: 'Legacy', panelIds: { keep: true }, extra: 7 };
    const own = { ...bd, extra: { preserved: true }, range: 7, seek: 8 };
    const other = { id: 'other', name: 'Other', panelIds: ['C', 'Q', 'Q'], color: 'custom', extra: 8 };
    const source = [future, ac, { ...ac, panelIds: ['X'] }, other, own, { ...own, panelIds: ['Y'] }];
    const { document } = decodeDsh(JSON.stringify({ dashboard: { panels: [], syncGroups: source } }));
    const { initial, merge } = createSyncGroupDraft(document.syncGroups);
    const saved = merge(linkSyncPanel(initial, 'B', 'C', jest.fn()));
    const reopened = decodeDsh(encodeDsh({ ...document, syncGroups: saved })).document;
    const joined = { ...bd, name: ac.name, color: ac.color, extra: own.extra, panelIds: ['B', 'D', 'A', 'C'] };
    expect(reopened.syncGroups).toEqual([future, { ...other, panelIds: ['Q', 'Q'] }, joined, source[5]]);
    const draft = createSyncGroupDraft(reopened.syncGroups);
    const left = leaveSyncGroup(leaveSyncGroup(draft.initial, 'A'), 'C');
    expect(draft.merge(unlinkSyncPanel(left, 'B', 'D'))).toEqual([future, { ...other, panelIds: ['Q', 'Q'] }]);
    expect(document.syncGroups).toEqual(source);
});

const controller = (id: string) => ({ id, type: 'Extension', extension: { syncController: true } });

test('color edits and reversals keep a hidden duplicate member out of the preview only', () => {
    const panels = [controller('B'), { id: 'A' }, { id: 'C' }, { id: 'C' }];
    const source = [{ ...ac, panelIds: ['A', 'B', 'C'], extra: 42 }];
    const original = readSyncGroups(source);
    const red = setSyncGroupColor(original, 'B', 'red');
    const reverted = setSyncGroupColor(red, 'B', 'blue');
    const future = { version: 3, items: source };
    expect(resolveSyncGroupDraft(original, reverted, panels).changedIds.size).toBe(0);
    expect(commitSyncGroupChanges(original, reverted, future, panels)).toBeUndefined();
    expect(commitSyncGroupChanges(original, red, future, panels)).toBe('conflict');
    expect(commitSyncGroupChanges(original, red, [{ ...source[0], name: 'Renamed' }], panels)).toBe('conflict');
    expect(resolveSyncGroupDraft(original, red, panels).visible).toEqual([{ ...source[0], color: 'red', panelIds: ['A', 'B'] }]);
    expect(commitSyncGroupChanges(original, red, source, panels)).toEqual([{ ...source[0], color: 'red' }]);
    expect(original).toEqual(source);
});

test.each([null, false, 'future', { version: 3, items: [ac] }])('only net group edits conflict with unsupported data %p', live => {
    const panels = [controller('A'), { id: 'C', type: 'Line' }, { id: 'B', type: 'Line' }];
    const commit = (draft: typeof ac[]) => commitSyncGroupChanges([ac], draft, live, panels);
    expect(commit([ac])).toBeUndefined();
    expect(commit([{ ...ac, panelIds: [...ac.panelIds] }])).toBeUndefined();
    expect(commit([abc])).toBe('conflict');
    expect(commit([])).toBe('conflict');
    expect(commit([{ ...ac, color: 'red' }])).toBe('conflict');
    expect(commitSyncGroupChanges([], [ac], undefined, panels)).toEqual([ac]);
});

test('only a surviving new link displaces the original hidden group at commit', () => {
    const hidden = { id: 'cd', name: 'Hidden', panelIds: ['C', 'D'], color: '#abc', extra: 42 };
    const source = [hidden];
    const original = readSyncGroups(source);
    const panels = [controller('B'), { id: 'C', type: 'Line' }, { id: 'D', type: 'Line' }];
    const active = pruneSyncGroups(original, panels);
    const linked = linkSyncPanel(active, 'B', 'C', () => 'bc');
    const cancelled = unlinkSyncPanel(linked, 'B', 'C');
    const commit = (changes: typeof linked, live = panels) =>
        commitSyncGroupChanges(original, [...original, ...changes], source, live);
    expect(commit(cancelled)).toBeUndefined();
    expect(commit(cancelled, [panels[0], controller('C'), panels[2]])).toBeUndefined();
    expect(commit(linked, [panels[0], panels[2]])).toEqual([hidden]);
    expect(commit(linked)).toEqual([{ id: 'bc', name: '', panelIds: ['B', 'C'] }]);
    expect(commitSyncGroupChanges(original, [...original, ...linked], [{ ...hidden, name: 'Changed' }], panels)).toBe('conflict');
    expect(original).toEqual([hidden]);
});

test('removing a visible group explicitly never restores it from the original snapshot', () => {
    const panels = [controller('A'), { id: 'C', type: 'Line' }];
    for (const draft of [leaveSyncGroup([ac], 'A'), unlinkSyncPanel([ac], 'A', 'C')]) {
        expect(commitSyncGroupChanges([ac], draft, [ac], panels)).toEqual([]);
    }
});

test.each([
    { extra: null, opaque: [null] },
    { extra: 'A', opaque: [] },
    { extra: '  ', opaque: ['  '] },
    { extra: { future: 42 }, opaque: [{ future: 42 }] },
])('rejoining preserves draft order and opaque entries with $extra in the member list', ({ extra, opaque }) => {
    const source = [{ ...ac, panelIds: ['A', extra, 'B', 'C'] }];
    const { document } = decodeDsh(JSON.stringify({ dashboard: { panels: [], syncGroups: source } }));
    const { initial, merge } = createSyncGroupDraft(document.syncGroups);
    const draft = linkSyncPanel(unlinkSyncPanel(initial, 'B', 'A'), 'B', 'A', jest.fn());
    const reopened = decodeDsh(encodeDsh({ ...document, syncGroups: merge(draft) })).document;
    expect(readSyncGroups(reopened.syncGroups)).toEqual([{ ...ac, panelIds: ['B', 'C', 'A'] }]);
    expect(reopened.syncGroups).toEqual([{ ...ac, panelIds: ['B', ...opaque, 'C', 'A'] }]);
    expect(document.syncGroups).toEqual(source);
});

test('only an explicit controller role on an extension or its built-in spec grants control', () => {
    expect(Object.values(PANEL_SPECS)).toHaveLength(11);
    for (const [type, spec] of Object.entries(PANEL_SPECS)) {
        expect(spec.syncController).toBe(false);
        expect(isSyncController({ type, syncController: true })).toBe(false);
    }
    expect(isSyncController(controller('A'))).toBe(true);
    for (const panel of [null, false, {}, { ...controller('B'), type: 'Line' }, { type: 'Extension', extension: { syncController: 'true' } }]) {
        expect(isSyncController(panel)).toBe(false);
    }
});

test('pruning requires two real unique members and one controller, retaining unchanged references', () => {
    const panels = [controller('A'), { id: 'C' }, { id: 'B' }, { id: 'D' }, controller('dup'), controller('dup'), controller('  ')];
    const valid = [ac];
    expect(pruneSyncGroups(valid, panels)).toBe(valid);
    const dirty = { ...ac, panelIds: ['A', 'C', 'missing', 'dup', '  '] };
    expect(pruneSyncGroups([dirty, bd], panels)).toEqual(valid);
    expect(dirty.panelIds).toHaveLength(5);
    expect(pruneSyncGroups([ac, bd], panels)[0]).toBe(ac);
    expect(pruneSyncGroups([{ ...ac, panelIds: ['A', 'gone'] }], panels)).toEqual([]);
    expect(pruneSyncGroups([ac], null)).toEqual([]);
});

test.each([false, true])('deletion prunes only the affected valid group (second controller %s)', second => {
    const group = { ...abc, extra: 1 };
    const raw = [null, { id: ac.id, panelIds: ['A'] }, { id: 'other', name: 'Other', panelIds: ['X', 'Y'], extra: 2 }];
    const board = { panels: [controller('A'), second ? controller('B') : { id: 'B' }, { id: 'C' }], syncGroups: [...raw, group] };
    const result = removeDashboardPanel(board, 'A');
    expect(result.syncGroups).toEqual(second ? [...raw, { ...group, panelIds: ['C', 'B'] }] : raw);
    expect(board.syncGroups).toEqual([...raw, group]);
    expect(board.panels).toHaveLength(3);
    expect(removeDashboardPanel(board, 'B').syncGroups).toEqual([...raw, { ...group, panelIds: ['A', 'C'] }]);
});

test('deleting a singleton drops its empty group while keeping unreadable neighbors', () => {
    const group = { ...ac, panelIds: ['A'], extra: 1 };
    const board = { panels: [{ id: 'A' }], syncGroups: [null, { panelIds: [] }, group] };
    expect(removeDashboardPanel(board, 'A').syncGroups).toEqual([null, { panelIds: [] }]);
    expect(group.panelIds).toEqual(['A']);
});

test('unreadable records sharing a deleted group ID survive merge, and whitespace IDs are excluded', () => {
    const futureSameId = { id: ac.id, panelIds: { future: true }, unknown: 9 };
    const shadowValid = { id: ac.id, name: 'Shadow', panelIds: ['X', 'Y'] };
    const draft = createSyncGroupDraft([ac, futureSameId, shadowValid]);
    expect(draft.merge(leaveSyncGroup(draft.initial, 'A'), { preserveUnknown: true })).toEqual([futureSameId]);
    expect(readSyncPeerPanels([{ id: 'A', title: 'A', type: 'Extension' }, { id: '  ', title: 'Blank', type: 'Line' }, { id: 'C', title: 'C', type: 'Line' }], 'A'))
        .toEqual([{ id: 'C', title: 'C', type: 'Line' }]);
    const ws = createSyncGroupDraft([{ id: 'ws', name: '', panelIds: ['A', 'C', '  '] }]);
    expect(unlinkSyncPanel(ws.initial, 'A', 'C')).toEqual([]);
});
