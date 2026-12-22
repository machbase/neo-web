import { applyBoardSaveResult, getBoardSaveData } from '@/utils/boardSaveResult';
import i18n from '@/i18n';
import { OPENABLE_EXTENSIONS, OPEN_FILE_ACCEPT, localizeOpenFileError, parseOpenedFile, validateBoardContent } from './openFileContent';
import { loadTazBoard } from '@/components/tagAnalyzer/persistence/tazDocumentService';
import { LOCAL_UPLOAD_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';

jest.mock('@/components/tagAnalyzer/persistence/tazDocumentService', () => ({
    loadTazBoard: jest.fn(),
}));

describe('parseOpenedFile', () => {
    beforeEach(() => jest.clearAllMocks());

    it.each(['dsh', 'taz', 'wrk'])('rejects broken JSON for .%s without throwing', (aExt) => {
        let sOut: any;
        expect(() => {
            sOut = parseOpenedFile(aExt, '{not json', `x.${aExt}`, 'id1');
        }).not.toThrow();
        expect(sOut.ok).toBe(false);
        expect(sOut.code).toBe('invalid-json');
        expect(sOut.detail).toEqual(expect.any(String));
        expect(sOut.error).toBe(`Invalid file: ${sOut.detail}`);
    });

    it('rejects {} as .dsh (no dashboard key)', () => {
        expect(parseOpenedFile('dsh', '{}', 'x.dsh', 'id1').ok).toBe(false);
    });

    it('distinguishes damaged panels from a missing dashboard', () => {
        const result = parseOpenedFile('dsh', '{"dashboard":{"panels":{}}}', 'broken.DSH', 'tab');
        if (result.ok) throw new Error('expected a damaged dashboard');
        expect(result.code).toBe('dashboard-shape');
        expect(localizeOpenFileError(result, i18n.getFixedT('en'))).toBe('Not a dashboard file: "panels" is not a list.');
    });

    it('rejects a .wrk without a data array', () => {
        expect(parseOpenedFile('wrk', '{}', 'x.wrk', 'id1').ok).toBe(false);
        expect(parseOpenedFile('wrk', '{"data":{}}', 'x.wrk', 'id1').ok).toBe(false);
    });

    it('opens a valid .dsh as a whole-tab replacement named after the file, path ""', () => {
        const sOut = parseOpenedFile('dsh', JSON.stringify({ name: 'old', path: '/srv/', code: 'old', savedCode: false, dashboard: { panels: [] } }), 'board.dsh', 'id1');
        expect(sOut.ok).toBe(true);
        if (!sOut.ok || sOut.mode !== 'replace') throw new Error('expected replace');
        expect(sOut.board.name).toBe('board.dsh');
        expect(sOut.board.path).toBe('');
        expect(sOut.board.type).toBe('dsh');
        expect(sOut.board.code).toBeUndefined();
        expect(sOut.board.savedCode).toBe(JSON.stringify({ panels: [] }));
        // the content is kept; the File Explorer's repair adds the missing defaults (#1547)
        expect(sOut.board.dashboard).toMatchObject({ panels: [] });
    });

    it('repairs a .dsh saved without a board timeRange instead of opening it raw (#1547)', () => {
        const sOut = parseOpenedFile('dsh', JSON.stringify({ dashboard: { panels: [] } }), 'b.dsh', 'id1');
        if (!sOut.ok || sOut.mode !== 'replace') throw new Error('expected a replace result');
        expect(sOut.board.dashboard.timeRange).toEqual({ start: 'now-3h', end: 'now', refresh: 'Off' });
    });

    it('a dsh replacement carries no leftover code from a previous sql tab', () => {
        const sOut = parseOpenedFile('dsh', JSON.stringify({ dashboard: { panels: [] } }), 'b.dsh', 'id1');
        if (!sOut.ok || sOut.mode !== 'replace') throw new Error('expected replace');
        const sPrevTab = { id: 'id1', type: 'sql', name: 'q.sql', code: 'SELECT 1', sheet: [] };
        // newBoard/index.tsx replaces the tab object: { ...board, id }
        const sNewTab: any = { ...sOut.board, id: sPrevTab.id };
        expect(sNewTab.code).toBeUndefined();
        expect(sNewTab.type).toBe('dsh');
    });

    it('new tab: opening dsh/taz over a sql/wrk tab fully replaces it (no code/sheet/savedCode left behind)', () => {
        const sPrevTabs = [
            { id: 'id1', type: 'sql', name: 'q.sql', path: '/srv/', code: 'SELECT 1', savedCode: 'SELECT 1' },
            { id: 'id1', type: 'wrk', name: 'w.wrk', path: '/srv/', sheet: [{ id: 's' }], savedCode: '[]' },
        ];
        (loadTazBoard as jest.Mock).mockReturnValue({ id: 'id1', type: 'taz', name: 't.taz', path: '', panels: [] });
        for (const sPrev of sPrevTabs) {
            for (const [sExt, sText] of [
                ['dsh', JSON.stringify({ dashboard: { panels: [] } })],
                ['taz', JSON.stringify({ panels: [] })],
            ]) {
                const sOut = parseOpenedFile(sExt, sText, `n.${sExt}`, sPrev.id);
                if (!sOut.ok || sOut.mode !== 'replace') throw new Error('expected replace for ' + sExt);
                // mirrors newBoard/index.tsx uploadFile: sBoardList.map(tab => tab.id === sel ? { ...board, id } : tab)
                const sNewTab: any = [sPrev].map((aItem: any) => (aItem.id === 'id1' ? { ...sOut.board, id: aItem.id } : aItem))[0];
                expect(sNewTab.type).toBe(sExt);
                expect(sNewTab.path).toBe('');
                expect(sNewTab.code).toBeUndefined();
                expect(sNewTab.sheet).toBeUndefined();
                expect(sNewTab.savedCode).toBe(sExt === 'dsh' ? JSON.stringify({ panels: [] }) : undefined);
            }
        }
    });

    it('delegates .taz to loadTazBoard with path ""', () => {
        (loadTazBoard as jest.Mock).mockReturnValue({ id: 'id1', type: 'taz', name: 't.taz', path: '' });
        const sOut = parseOpenedFile('taz', JSON.stringify({ version: 'x', panels: [] }), 't.taz', 'id1');
        expect(loadTazBoard).toHaveBeenCalledWith({ version: 'x', panels: [] }, 'id1', 't.taz', '');
        expect(sOut.ok).toBe(true);
    });

    it('turns a loadTazBoard throw into ok:false', () => {
        (loadTazBoard as jest.Mock).mockImplementation(() => {
            throw new Error('unsupported taz');
        });
        expect(parseOpenedFile('taz', '{}', 't.taz', 'id1')).toEqual({ ok: false, error: 'unsupported taz' });
    });

    it('classifies only a non-Error TAZ failure as a generic load error', () => {
        jest.mocked(loadTazBoard).mockImplementationOnce(() => { throw null; });
        expect(parseOpenedFile('taz', '{}', 'x.taz', 'id')).toMatchObject({ ok: false, code: 'load-taz' });
    });

    it('keeps worksheet cells and their original order when IDs repeat or a cell is damaged', () => {
        const data = [{ id: '03', type: 'chat' }, null, { id: '03', type: 'sql', contents: 'SELECT 1' }];
        const opened = parseOpenedFile('wrk', JSON.stringify({ data }), 'items.WRK', 'id');
        expect(opened).toMatchObject({ ok: true, mode: 'merge', fields: { name: 'items.WRK', sheet: data } });
    });

    it('merges a valid .wrk sheet', () => {
        const sOut = parseOpenedFile('wrk', JSON.stringify({ data: [{ type: 'mrk' }] }), 'w.wrk', 'id1');
        expect(sOut).toEqual({ ok: true, mode: 'merge', fields: { name: 'w.wrk', sheet: [{ type: 'mrk' }], type: 'wrk' } });
    });

    it.each(['sql', 'tql', 'json', 'csv', 'md', 'txt'])('passes .%s text through untouched', (aExt) => {
        expect(parseOpenedFile(aExt, 'not { json', `f.${aExt}`, 'id1')).toEqual({ ok: true, mode: 'merge', fields: { name: `f.${aExt}`, code: 'not { json', type: aExt } });
    });
});

describe('validateBoardContent', () => {
    it('dsh needs an object dashboard', () => {
        expect(validateBoardContent('dsh', { dashboard: {} })).toBeNull();
        expect(validateBoardContent('dsh', {})).not.toBeNull();
        expect(validateBoardContent('dsh', { dashboard: [] })).not.toBeNull();
    });
    it('wrk needs a data array', () => {
        expect(validateBoardContent('wrk', { data: [] })).toBeNull();
        expect(validateBoardContent('wrk', {})).not.toBeNull();
    });
});

describe('OPEN_FILE_ACCEPT', () => {
    it('uses the local upload order for both the picker and the parser', () => {
        expect(OPEN_FILE_ACCEPT).toBe(LOCAL_UPLOAD_EXTENSIONS.join(','));
        expect(OPENABLE_EXTENSIONS).toEqual(LOCAL_UPLOAD_EXTENSIONS.map(ext => ext.slice(1)));
        // The picker can enable another existing text editor without adding a second list.
        jest.isolateModules(() => {
            const rules = jest.requireActual('@/features/tabs/core/fileCapabilities');
            rules.LOCAL_UPLOAD_EXTENSIONS = ['.js', '.wrk', '.sql'];
            const local = jest.requireActual('./openFileContent');
            expect(local.OPEN_FILE_ACCEPT).toBe('.js,.wrk,.sql');
            expect(local.OPENABLE_EXTENSIONS).toEqual(['js', 'wrk', 'sql']);
            expect(local.parseOpenedFile('js', 'let a = 1', 'a.js', 'tab')).toMatchObject({ ok: true, fields: { type: 'js' } });
            expect(local.parseOpenedFile('csv', '', 'a.csv', 'tab').ok).toBe(false);
        });
    });

    it('lets the file picker select every extension "Open a file" can open', () => {
        const sAccepted = OPEN_FILE_ACCEPT.split(',');
        for (const aExt of ['wrk', 'taz', 'dsh', 'sql', 'tql', 'json', 'csv', 'md', 'txt']) expect(sAccepted).toContain('.' + aExt);
        expect(sAccepted).toHaveLength(OPENABLE_EXTENSIONS.length);
    });
});

test('DSH saves keep document settings and exclude tab titles without mutating the tab', () => {
    const dashboard = { panels: [], title: 'Plant', extra: { keep: 0 } };
    const tab = { type: 'dsh', name: 'new.dsh', dashboard };
    expect(getBoardSaveData(tab)).toEqual({ dashboard });
    expect(tab.name).toBe('new.dsh');
    expect(tab.dashboard).toBe(dashboard);
});

test('a successful TAZ save clears the load warning while preserving the original tab', () => {
    const tab = { code: {}, savedCode: false, loadWarning: 'warning' };
    const saved = applyBoardSaveResult(tab, 'taz', { version: '2.2.0', code: {}, savedCode: '{}' });
    expect(saved.loadWarning).toBeUndefined();
    expect(tab.loadWarning).toBe('warning');
});
