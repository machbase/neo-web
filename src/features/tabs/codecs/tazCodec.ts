import { generateUUID } from '@/utils';
import type { BoardInfo, UnreadableTazPanel } from '@/components/tagAnalyzer/board/boardModel';
import { restoreBoard } from '@/components/tagAnalyzer/board/boardReconstruction';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { TazDocumentError } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import { encodeTazBoard, TazVersion } from '@/components/tagAnalyzer/persistence/tazFormat';
import { parseTazDocument } from '@/components/tagAnalyzer/persistence/tazMigrations';

export type TazDocument = Readonly<Pick<BoardInfo, 'boardTimeRange' | 'boardNumericRange' | 'panels' | 'version'> & {
    documentId: string;
    versionFloor: '2.1.0' | '2.2.0';
    unreadablePanels: UnreadableTazPanel[];
}>;

export function createEmptyTazDocument(idFactory: () => string = generateUUID): TazDocument {
    return {
        documentId: idFactory(),
        version: TazVersion.V210,
        versionFloor: TazVersion.V210,
        boardTimeRange: { start: '', end: '' },
        boardNumericRange: { start: '', end: '' },
        panels: [],
        unreadablePanels: [],
    };
}

export function decodeTaz(raw: unknown): TazDocument {
    const file: unknown = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
    if (!isPlainObject(file)) throw new TazDocumentError('Invalid TagAnalyzer .taz board structure.', { key: 'board' });

    // The migration code spreads its input. Pass only wire fields, never supplied recovery
    // metadata, a runtime tab ID, or a previous savedCode.
    const board = restoreBoard(parseTazDocument({
        id: file.id,
        version: file.version,
        boardTimeRange: file.boardTimeRange,
        boardNumericRange: file.boardNumericRange,
        range_bgn: file.range_bgn,
        range_end: file.range_end,
        panels: file.panels,
    }));
    const unreadablePanels = board.unreadablePanels ?? [];
    return {
        documentId: board.id.trim() ? board.id : generateUUID(),
        version: board.version,
        versionFloor: board.version === TazVersion.V220 && unreadablePanels.length > 0
            ? TazVersion.V220 : TazVersion.V210,
        boardTimeRange: board.boardTimeRange,
        boardNumericRange: board.boardNumericRange,
        panels: board.panels,
        unreadablePanels,
    };
}

export function encodeTaz(document: TazDocument): string {
    // Supply the legacy encoder's required board fields here, never on the document.
    const file = encodeTazBoard({
        id: document.documentId,
        type: 'taz',
        name: '', path: '', code: '', savedCode: false,
        boardTimeRange: document.boardTimeRange,
        boardNumericRange: document.boardNumericRange,
        panels: document.panels,
        unreadablePanels: document.unreadablePanels,
    });
    // The encoder can see ARRAY columns only in readable panels.
    if (document.versionFloor === TazVersion.V220 && document.unreadablePanels.length > 0) {
        file.version = TazVersion.V220;
    }
    return JSON.stringify(file);
}

// Compare wire data independently of the file ID. An unreadable panel can legitimately
// contain "time", so it must never cause a switch to the old runtime snapshot format.
function encodedContent(encoded: string): string {
    const file: unknown = JSON.parse(encoded);
    if (!isPlainObject(file) || !Array.isArray(file.panels) || !isPlainObject(file.boardTimeRange) ||
        !isPlainObject(file.boardNumericRange) || file.type !== 'taz') {
        throw new Error('Invalid encoded TagAnalyzer board.');
    }
    const { version, boardTimeRange, boardNumericRange, panels } = file;
    // Object key order can change on reconstruction. Keep arrays ordered, including
    // damaged slots where [] and {} must remain distinguishable.
    return JSON.stringify({ version, boardTimeRange, boardNumericRange, panels }, (_, value: unknown) =>
        isPlainObject(value)
            ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
            : value,
    );
}

export function isTazEncodedEqual(encodedOrDoc: string | TazDocument, baseline: string): boolean {
    try {
        const encoded = typeof encodedOrDoc === 'string' ? encodedOrDoc : encodeTaz(encodedOrDoc);
        if (encoded === baseline) return true;
        return encodedContent(encoded) === encodedContent(baseline);
    } catch {
        return false;
    }
}
