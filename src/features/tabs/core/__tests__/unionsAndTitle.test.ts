import {
    allocateTabId, createConfirmedBaseline, createI18nTitle, createLinkedFile, createManagementDetail,
    createNoBaseline, createPlainTitle, createTabRecord, createTemplateBaseline, createTemplateSource,
    createUnconfirmedBaseline, createUnlinkedSource, createUnsavedFile, formatTabTitleForDisplay,
    isConfirmedBaseline, isI18nTitle, isLinkedFile, isNoBaseline, isPlainTitle, isTabContentSaved,
    isTemplateBaseline, isTemplateSource, isUnconfirmedBaseline, isUnlinkedSource, isUnsavedFile,
    resolveTabListItemView, resolveTabTitle, TAB_TITLE_MESSAGES,
} from '..';
import type { FileLink, ReadonlyFileSource, SavedBaseline, TabPayload, TabTitle } from '..';

const id = allocateTabId(5, 1);
const file = { path: '/work/', name: 'create.sql' };
const template = { canonicalKey: 'ref/a', origin: 'reference' } as const;
const shell = { id: '1', label: 'New', icon: 'bash' };
const savedBaseline = createNoBaseline();

it('constructs and narrows editable links and read-only sources, sharing the linked variant', () => {
    const linked = createLinkedFile(file, 3);
    const links: FileLink[] = [linked, createUnsavedFile('demo', 4, template)];
    expect(links.filter(isLinkedFile).map(link => link.file)).toEqual([file]);
    expect(links.filter(isUnsavedFile).map(link => link.template)).toEqual([template]);
    expect(links.map(link => link.fileLinkRevision)).toEqual([3, 4]);
    const sources: ReadonlyFileSource[] = [linked, createTemplateSource(template, 'A'), createUnlinkedSource('B')];
    expect(sources.filter(isLinkedFile)).toEqual([linked]);
    expect(sources.filter(isTemplateSource).map(source => source.template.origin)).toEqual(['reference']);
    expect(sources.filter(isUnlinkedSource).map(source => source.displayName)).toEqual(['B']);
});

it('preserves the confirmed observation and distinguishes all baseline states', () => {
    const baselines: SavedBaseline<string>[] = [
        savedBaseline, createTemplateBaseline(''), createConfirmedBaseline('V', 'token', file, 0), createUnconfirmedBaseline(),
    ];
    expect(baselines.filter(isNoBaseline)).toEqual([{ status: 'none' }]);
    expect(baselines.filter(isTemplateBaseline).map(b => b.value)).toEqual(['']);
    expect(baselines.filter(isConfirmedBaseline)).toEqual([
        { status: 'confirmed', value: 'V', token: 'token', observedAt: 0, fileRef: file },
    ]);
    expect(baselines.filter(isUnconfirmedBaseline)).toEqual([{ status: 'unconfirmed' }]);
});

it('narrows plain and keyed titles and keeps argument-free messages free of values', () => {
    const titles: TabTitle[] = [
        createPlainTitle('tabs.timer.create'),
        createI18nTitle('tabs.timer.create'),
        createI18nTitle('tabs.timer.detail', { name: 'New' }),
    ];
    expect(titles.filter(isPlainTitle).map(title => title.text)).toEqual(['tabs.timer.create']);
    expect(titles.filter(isI18nTitle)).toEqual([
        { kind: 'i18nKey', key: 'tabs.timer.create' },
        { kind: 'i18nKey', key: 'tabs.timer.detail', values: { name: 'New' } },
    ]);
    expect(Object.keys(TAB_TITLE_MESSAGES)).toHaveLength(34);
    for (const key of Object.keys(TAB_TITLE_MESSAGES)) expect(key).toMatch(/^\w+\.\w+\.\w+$/);
});

const named = createManagementDetail({ id: 0, name: 'create' });
const titleExamples: [TabPayload, string, string?][] = [
    [{ kind: 'new' }, 'new'],
    [{ kind: 'home', page: {} }, 'Home'],
    [{ kind: 'library', page: {} }, 'My workspace'],
    [{ kind: 'history', page: {} }, 'Query history'],
    [{ kind: 'catalog', page: {} }, 'Data explorer'],
    [{ kind: 'stages', page: {} }, 'Stages'],
    [{ kind: 'import', page: {} }, 'Import data'],
    [{ kind: 'loads', page: {} }, 'Load history'],
    [{ kind: 'studio', page: {} }, 'Analysis studio'],
    [{ kind: 'system', page: {} }, 'System status'],
    [{ kind: 'collect', page: {} }, 'Collection health'],
    [{ kind: 'timer', page: { mode: 'create' } }, 'TIMER: create'],
    [{ kind: 'timer', page: named }, 'TIMER: create', 'create'],
    [{ kind: 'bridge', page: { mode: 'create' } }, 'BRIDGE: create'],
    [{ kind: 'bridge', page: createManagementDetail({ name: 'New' }) }, 'BRIDGE: New', 'New'],
    [{ kind: 'subscriber', page: { mode: 'create' } }, 'SUBR: create'],
    [{ kind: 'subscriber', page: named }, 'SUBR: create', 'create'],
    [{ kind: 'key', page: { mode: 'create' } }, 'CERT: create'],
    [{ kind: 'key', page: named }, 'CERT: create', 'create'],
    [{ kind: 'token', page: { mode: 'create' } }, 'TOKEN: create'],
    [{ kind: 'token', page: named }, 'TOKEN: create', 'create'],
    [{ kind: 'shell-manage', page: { mode: 'create' } }, 'SHELL: create'],
    [{ kind: 'shell-manage', page: createManagementDetail({ shell }) }, 'SHELL: New', 'New'],
    [{ kind: 'ssh-key', page: {} }, 'SSH KEYS'],
    [{ kind: 'language', page: {} }, 'Language'],
    [{ kind: 'backupdb', page: { mode: 'VIEW', path: '/backup' } }, 'DATABASE: backup'],
    [{ kind: 'DBTable', page: { curUserNm: 'user', tableInfo: [0, 'db', 'SYS', 'T'] } }, 'TABLE: T', 'T'],
    [{ kind: 'DataViewer', page: { tableName: 'T', selectedTableRevision: 0 } }, 'DATA: T', 'T'],
    [{ kind: 'appStore', page: { app: { name: 'pkg' }, status: 'BROKEN' } }, 'PKG: pkg', 'pkg'],
    [{ kind: 'appView', page: { appName: 'app' } }, 'APP: app', 'app'],
    [{ kind: 'camera', page: { mode: 'create', alias: 's', cameraId: '' } }, 'CAMERA: New'],
    [{ kind: 'camera', page: { mode: 'edit', alias: 's', cameraId: 'New' } }, 'CAMERA: New', 'New'],
    [{ kind: 'event', page: { alias: 'a' } }, 'EVENT: a', 'a'],
    [{ kind: 'blackboxsvr', page: { alias: 'a' } }, 'BLACKBOX SERVER'],
];

