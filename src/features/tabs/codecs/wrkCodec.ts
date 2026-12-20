import { generateUUID } from '@/utils';
import { getWorksheetCellLoadError } from '@/components/worksheet/worksheetCell';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import type { WorksheetDocument, WorksheetEditorDocumentBrand } from '@/features/tabs/core/documents';

type CellFields = {
    readonly id?: string;
    readonly type?: string;
    readonly contents?: unknown;
    readonly minimal?: boolean;
    readonly brief?: boolean;
    readonly tqlType?: string | null;
    readonly height?: number;
    readonly lineHeight?: number;
    readonly [key: string]: unknown;
};

// A damaged slot is still part of the file. It can be moved or deleted like any other slot.
export type WorksheetCell = CellFields | null | boolean | number | string | readonly unknown[];
export type WorksheetCellEntry = Readonly<{ viewKey: string; cell: WorksheetCell }>;
export type WorksheetEditorDocument = readonly WorksheetCellEntry[] & WorksheetEditorDocumentBrand;

function createEntry(cell: WorksheetCell): WorksheetCellEntry {
    return { viewKey: generateUUID(), cell };
}

function asEditorDocument(entries: readonly WorksheetCellEntry[]): WorksheetEditorDocument {
    return entries as WorksheetEditorDocument;
}

export function createWorksheetEditorDocument(cells: readonly WorksheetCell[] = []): WorksheetEditorDocument {
    return asEditorDocument(cells.map(createEntry));
}

export function toWorksheetDocument(doc: WorksheetEditorDocument): WorksheetCell[] {
    return doc.map(({ cell }) => cell);
}

// The experiment flag affects presentation only. In particular, an empty file stays empty.
type DecodeWrk = (raw: unknown, options: { experimentEnabled: boolean }) => WorksheetEditorDocument;
export const decodeWrk: DecodeWrk = raw => {
    const file: unknown = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
    if (!isPlainObject(file) || !Array.isArray(file.data)) {
        throw new Error('Not a worksheet file: "data" is missing.');
    }
    return createWorksheetEditorDocument(file.data);
};

export function resolveDisplayCellKind(cell: WorksheetCell, experimentEnabled: boolean): string | undefined {
    if (!isPlainObject(cell) || typeof cell.type !== 'string') return undefined;
    return !experimentEnabled && cell.type === 'chat' ? 'markdown' : cell.type;
}

function inBounds(doc: WorksheetEditorDocument, index: number): boolean {
    return Number.isInteger(index) && index >= 0 && index < doc.length;
}

export function insertCellAt(doc: WorksheetEditorDocument, index: number, cell: WorksheetCell): WorksheetEditorDocument {
    if (index !== doc.length && !inBounds(doc, index)) return doc;
    const next = doc.slice();
    next.splice(index, 0, createEntry(cell));
    return asEditorDocument(next);
}

export function moveCell(doc: WorksheetEditorDocument, from: number, to: number): WorksheetEditorDocument {
    if (from === to || !inBounds(doc, from) || !inBounds(doc, to)) return doc;
    const next = doc.slice();
    next.splice(from, 1);
    next.splice(to, 0, doc[from]);
    return asEditorDocument(next);
}

export function deleteCellAt(doc: WorksheetEditorDocument, index: number): WorksheetEditorDocument {
    if (!inBounds(doc, index)) return doc;
    const next = doc.slice();
    next.splice(index, 1);
    return asEditorDocument(next);
}

function updateCellAt(doc: WorksheetEditorDocument, index: number, changes: CellFields): WorksheetEditorDocument {
    if (!inBounds(doc, index)) return doc;
    const entry = doc[index];
    const cell = entry.cell;
    if (!isPlainObject(cell) || getWorksheetCellLoadError(cell)) return doc;
    if (Object.keys(changes).every(key => Object.is(cell[key], changes[key]))) return doc;
    const next = doc.slice();
    next[index] = { ...entry, cell: { ...cell, ...changes } };
    return asEditorDocument(next);
}

const editableFields = ['contents', 'type', 'minimal', 'brief', 'tqlType'] as const;
type CellPatch = Partial<Pick<CellFields, typeof editableFields[number]>> & { contents?: string };

export function patchCellAt(doc: WorksheetEditorDocument, index: number, patch: CellPatch): WorksheetEditorDocument {
    // A broader object from the editor may also carry measured size or an invented ID.
    const fields = editableFields.filter(key => patch[key] !== undefined);
    return updateCellAt(doc, index, Object.fromEntries(fields.map(key => [key, patch[key]])));
}

export function resizeCellAt(doc: WorksheetEditorDocument, index: number, height: number, lineHeight: number): WorksheetEditorDocument {
    if (!Number.isFinite(height) || !Number.isFinite(lineHeight) || height <= 0 || lineHeight <= 0) return doc;
    return updateCellAt(doc, index, { height, lineHeight });
}

function stripCellViewKey(cell: unknown): unknown {
    if (!isPlainObject(cell) || !('viewKey' in cell)) return cell;
    const stored = { ...cell };
    delete stored.viewKey;
    return stored;
}

export function encodeWrkCells(cells: WorksheetDocument): string {
    return JSON.stringify({ data: cells.map(stripCellViewKey) });
}

export function encodeWrk(doc: WorksheetEditorDocument): string {
    return encodeWrkCells(toWorksheetDocument(doc));
}
