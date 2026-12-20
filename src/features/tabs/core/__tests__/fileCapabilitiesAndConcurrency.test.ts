import { FileType, RASTER_IMAGE_EXTENSIONS, SERVER_FILE_EXTENSIONS } from '@/utils/fileName';
import { IMAGE_EXTENSION_LIST } from '@/utils/constants';
import {
    allocateTabId, applyExternalSync, canApplyExternalOverwrite, captureOverwriteSnapshot, closeTab,
    createConfirmedBaseline, createInitialTabsState, createLinkedFile, createNoBaseline, createTabContentSaved,
    createTabRecord, createTemplateBaseline, createUnconfirmedBaseline, createUnsavedFile, DISPLAY_IMAGE_EXTENSIONS,
    EDITABLE_FILE_EXTENSIONS, EDITABLE_TEXT_EXTENSIONS, isTabContentSaved, kindFromFileName,
    LatestRequestController, LOCAL_UPLOAD_EXTENSIONS, matchesOwnerSnapshot, matchesSessionRevision,
    openTab, planExternalOverwrite, resetSession, resolveTabListItemView, resolveTabSaveStatus,
    saveAsDestinationAction, serializeLatestRequestKey, SERVER_SUPPORTED_EXTENSIONS, SessionExitReason,
    STRUCTURED_FILE_EXTENSIONS, updateTabDocument, URL_BINARY_EXTENSIONS, URL_JSON_EXTENSIONS,
} from '..';
import type { OwnerSnapshot, TabRecord, TazDocument } from '..';

const id = (seq: number) => allocateTabId(1, seq);
const initial = createInitialTabsState(1);
const file = { path: '/dir/', name: 'a.sql' };
const fileLink = createLinkedFile(file, 0);
const savedBaseline = createConfirmedBaseline('A', 'token', file, 0);
const sql = { kind: 'sql', fileLink, savedBaseline, document: 'A' } as const;
const tab = createTabRecord(id(2), sql);
const state = openTab(initial, tab, false);
const owner: OwnerSnapshot = { ownerTabId: id(2), sessionRevision: 1, remountRevision: 0 };

it('WRK 저장 전후 셀의 표시 키를 무시하되 내용이 달라지면 저장되지 않은 것으로 본다', () => {
    const cell = { contents: 'A', viewKey: 'old' };
    const file = { name: 'x.wrk', path: '/' };
    const document = [cell, null];
    const saved = (baseline: unknown[]) => resolveTabSaveStatus(createTabRecord(id(3), {
        kind: 'wrk', fileLink: createLinkedFile(file, 0), document,
        savedBaseline: createConfirmedBaseline(JSON.stringify(baseline), 'token', file, 0),
    })).isSaved;
    expect(saved(document)).toBe(true);
    expect(saved([{ contents: 'A' }, null])).toBe(true);
    expect(saved([{ ...cell, viewKey: 'other' }, null])).toBe(true);
    expect(saved([{ contents: 'B' }, null])).toBe(false);
    expect(document[0]).toEqual({ contents: 'A', viewKey: 'old' });
});

