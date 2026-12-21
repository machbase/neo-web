import { createNoBaseline, createUnsavedFile, type PayloadByKind } from '../core';
import {
    createWorksheetEditorDocument, decodeWrk, deleteCellAt, encodeWrk, encodeWrkCells,
    insertCellAt, moveCell, patchCellAt, resizeCellAt, resolveDisplayCellKind, toWorksheetDocument,
} from './wrkCodec';

const chat = { type: 'chat', contents: 'hello', history: [{ from: 'user' }] };
const sql = { type: 'sql', contents: 'SELECT 1', brief: true, height: 120 };
const shell = { type: 'shell', minimal: true, contents: 'echo 1' };
const open = (...data: unknown[]) => decodeWrk(JSON.stringify({ data }), { experimentEnabled: false });

it.each([true, false])('keeps empty data and chat intact with experimentEnabled=%s', (experimentEnabled) => {
    const options = { experimentEnabled };
    const empty = decodeWrk('{"data":[]}', options);
    expect(empty).toEqual([]);
    expect(encodeWrk(empty)).toBe('{"data":[]}');
    const raw = JSON.stringify({ data: [chat] });
    const document = decodeWrk(raw, options);
    expect(resolveDisplayCellKind(document[0].cell, experimentEnabled)).toBe(experimentEnabled ? 'chat' : 'markdown');
    expect(encodeWrk(document)).toBe(raw);
});

it('keeps each view key with its own slot through insert, move and delete even with duplicate IDs', () => {
    const original = open(shell, { ...sql, id: 'same' }, { ...chat, id: 'same' });
    const inserted = insertCellAt(original, 0, { type: 'mrk', contents: 'new' });
    expect(new Set(inserted.map(entry => entry.viewKey)).size).toBe(4);
    expect(inserted[1]).toBe(original[0]);
    const moved = moveCell(inserted, 3, 1);
    expect(moved[1]).toBe(original[2]);
    expect(moved[2]).toBe(original[0]);
    const remaining = deleteCellAt(moved, 0);
    expect(remaining).toEqual([original[2], original[0], original[1]]);
    expect(encodeWrk(remaining)).not.toContain('viewKey');
    expect(JSON.parse(encodeWrk(original)).data).toEqual([shell, { ...sql, id: 'same' }, { ...chat, id: 'same' }]);
});

it('deletes just one ID-less cell and keeps damaged neighbors byte-for-byte', () => {
    const broken = { contents: { damaged: true }, extra: 42 };
    const original = open(null, sql, broken, 'bad');
    const result = deleteCellAt(original, 1);
    expect(result[1]).toBe(original[2]);
    expect(encodeWrk(result)).toBe(JSON.stringify({ data: [null, broken, 'bad'] }));
    expect(patchCellAt(result, 1, { contents: 'overwrite' })).toBe(result);
});

it('patches only requested fields at the given position without touching chat or stored size', () => {
    const original = open(chat, sql, null);
    const changed = patchCellAt(original, 1, { contents: 'SELECT 2' });
    expect(changed[0]).toBe(original[0]);
    expect(changed[1].viewKey).toBe(original[1].viewKey);
    expect(changed[2]).toBe(original[2]);
    expect(JSON.parse(encodeWrk(changed))).toEqual({ data: [chat, { ...sql, contents: 'SELECT 2' }, null] });
    expect(original[1].cell).toEqual(sql);
    expect(patchCellAt(original, 0, { contents: 'edited' })[0].cell).toEqual({ ...chat, contents: 'edited' });
    expect(patchCellAt(original, 1, { contents: sql.contents })).toBe(original);
});

it('persists both height and measured lineHeight only on explicit resize', () => {
    const original = open(sql, chat);
    const measured = { contents: sql.contents, height: 999, lineHeight: 32 };
    expect(patchCellAt(original, 0, measured)).toBe(original);
    const resized = resizeCellAt(original, 0, 210, 21);
    expect(resized[1]).toBe(original[1]);
    expect(resized[0].viewKey).toBe(original[0].viewKey);
    expect(decodeWrk(encodeWrk(resized), { experimentEnabled: true })[0].cell)
        .toEqual({ ...sql, height: 210, lineHeight: 21 });
});

it('ignores invalid positions and never serializes a view key supplied with a cell', () => {
    const document = open({ ...chat, viewKey: 'outside' });
    expect(encodeWrk(document)).toBe(JSON.stringify({ data: [chat] }));
    expect(moveCell(document, 0, 1)).toBe(document);
    expect(deleteCellAt(document, -1)).toBe(document);
    expect(insertCellAt(document, 0.5, sql)).toBe(document);
    expect(resizeCellAt(document, 1, 200, 19)).toBe(document);
    expect(patchCellAt(document, 1, { contents: 'x' })).toBe(document);
});

it.each(['{', '{}', '{"data":{}}'])('refuses invalid worksheet input %s', (raw) => {
    expect(() => decodeWrk(raw, { experimentEnabled: false })).toThrow();
});

it('separates keyed editor documents from stored worksheet documents at compile time and runtime', () => {
    const decoded = open(sql, null);
    const stored = toWorksheetDocument(decoded);
    expect(stored).toEqual([sql, null]);
    expect(encodeWrkCells(stored)).toBe(JSON.stringify({ data: [sql, null] }));
    expect(toWorksheetDocument(createWorksheetEditorDocument(stored))).toEqual([sql, null]);

    const fileLink = createUnsavedFile('q', 0);
    const savedBaseline = createNoBaseline();
    const validPayload: PayloadByKind['wrk'] = { kind: 'wrk', fileLink, document: stored, savedBaseline };
    expect(validPayload.document).toEqual([sql, null]);

    // @ts-expect-error keyed editor entries must be unwrapped with toWorksheetDocument before storing
    const invalidPayload: PayloadByKind['wrk'] = { kind: 'wrk', fileLink, document: decoded, savedBaseline };
    // @ts-expect-error raw worksheet cells must be wrapped with createWorksheetEditorDocument before encodeWrk
    const invalidEncode = () => encodeWrk(stored);
    // @ts-expect-error keyed editor entries must use encodeWrk rather than encodeWrkCells
    const invalidCellsEncode = () => encodeWrkCells(decoded);
    void [invalidPayload, invalidEncode, invalidCellsEncode];
});