it('uses all message keys with identical flat titles on both surfaces', () => {
    const seen = new Set<string>();
    for (const [payload, expected, parameter] of titleExamples) {
        const tab = createTabRecord(id, payload);
        const title = resolveTabTitle(tab);
        if (!isI18nTitle(title)) throw new Error(payload.kind);
        const bar = resolveTabListItemView(tab, id, 'tabBar');
        expect(bar).toEqual(resolveTabListItemView(tab, id, 'openEditors'));
        expect(bar).toEqual({
            titleKind: 'i18nKey', titleKey: title.key, titleText: undefined, titleParam: parameter,
            iconKey: payload.kind, isActive: true, isSaved: isTabContentSaved(tab), isUnconfirmed: false,
        });
        expect(formatTabTitleForDisplay(title)).toBe(expected);
        expect(formatTabTitleForDisplay(bar)).toBe(expected);
        if ('page' in payload && 'mode' in payload.page && payload.page.mode === 'detail') {
            expect(title.key).toMatch(/\.detail$/);
        }
        seen.add(title.key);
    }
    expect([...seen].sort()).toEqual(Object.keys(TAB_TITLE_MESSAGES).sort());
});

it.each(['readonly', 'edit', 'create'] as const)('retains camera identity after a failed %s fetch', mode => {
    const tab = createTabRecord(id, { kind: 'camera', page: { alias: 'a', cameraId: 'New', mode } });
    expect(resolveTabTitle(tab)).toEqual(mode === 'create'
        ? createI18nTitle('tabs.camera.create')
        : createI18nTitle('tabs.camera.detail', { cameraId: 'New' }));
    expect(tab.payload.page.alias).toBe('a');
});

it('uses the opening shell label and changes only the icon on the open editors surface', () => {
    const tab = createTabRecord(id, { kind: 'term', shell });
    const bar = resolveTabListItemView(tab, id, 'tabBar');
    const list = resolveTabListItemView(tab, id, 'openEditors');
    expect(bar).toMatchObject({ titleKind: 'plainText', titleText: 'New', iconKey: 'bash' });
    expect(list).toEqual({ ...bar, iconKey: 'term' });
});

it.each(['png', 'svg'] as const)('두 목록에서 %s 이미지의 확장자를 아이콘으로 쓴다', extension => {
    const tab = createTabRecord(id, {
        kind: 'image', extension, fileSource: createUnlinkedSource('preview'), base64: '', savedBaseline,
    });
    expect(resolveTabListItemView(tab, id, 'tabBar').iconKey).toBe(extension);
    expect(resolveTabListItemView(tab, id, 'openEditors').iconKey).toBe(extension);
});

it('keeps file names, paths, template keys and suggested names out of translation', () => {
    const linked = createLinkedFile(file, 1);
    const payloads: [TabPayload, string][] = [
        [{ kind: 'sql', fileLink: linked, document: '', savedBaseline }, file.name],
        [{ kind: 'wrk', fileLink: createUnsavedFile('tabs.new.title', 1, template), document: [], savedBaseline }, 'tabs.new.title'],
        [{ kind: 'image', fileSource: createTemplateSource(template, 'New'), extension: 'ico', base64: '', savedBaseline }, 'New'],
        [{ kind: 'unknown', fileSource: createUnlinkedSource('create'), extension: '', content: '', savedBaseline }, 'create'],
    ];
    for (const [payload, name] of payloads) {
        const tab = createTabRecord(id, payload);
        expect(resolveTabTitle(tab)).toEqual(createPlainTitle(name));
        expect(resolveTabListItemView(tab, allocateTabId(5, 2), 'tabBar').isActive).toBe(false);
    }
    expect(linked.file).toEqual({ path: '/work/', name: 'create.sql' });
    expect(template.canonicalKey).toBe('ref/a');
});

it('keeps the same saved marker for sidebar and automatic subscriber selection, then tracks edits', () => {
    for (const page of [named, createManagementDetail({ id: 0, name: 'create' })]) {
        const clean = createTabRecord(id, { kind: 'subscriber', page });
        const dirty = createTabRecord(id, { kind: 'subscriber', page: { ...page, isDirty: true } });
        for (const surface of ['tabBar', 'openEditors'] as const) {
            expect(resolveTabListItemView(clean, id, surface).isSaved).toBe(true);
            expect(resolveTabListItemView(dirty, id, surface).isSaved).toBe(false);
        }
    }
});
