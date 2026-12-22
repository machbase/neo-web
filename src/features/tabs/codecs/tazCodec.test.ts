import { TazDocumentError } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import { createNewPanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { createPanelSeriesDefinition, PanelSeriesCalculationMode } from '@/components/tagAnalyzer/seriesModel';
import { encodeTazBoard } from '@/components/tagAnalyzer/persistence/tazFormat';
import { createEmptyTazDocument, decodeTaz, encodeTaz, isTazEncodedEqual } from './tazCodec';

it('creates independent documents with a fresh file ID, or uses the supplied factory', () => {
    const first = createEmptyTazDocument();
    const second = createEmptyTazDocument();
    expect(first.documentId).toBeTruthy();
    expect(first.documentId).not.toBe(second.documentId);
    expect(first.panels).not.toBe(second.panels);
    expect(first.boardTimeRange).not.toBe(second.boardTimeRange);
    expect(first.boardNumericRange).not.toBe(second.boardNumericRange);
    expect(JSON.parse(encodeTaz(createEmptyTazDocument(() => 'file-id')))).toEqual({
        id: 'file-id', type: 'taz', version: '2.1.0', panels: [],
        boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' },
    });
});

it('keeps the saved ID across tabs and Save As, ignoring forged runtime fields', () => {
    const raw = JSON.stringify({
        id: 'file-id', type: 'new', version: '2.1.0', panels: [], path: '/outside/',
        documentId: 'forged', tabId: 's1-t1', versionFloor: '2.2.0', loadWarning: 'forged',
        unreadablePanels: [{ index: 0, raw: 'forged' }],
    });
    const doc = decodeTaz(raw);
    expect(doc.documentId).toBe('file-id');
    expect(doc).not.toHaveProperty('id');
    expect(doc).not.toHaveProperty('path');
    expect(doc).not.toHaveProperty('loadWarning');
    expect(doc.versionFloor).toBe('2.1.0');
    expect(doc.unreadablePanels).toEqual([]);
    const encoded = encodeTaz({ ...doc, ...{ id: 's1-t2', tabId: 's1-t2' } });
    expect(encoded).toBe(encodeTaz(createEmptyTazDocument(() => 'file-id')));
    expect(decodeTaz(encoded).documentId).toBe(doc.documentId);
});

it('upgrades a legacy empty file and preserves its range expressions', () => {
    const doc = decodeTaz('{"panels":[],"range_bgn":"now-1d","range_end":"now"}');
    expect(doc.documentId).toBeTruthy();
    expect(doc.boardTimeRange).toEqual({ start: 'now-1d', end: 'now' });
    expect(decodeTaz(encodeTaz(doc)).documentId).toBe(doc.documentId);
});

it('uses the existing wire format for readable ARRAY panels including index zero', () => {
    const series = createPanelSeriesDefinition({
        key: 'series', table: 'TAG', tagName: 'A', calculationMode: PanelSeriesCalculationMode.Average,
        columns: { name: 'NAME', time: 'TIME', value: 'VALUE', arrayIndex: 0 },
    });
    const panels = [createNewPanelInfo([series], 'Array', 'Line')];
    const doc = { ...createEmptyTazDocument(), panels };
    const expected = encodeTazBoard({
        ...doc, id: doc.documentId, type: 'taz', name: '', path: '', code: '', savedCode: false,
    });
    expect(encodeTaz(doc)).toBe(JSON.stringify(expected));
    expect(expected.version).toBe('2.2.0');
    const reopened = decodeTaz(encodeTaz(doc));
    expect(reopened.panels[0].query.tagSet[0].sourceColumns.arrayIndex).toBe(0);
    expect(isTazEncodedEqual(reopened, encodeTaz(doc))).toBe(true);
    expect(JSON.parse(encodeTaz({ ...reopened, panels: [] })).version).toBe('2.1.0');
});

it('keeps damaged 2.2 panels in place, even with a time key, until the last one is removed', () => {
    const valid = createNewPanelInfo([], 'Good', 'Line');
    const file = JSON.parse(encodeTaz({ ...createEmptyTazDocument(), panels: [valid] }));
    const damaged = { time: { original: 5 }, type: 'damaged' };
    const panels = [null, file.panels[0], damaged];
    const raw = { ...file, panels, version: '2.2.0', versionFloor: '2.1.0', unreadablePanels: [] };
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const doc = decodeTaz(JSON.stringify(raw));
        expect(doc.panels).toHaveLength(1);
        expect(doc.unreadablePanels.map(item => item.index)).toEqual([0, 2]);
        expect(doc.versionFloor).toBe('2.2.0');
        const encoded = encodeTaz(doc);
        expect(JSON.parse(encoded)).toMatchObject({ version: '2.2.0', panels });
        expect(isTazEncodedEqual(doc, encoded)).toBe(true);
        expect(isTazEncodedEqual(encoded, encoded)).toBe(true);
        expect(isTazEncodedEqual(encoded, encoded.replace('"original":5', '"original":6'))).toBe(false);
        const partial = { ...doc, unreadablePanels: doc.unreadablePanels.slice(1) };
        expect(JSON.parse(encodeTaz(partial)).version).toBe('2.2.0');
        expect(isTazEncodedEqual(partial, encoded)).toBe(false);
        expect(JSON.parse(encodeTaz({ ...doc, unreadablePanels: [] })).version).toBe('2.1.0');
    } finally {
        log.mockRestore();
    }
});

it('does not alter a caller’s parsed file or count JSON property order as a panel edit', () => {
    const panel = createNewPanelInfo([], 'Keep', 'Line');
    const doc = { ...createEmptyTazDocument(), panels: [panel] };
    const wire = JSON.parse(encodeTaz(doc));
    const { key, ...rest } = wire.panels[0];
    wire.panels[0] = { ...rest, key };
    const before = JSON.stringify(wire);
    const reopened = decodeTaz(wire);
    expect(JSON.stringify(wire)).toBe(before);
    expect(isTazEncodedEqual(reopened, before)).toBe(true);
});

it('compares encoded content independently of file identity and transient panel selection', () => {
    const panel = createNewPanelInfo([], 'Panel', 'Line');
    const doc = { ...createEmptyTazDocument(), panels: [panel] };
    const baseline = encodeTaz(doc);
    expect(isTazEncodedEqual({ ...doc, documentId: 'another-file' }, baseline)).toBe(true);
    expect(isTazEncodedEqual({ ...doc, panels: [{ ...panel, isOverlapSelected: true }] }, baseline)).toBe(true);
    expect(isTazEncodedEqual(doc, JSON.stringify(doc))).toBe(false);
    expect(isTazEncodedEqual(doc, '{')).toBe(false);
    expect(isTazEncodedEqual({ ...doc, boardNumericRange: { start: 'first', end: 'last' } }, baseline)).toBe(false);
    expect(isTazEncodedEqual(encodeTaz({ ...doc, panels: [] }), baseline)).toBe(false);
});

it.each(['{', '{}', '{"version":"99","panels":[]}'])('rejects unreadable TAZ files %s', raw => {
    expect(() => decodeTaz(raw)).toThrow();
});

it('reports a structured error for non-object input', () => {
    expect(() => decodeTaz('null')).toThrow(TazDocumentError);
});
