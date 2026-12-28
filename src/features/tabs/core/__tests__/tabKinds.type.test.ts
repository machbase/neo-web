import {
    allocateTabId, createI18nTitle, createNoBaseline, createTabRecord, createUnlinkedSource,
    createUnsavedFile, dispatchTabKind, LatestRequestController, TAB_KIND_RULES,
} from '..';
import type { PayloadByKind, TabId, TabKind, TabRecord, TazDocument } from '..';

const id = allocateTabId(1, 1);
const shell = { id: 'SHELL', label: 'Shell', icon: 'console' };
const savedBaseline = createNoBaseline();
const text = { fileLink: createUnsavedFile('x', 0), document: 'hello', savedBaseline };
const fileSource = createUnlinkedSource('file');
const range = { start: '', end: '' };
const analyzer: TazDocument = {
    documentId: 'document', versionFloor: '2.1.0', panels: [], boardTimeRange: range, boardNumericRange: range,
};
const detail = { mode: 'detail', id: 0, name: 'create', isDirty: false } as const;

// Each literal is checked against its own key, even when the shape is shared.
const examples = {
    new: { kind: 'new' },
    term: { kind: 'term', shell },
    sql: { kind: 'sql', ...text },
    tql: { kind: 'tql', ...text },
    json: { kind: 'json', ...text },
    csv: { kind: 'csv', ...text },
    md: { kind: 'md', ...text },
    txt: { kind: 'txt', ...text },
    html: { kind: 'html', ...text },
    css: { kind: 'css', ...text },
    js: { kind: 'js', ...text },
    wrk: { kind: 'wrk', ...text, document: [{ type: 'mrk' }] },
    dsh: { kind: 'dsh', ...text, document: { panels: [] } },
    taz: { kind: 'taz', ...text, document: analyzer },
    image: { kind: 'image', fileSource, extension: 'png', base64: '', savedBaseline },
    unknown: { kind: 'unknown', fileSource, extension: 'py', content: 12, savedBaseline },
    timer: { kind: 'timer', page: detail },
    bridge: { kind: 'bridge', page: { mode: 'detail', name: 'b', isDirty: false } },
    subscriber: { kind: 'subscriber', page: detail },
    token: { kind: 'token', page: detail },
    key: { kind: 'key', page: detail },
    'shell-manage': { kind: 'shell-manage', page: { mode: 'detail', shell, isDirty: false } },
    'ssh-key': { kind: 'ssh-key', page: {} },
    language: { kind: 'language', page: {} },
    backupdb: { kind: 'backupdb', page: { mode: 'CREATE', path: '' } },
    appStore: { kind: 'appStore', page: { app: { name: 'app' }, status: 'EXACT' } },
    appView: { kind: 'appView', page: { appName: 'app' } },
    DBTable: { kind: 'DBTable', page: { curUserNm: 'SYS', tableInfo: [0, 1, 'SYS', 'LOG'] } },
    DataViewer: { kind: 'DataViewer', page: { tableName: 'LOG', selectedTableRevision: 0 } },
    camera: { kind: 'camera', page: { mode: 'readonly', cameraId: 'A', alias: 'server' } },
    event: { kind: 'event', page: { alias: 'server' } },
    blackboxsvr: { kind: 'blackboxsvr', page: { alias: 'server' } },
    home: { kind: 'home', page: {} },
    library: { kind: 'library', page: {} },
    history: { kind: 'history', page: {} },
    catalog: { kind: 'catalog', page: {} },
    stages: { kind: 'stages', page: {} },
    import: { kind: 'import', page: {} },
    loads: { kind: 'loads', page: {} },
    studio: { kind: 'studio', page: {} },
    system: { kind: 'system', page: {} },
    collect: { kind: 'collect', page: {} },
} satisfies PayloadByKind;

