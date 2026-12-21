import type { TazLoadWarning } from '../core/documents';
import type { SavedBaseline, TemplateRef } from '../core/unions';

export interface GBoardListType {
    id: string;
    type: string;
    name: string;
    path: string;
    code: any;
    panels: any[];
    range_bgn: string;
    range_end: string;
    sheet?: any[];
    shell?: unknown;
    savedCode: any;
    savedBaseline?: SavedBaseline<unknown>;
    dashboard?: any;
    template?: TemplateRef;
    templateKey?: string;
    _CHEAT_SHEET?: boolean;
    documentId?: string;
    version?: string;
    versionFloor?: '2.1.0' | '2.2.0';
    boardTimeRange?: { start: string; end: string };
    boardNumericRange?: { start: string; end: string };
    unreadablePanels?: { index: number; raw: unknown; error: string }[];
    loadWarning?: TazLoadWarning;
    refreshKey?: any;
    mode?: any;
    /** Set by the New tab's examples: the SQL/TQL editor runs the code once when it first mounts, then clears it. */
    autoRun?: boolean;
    /** Set by an open Tag Analyzer board while it holds edits not yet saved to its .taz file. */
    hasUnsavedTazChanges?: boolean;
}