it('locks the independent editor, picker, server, display and URL capabilities to the existing formats', () => {
    expect(EDITABLE_TEXT_EXTENSIONS).toEqual(['sql', 'tql', 'json', 'csv', 'md', 'txt', 'html', 'css', 'js']);
    expect(STRUCTURED_FILE_EXTENSIONS).toEqual(['wrk', 'dsh', 'taz']);
    expect(EDITABLE_FILE_EXTENSIONS).toEqual([...EDITABLE_TEXT_EXTENSIONS, ...STRUCTURED_FILE_EXTENSIONS]);
    expect([...EDITABLE_FILE_EXTENSIONS].sort()).toEqual([...FileType].sort());
    expect(LOCAL_UPLOAD_EXTENSIONS).toEqual(['.wrk', '.taz', '.dsh', '.sql', '.tql', '.json', '.csv', '.md', '.txt']);
    expect(SERVER_SUPPORTED_EXTENSIONS).toHaveLength(29);
    expect(SERVER_SUPPORTED_EXTENSIONS).toEqual(SERVER_FILE_EXTENSIONS);
    expect(DISPLAY_IMAGE_EXTENSIONS).toEqual(['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'bmp', 'ico']);
    expect(IMAGE_EXTENSION_LIST).toEqual([...DISPLAY_IMAGE_EXTENSIONS]);
    expect(SERVER_FILE_EXTENSIONS).toBe(SERVER_SUPPORTED_EXTENSIONS);
    expect(RASTER_IMAGE_EXTENSIONS).toBe(URL_BINARY_EXTENSIONS);
    expect(URL_BINARY_EXTENSIONS).toHaveLength(10);
    expect(URL_BINARY_EXTENSIONS).toEqual(RASTER_IMAGE_EXTENSIONS);
    expect(URL_JSON_EXTENSIONS).toEqual(['dsh', 'taz', 'wrk', 'json', 'ipynb']);
});

it('uses the final extension case-insensitively and never opens a tool page from a file name', () => {
    for (const ext of EDITABLE_FILE_EXTENSIONS) {
        expect(kindFromFileName('name.image.' + ext.toUpperCase())).toBe(ext);
    }
    for (const ext of DISPLAY_IMAGE_EXTENSIONS) expect(kindFromFileName('a.' + ext.toUpperCase())).toBe('image');
    for (const name of [
        '', 'sql', 'a.', 'a.sql/', 'a.sql/a', 'a.sql.camera', 'a.term', 'a.new', 'b.py', 'b.avif',
        'file.apng', 'file.tiff', 'x.ipynb', 'a.markdown', '.camera', '.term', '.new', 'a.DBTable',
    ]) expect(kindFromFileName(name)).toBe('unknown');
});

it('distinguishes all six exit reasons and changes session and initial id together', () => {
    expect(new Set(Object.values(SessionExitReason)).size).toBe(6);
    expect(matchesSessionRevision(initial, 1)).toBe(true);
    const next = resetSession(initial);
    expect(matchesSessionRevision(next, 1)).toBe(false);
    expect(matchesSessionRevision(next, 2)).toBe(true);
    expect(next.activeTabId).toBe(allocateTabId(2, 1));
    expect(next.tabById[initial.activeTabId]).toBeUndefined();
});

it('issues independent operation and focus tickets and guards cleanup by exact ticket identity', () => {
    const controller = new LatestRequestController();
    const other = new LatestRequestController();
    const key = ['singletonTab', 'DataViewer'] as const;
    const old = controller.issue(key);
    const focus = controller.issue(['focus', 'main']);
    const side = controller.issue(['focus', 'sidePanel']);
    const now = controller.issue(['singletonTab', 'DataViewer']);
    const foreign = other.issue(key);
    try {
        expect(controller.isCurrent(old)).toBe(false);
        expect(controller.isCurrent({ ...now })).toBe(false);
        expect(controller.isCurrent(foreign)).toBe(false);
        controller.invalidate(['focus', 'main']);
    } finally {
        controller.release(old);
        controller.release(foreign);
    }
    expect(controller.isCurrent(now)).toBe(true);
    expect(controller.isCurrent(focus)).toBe(false);
    expect(controller.isCurrent(side)).toBe(true);
    controller.release(now);
    expect(controller.isCurrent(now)).toBe(false);
    controller.clear();
    expect(controller.isCurrent(side)).toBe(false);
    expect(other.isCurrent(foreign)).toBe(true);
});

it('keeps distinct examples and request scopes separate, including separators in canonical keys', () => {
    const controller = new LatestRequestController();
    const a = controller.issue(['templateFile', 'A/B:"main"']);
    const b = controller.issue(['templateFile', 'B']);
    const fileRequest = controller.issue(['linkedFile', 'B']);
    expect(a.key).toBe(serializeLatestRequestKey(['templateFile', 'A/B:"main"']));
    expect(a.key).not.toBe(b.key);
    expect(fileRequest.key).not.toBe(b.key);
    expect(controller.isCurrent(a)).toBe(true);
    controller.invalidate(['templateFile', 'A/B:"main"']);
    const replacement = controller.issue(['templateFile', 'A/B:"main"']);
    controller.release(a);
    expect(controller.isCurrent(replacement)).toBe(true);
    expect(controller.isCurrent(b)).toBe(true);
});

it('checks only captured owner revisions, including zero and the current dialog instance', () => {
    const full = { ...owner, fileLinkRevision: 0, userEditRevision: 0, externalSyncRevision: 0, dialogInstanceId: 'first' };
    expect(state.activeTabId).not.toBe(owner.ownerTabId);
    expect(matchesOwnerSnapshot(state, full, 'first')).toBe(true);
    expect(matchesOwnerSnapshot(state, full, 'second')).toBe(false);
    expect(matchesOwnerSnapshot(state, full)).toBe(false);
    expect(matchesOwnerSnapshot(state, owner, 'second')).toBe(true);
    for (const override of [
        { ownerTabId: id(9) }, { sessionRevision: 2 }, { remountRevision: 1 },
        { fileLinkRevision: 1 }, { userEditRevision: 1 }, { selectedTableRevision: 0 }, { externalSyncRevision: 1 },
    ]) expect(matchesOwnerSnapshot(state, { ...full, ...override }, 'first')).toBe(false);
    const moved = openTab(initial, createTabRecord(id(2), { ...sql, fileLink: createLinkedFile(file, 1) }));
    expect(matchesOwnerSnapshot(moved, owner)).toBe(true);
    expect(matchesOwnerSnapshot(moved, full, 'first')).toBe(false);
    expect(matchesOwnerSnapshot(closeTab(state, id(2), id(5)), owner)).toBe(false);
    expect(matchesOwnerSnapshot(resetSession(state), owner)).toBe(false);
});

it('requires all four overwrite fields and a linked destination', () => {
    const snapshot = captureOverwriteSnapshot(tab)!;
    expect(canApplyExternalOverwrite(tab, snapshot)).toBe(true);
    expect(canApplyExternalOverwrite(tab, undefined)).toBe(false);
    for (const changed of [
        { tabId: id(7) }, { remountRevision: 1 }, { fileLinkRevision: 1 }, { userEditRevision: 1 },
    ]) expect(canApplyExternalOverwrite(tab, { ...snapshot, ...changed })).toBe(false);
    const draft = createTabRecord(id(2), { ...sql, fileLink: createUnsavedFile('a.sql', 0) });
    expect(captureOverwriteSnapshot(draft)).toBeUndefined();
    expect(canApplyExternalOverwrite(draft, snapshot)).toBe(false);
});

it('invalidates the baseline after a missing write response without replacing the document', () => {
    const uncertain = createUnconfirmedBaseline();
    const next = applyExternalSync(state, id(2), captureOverwriteSnapshot(tab), 'NOT CONFIRMED', uncertain);
    expect(next.tabById[id(2)]).toMatchObject({
        payload: { document: 'A', savedBaseline: uncertain },
        meta: { remountRevision: 0, externalSyncRevision: 0, userEditRevision: 0 },
    });
    expect(next.tabById[id(1)]).toBe(initial.tabById[id(1)]);
});

it('protects new and later-edited matches before choosing a text representative, including the second match', () => {
    const next = openTab(state, createTabRecord(id(3), sql));
    const changed = updateTabDocument(next, owner, { kind: 'sql', document: 'LATE_EDIT' });
    const late = changed.tabById[id(2)]!;
    const unchanged = next.tabById[id(3)]!;
    const approved = new Map([[id(2), captureOverwriteSnapshot(tab)!], [id(3), captureOverwriteSnapshot(unchanged)!]]);
    const newlyOpened = createTabRecord(id(4), sql);
    for (const matches of [[unchanged, late, newlyOpened], [late, newlyOpened, unchanged]]) {
        const plan = planExternalOverwrite(matches, approved, 'NEW');
        expect(plan.get(id(2))).toBe('baselineOnly');
        expect(plan.get(id(4))).toBe('baselineOnly');
        expect(plan.get(id(3))).toBe('syncText');
    }
    const duplicate = planExternalOverwrite([tab, unchanged], approved, 'NEW');
    expect(duplicate.get(id(2))).toBe('syncText');
    expect(duplicate.get(id(3))).toBe('close');
});

const range = { start: '', end: '' };
const analyzer: TazDocument = {
    documentId: 'doc', versionFloor: '2.2.0', panels: [], boardTimeRange: range, boardNumericRange: range,
};

it('closes unchanged binary, image and structured tabs but syncs text unknowns in place', () => {
    const readonly = { fileSource: fileLink, savedBaseline };
    const tabs: TabRecord[] = [
        createTabRecord(id(2), { ...readonly, kind: 'image', extension: 'svg', base64: '' }),
        createTabRecord(id(3), { ...sql, kind: 'dsh', document: { panels: [] } }),
        createTabRecord(id(4), { ...sql, kind: 'wrk', document: [] }),
        createTabRecord(id(5), { ...sql, kind: 'taz', document: analyzer }),
        ...['avif', 'apng', 'tiff'].map((extension, index) =>
            createTabRecord(id(6 + index), { ...readonly, kind: 'unknown', extension, content: null })),
    ];
    for (const item of tabs) {
        const map = new Map([[item.meta.id, captureOverwriteSnapshot(item)!]]);
        const body = item.payload.kind === 'unknown' ? null : '{}';
        expect(planExternalOverwrite([item], map, body).get(item.meta.id)).toBe('close');
        expect(planExternalOverwrite([item], new Map(), body).get(item.meta.id)).toBe('baselineOnly');
    }
    const text = createTabRecord(id(9), { ...readonly, kind: 'unknown', extension: 'py', content: 'old' });
    const snapshot = captureOverwriteSnapshot(text)!;
    expect(planExternalOverwrite([text], new Map([[id(9), snapshot]]), '').get(id(9))).toBe('syncText');
    const next = applyExternalSync(openTab(initial, text), id(9), snapshot, '', createConfirmedBaseline('', 'T', file, 1));
    expect(next.tabById[id(9)]).toMatchObject({ payload: { content: '' }, meta: { remountRevision: 0, externalSyncRevision: 1 } });
});

it('keeps pending Save As destinations linked, detaches changed drafts and closes only approved, unchanged ones', () => {
    const snapshot = captureOverwriteSnapshot(tab);
    const options = { destinationIsSaving: false, sourceIsCurrent: true, confirmed: true };
    expect(saveAsDestinationAction(tab, snapshot, options)).toBe('close');
    expect(saveAsDestinationAction(tab, undefined, options)).toBe('detach');
    const edited = updateTabDocument(state, owner, { kind: 'sql', document: 'late' }).tabById[id(2)]!;
    expect(saveAsDestinationAction(edited, snapshot, options)).toBe('detach');
    for (const override of [{ destinationIsSaving: true }, { sourceIsCurrent: false }, { confirmed: false }]) {
        expect(saveAsDestinationAction(edited, snapshot, { ...options, ...override })).toBe('keepLinked');
    }
});

it('caches only by kind, document and baseline, keeping pending state and UI edits outside the cache', () => {
    const encode = jest.fn((document: TazDocument) => JSON.stringify(document.panels));
    const contentSaved = createTabContentSaved(encode);
    const baseline = createTemplateBaseline('[]');
    const payload = { kind: 'taz', fileLink, document: { ...analyzer }, savedBaseline: baseline } as const;
    const clean = createTabRecord(id(2), payload);
    const changedUi = createTabRecord(id(3), { ...payload, hasUnsavedUiChanges: true });
    expect(contentSaved(clean)).toBe(true);
    expect(contentSaved(changedUi)).toBe(true);
    expect(resolveTabSaveStatus(changedUi, { contentSaved }).isSaved).toBe(false);
    expect(resolveTabSaveStatus(clean, { contentSaved, hasPendingWrite: true }).isSaved).toBe(false);
    expect(resolveTabSaveStatus(clean, { contentSaved, isFileSnapshotCurrent: false }).isSaved).toBe(false);
    expect(resolveTabSaveStatus(clean, { contentSaved }).isSaved).toBe(true);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(contentSaved(createTabRecord(id(6), { ...payload, kind: 'dsh' }))).toBe(false);
    expect(contentSaved(createTabRecord(id(4), { ...payload, document: { ...analyzer, panels: [1] } }))).toBe(false);
    expect(contentSaved(createTabRecord(id(5), { ...payload, savedBaseline: createTemplateBaseline('[]') }))).toBe(true);
    expect(encode).toHaveBeenCalledTimes(3);
    const failed = createTabContentSaved(() => { throw new Error('encode'); });
    expect(failed(clean)).toBe(false);
});

it('compares raw worksheet and dashboard snapshots and ignores document id for encoded TAZ comparisons', () => {
    const sheet = [{ type: 'chat', contents: 'original' }, null];
    const dashboard = { panels: [], variables: [] };
    const encoded = JSON.stringify({ boardTimeRange: range, boardNumericRange: range, panels: [] });
    for (const documentId of ['old', 'new']) {
        expect(isTabContentSaved(createTabRecord(id(2), {
            kind: 'taz', fileLink, document: { ...analyzer, documentId }, savedBaseline: createTemplateBaseline(encoded),
        }))).toBe(true);
    }
    expect(isTabContentSaved(createTabRecord(id(2), {
        kind: 'wrk', fileLink, document: sheet, savedBaseline: createTemplateBaseline(JSON.stringify(sheet)),
    }))).toBe(true);
    expect(isTabContentSaved(createTabRecord(id(2), {
        kind: 'dsh', fileLink, document: dashboard, savedBaseline: createTemplateBaseline(JSON.stringify({ panels: [] })),
    }))).toBe(false);
    expect(isTabContentSaved(createTabRecord(id(2), {
        kind: 'dsh', fileLink, document: dashboard, savedBaseline: createTemplateBaseline(JSON.stringify(dashboard)),
    }))).toBe(true);
    expect(isTabContentSaved(createTabRecord(id(2), { ...sql, savedBaseline: createNoBaseline() }))).toBe(false);
});

it('keys page comparisons by page reference and kind, independently of metadata', () => {
    const read = jest.fn(() => false);
    const page = { mode: 'detail', id: 0, name: 'x', get isDirty() { return read(); } } as const;
    const saved = createTabContentSaved();
    for (const seq of [2, 3]) expect(saved(createTabRecord(id(seq), { kind: 'timer', page }))).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(saved(createTabRecord(id(4), { kind: 'subscriber', page }))).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    expect(saved(createTabRecord(id(5), { kind: 'subscriber', page: { ...page, isDirty: true } }))).toBe(false);
});

it('preserves all four saved and unconfirmed combinations on both lists', () => {
    const uncertain = createUnconfirmedBaseline();
    const png = createTabRecord(id(3), {
        kind: 'image', extension: 'png', base64: 'a', fileSource: fileLink, savedBaseline: uncertain,
    });
    const pending = createTabRecord(id(2), { ...sql, savedBaseline: uncertain });
    const draft = createTabRecord(id(2), { ...sql, document: 'B' });
    const examples: [TabRecord, boolean, boolean][] = [
        [tab, true, false], [draft, false, false], [png, true, true], [pending, false, true],
    ];
    for (const [item, isSaved, isUnconfirmed] of examples) {
        for (const surface of ['tabBar', 'openEditors'] as const) {
            expect(resolveTabListItemView(item, id(2), surface)).toMatchObject({ isSaved, isUnconfirmed });
        }
    }
    expect(resolveTabSaveStatus(draft, { isUnconfirmed: true })).toEqual({ isSaved: false, isUnconfirmed: true });
});