const handlers = {
    new: tab => tab.payload.kind,
    term: tab => tab.payload.kind,
    sql: tab => tab.payload.kind,
    tql: tab => tab.payload.kind,
    json: tab => tab.payload.kind,
    csv: tab => tab.payload.kind,
    md: tab => tab.payload.kind,
    txt: tab => tab.payload.kind,
    html: tab => tab.payload.kind,
    css: tab => tab.payload.kind,
    js: tab => tab.payload.kind,
    wrk: tab => tab.payload.kind,
    dsh: tab => tab.payload.kind,
    taz: tab => tab.payload.kind,
    image: tab => tab.payload.kind,
    unknown: tab => tab.payload.kind,
    timer: tab => tab.payload.kind,
    bridge: tab => tab.payload.kind,
    subscriber: tab => tab.payload.kind,
    token: tab => tab.payload.kind,
    key: tab => tab.payload.kind,
    'shell-manage': tab => tab.payload.kind,
    'ssh-key': tab => tab.payload.kind,
    language: tab => tab.payload.kind,
    backupdb: tab => tab.payload.kind,
    appStore: tab => tab.payload.kind,
    appView: tab => tab.payload.kind,
    DBTable: tab => tab.payload.kind,
    DataViewer: tab => tab.payload.kind,
    camera: tab => tab.payload.kind,
    event: tab => tab.payload.kind,
    blackboxsvr: tab => tab.payload.kind,
    home: tab => tab.payload.kind,
    library: tab => tab.payload.kind,
    history: tab => tab.payload.kind,
    catalog: tab => tab.payload.kind,
    stages: tab => tab.payload.kind,
    import: tab => tab.payload.kind,
    loads: tab => tab.payload.kind,
    studio: tab => tab.payload.kind,
    system: tab => tab.payload.kind,
    collect: tab => tab.payload.kind,
} satisfies { [K in TabKind]: (tab: TabRecord<K>) => K };

const cases = Object.values(examples);

it.each(cases)('accepts $kind and its matching rule', payload => {
    const tab = createTabRecord(id, payload);
    expect(TAB_KIND_RULES[tab.payload.kind].kind).toBe(payload.kind);
});

it.each(cases)('dispatches $kind to a handler with a narrowed return type', payload => {
    const tab = createTabRecord(id, payload);
    const kind: TabKind = dispatchTabKind(tab, handlers);
    expect(kind).toBe(payload.kind);
});

it('has exactly the 42 declared rules and infers the selected result type', () => {
    expect(cases).toHaveLength(42);
    expect(Object.keys(TAB_KIND_RULES).sort()).toEqual(Object.keys(examples).sort());
    const sql: 'sql' = dispatchTabKind(createTabRecord(id, examples.sql), handlers);
    expect(sql).toBe('sql');
});

// TypeScript checks these expressions without executing invalid calls in Jest.
function invalidExamples() {
    const check = <K extends TabKind>(kind: K, payload: PayloadByKind[NoInfer<K>]) => payload.kind === kind;

    // 32 malformed payloads.
    // @ts-expect-error invalid new payload
    check('new', { kind: 'new', page: {} });
    // @ts-expect-error invalid term payload
    check('term', { kind: 'term', shell: { id: 'term', icon: 'shell' } });
    // @ts-expect-error invalid sql payload
    check('sql', { kind: 'sql', ...text, document: [] });
    // @ts-expect-error invalid tql payload
    check('tql', { kind: 'tql', ...text, document: [] });
    // @ts-expect-error invalid json payload
    check('json', { kind: 'json', ...text, document: [] });
    // @ts-expect-error invalid csv payload
    check('csv', { kind: 'csv', ...text, document: [] });
    // @ts-expect-error invalid md payload
    check('md', { kind: 'md', ...text, document: [] });
    // @ts-expect-error invalid txt payload
    check('txt', { kind: 'txt', ...text, document: [] });
    // @ts-expect-error invalid html payload
    check('html', { kind: 'html', ...text, document: [] });
    // @ts-expect-error invalid css payload
    check('css', { kind: 'css', ...text, document: [] });
    // @ts-expect-error invalid js payload
    check('js', { kind: 'js', ...text, document: [] });
    // @ts-expect-error invalid wrk payload
    check('wrk', { kind: 'wrk', ...text, document: '{}' });
    // @ts-expect-error invalid dsh payload
    check('dsh', { kind: 'dsh', ...text, document: { panels: false } });
    // @ts-expect-error invalid taz payload
    check('taz', { kind: 'taz', ...text, document: { ...analyzer, versionFloor: '1.0.0' } });
    // @ts-expect-error invalid image payload
    check('image', { kind: 'image', fileSource, extension: 'avif', base64: '', savedBaseline });
    // @ts-expect-error invalid unknown payload
    check('unknown', { kind: 'unknown', fileSource, extension: 'py', base64: '', savedBaseline });
    // @ts-expect-error invalid timer payload
    check('timer', { kind: 'timer', page: { mode: 'detail', name: 'x', isDirty: false } });
    // @ts-expect-error invalid bridge payload
    check('bridge', { kind: 'bridge', page: { mode: 'detail', name: 'x' } });
    // @ts-expect-error invalid subscriber payload
    check('subscriber', { kind: 'subscriber', page: { mode: 'detail', id: 1, name: 'x' } });
    // @ts-expect-error invalid token payload
    check('token', { kind: 'token', page: { ...detail, mode: 'edit' } });
    // @ts-expect-error invalid key payload
    check('key', { kind: 'key', page: { ...detail, id: 'zero' } });
    // @ts-expect-error invalid shell-manage payload
    check('shell-manage', { kind: 'shell-manage', page: { mode: 'detail', name: 'x', isDirty: false } });
    // @ts-expect-error the language page does not store a draft
    check('language', { kind: 'language', page: { draft: 'ko' } });
    // @ts-expect-error invalid ssh-key payload
    check('ssh-key', { kind: 'ssh-key', page: { key: 2 } });
    // @ts-expect-error invalid backupdb payload
    check('backupdb', { kind: 'backupdb', page: { mode: 'detail', path: 'x' } });
    // @ts-expect-error invalid appStore payload
    check('appStore', { kind: 'appStore', page: { app: { name: 'x' }, status: 'RUNNING' } });
    // @ts-expect-error invalid appView payload
    check('appView', { kind: 'appView', page: { name: 'x' } });
    // @ts-expect-error invalid DBTable payload
    check('DBTable', { kind: 'DBTable', page: { curUserNm: 'SYS', tableInfo: [0, 1, 'SYS'] } });
    // @ts-expect-error invalid DataViewer payload
    check('DataViewer', { kind: 'DataViewer', page: { tableName: 'LOG' } });
    // @ts-expect-error invalid camera payload
    check('camera', { kind: 'camera', page: { mode: 'detail', cameraId: 'A', alias: 'server' } });
    // @ts-expect-error invalid event payload
    check('event', { kind: 'event', page: { alias: 1 } });
    // @ts-expect-error invalid blackboxsvr payload
    check('blackboxsvr', { kind: 'blackboxsvr', page: { ip: '127.0.0.1' } });

    // 32 cross-kind calls, including pairs with identical field shapes.
    // @ts-expect-error new handler cannot receive term
    handlers['new'](createTabRecord(id, examples['term']));
    // @ts-expect-error term handler cannot receive sql
    handlers['term'](createTabRecord(id, examples['sql']));
    // @ts-expect-error sql handler cannot receive tql
    handlers['sql'](createTabRecord(id, examples['tql']));
    // @ts-expect-error tql handler cannot receive json
    handlers['tql'](createTabRecord(id, examples['json']));
    // @ts-expect-error json handler cannot receive csv
    handlers['json'](createTabRecord(id, examples['csv']));
    // @ts-expect-error csv handler cannot receive md
    handlers['csv'](createTabRecord(id, examples['md']));
    // @ts-expect-error md handler cannot receive txt
    handlers['md'](createTabRecord(id, examples['txt']));
    // @ts-expect-error txt handler cannot receive html
    handlers['txt'](createTabRecord(id, examples['html']));
    // @ts-expect-error html handler cannot receive css
    handlers['html'](createTabRecord(id, examples['css']));
    // @ts-expect-error css handler cannot receive js
    handlers['css'](createTabRecord(id, examples['js']));
    // @ts-expect-error js handler cannot receive wrk
    handlers['js'](createTabRecord(id, examples['wrk']));
    // @ts-expect-error wrk handler cannot receive dsh
    handlers['wrk'](createTabRecord(id, examples['dsh']));
    // @ts-expect-error dsh handler cannot receive taz
    handlers['dsh'](createTabRecord(id, examples['taz']));
    // @ts-expect-error taz handler cannot receive image
    handlers['taz'](createTabRecord(id, examples['image']));
    // @ts-expect-error image handler cannot receive unknown
    handlers['image'](createTabRecord(id, examples['unknown']));
    // @ts-expect-error unknown handler cannot receive timer
    handlers['unknown'](createTabRecord(id, examples['timer']));
    // @ts-expect-error timer handler cannot receive bridge
    handlers['timer'](createTabRecord(id, examples['bridge']));
    // @ts-expect-error bridge handler cannot receive subscriber
    handlers['bridge'](createTabRecord(id, examples['subscriber']));
    // @ts-expect-error subscriber handler cannot receive token
    handlers['subscriber'](createTabRecord(id, examples['token']));
    // @ts-expect-error token handler cannot receive key
    handlers['token'](createTabRecord(id, examples['key']));
    // @ts-expect-error key handler cannot receive shell-manage
    handlers['key'](createTabRecord(id, examples['shell-manage']));
    // @ts-expect-error shell-manage handler cannot receive ssh-key
    handlers['shell-manage'](createTabRecord(id, examples['ssh-key']));
    // @ts-expect-error language and ssh-key share a page shape but have distinct kinds
    handlers.language(createTabRecord(id, examples['ssh-key']));
    // @ts-expect-error ssh-key handler cannot receive backupdb
    handlers['ssh-key'](createTabRecord(id, examples['backupdb']));
    // @ts-expect-error backupdb handler cannot receive appStore
    handlers['backupdb'](createTabRecord(id, examples['appStore']));
    // @ts-expect-error appStore handler cannot receive appView
    handlers['appStore'](createTabRecord(id, examples['appView']));
    // @ts-expect-error appView handler cannot receive DBTable
    handlers['appView'](createTabRecord(id, examples['DBTable']));
    // @ts-expect-error DBTable handler cannot receive DataViewer
    handlers['DBTable'](createTabRecord(id, examples['DataViewer']));
    // @ts-expect-error DataViewer handler cannot receive camera
    handlers['DataViewer'](createTabRecord(id, examples['camera']));
    // @ts-expect-error camera handler cannot receive event
    handlers['camera'](createTabRecord(id, examples['event']));
    // @ts-expect-error event handler cannot receive blackboxsvr
    handlers['event'](createTabRecord(id, examples['blackboxsvr']));
    // @ts-expect-error blackboxsvr handler cannot receive new
    handlers['blackboxsvr'](createTabRecord(id, examples['new']));

    // 6 invalid identifiers, request scopes, or title arguments.
    // @ts-expect-error ids are branded
    const invalidId: TabId = 's1-t1';
    void invalidId;
    // @ts-expect-error SQL templates may open concurrently
    new LatestRequestController().issue(['singletonTab', 'sql']);
    // @ts-expect-error title values accept only the declared parameter
    createI18nTitle('tabs.timer.detail', { name: 'x', extra: 'bad' });
    // @ts-expect-error no-argument key
    createI18nTitle('tabs.new.title', {});
    // @ts-expect-error missing title parameter
    createI18nTitle('tabs.timer.detail');
    // @ts-expect-error wrong title parameter
    createI18nTitle('tabs.camera.detail', { name: 'id' });

    // A new kind must update both registries.
    type ExtendedKind = TabKind | 'next';
    // @ts-expect-error the rule for the next kind is missing
    const extendedRules: Record<ExtendedKind, unknown> = TAB_KIND_RULES;
    void extendedRules;
    type ExtendedHandlers = typeof handlers & { next: () => 'next' };
    // @ts-expect-error dispatch still needs a handler for the next kind
    dispatchTabKind<'sql', ExtendedHandlers>(createTabRecord(id, examples.sql), handlers);
}
void invalidExamples;
