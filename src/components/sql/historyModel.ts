import { type RunLog, type RunStatus } from './results';

export type RecordedRun = {
    id: string;
    clientId?: string;
    parentId?: string;
    boardId: string;
    file: string;
    status: RunStatus;
    mode: 'sql' | 'plan';
    at: number;
    elapsedMs: number;
    bytes: number;
    database: string;
    zone: string;
    format: string;
    sql: string;
    masked: boolean;
    count?: number;
    partial?: boolean;
    error?: string;
    connectedMs?: number;
    readyMs?: number;
    firstRowMs?: number;
    finishedMs?: number;
    hasPlan?: boolean;
};
export type Archive = { runs: RecordedRun[]; days: number; limit: number; disabled?: boolean };
export type HistoryEntry = RunLog & { record?: RecordedRun; local: boolean };

// Keep the complete, editable text only in this browser session. Entries from
// storage are templates. A cancelled HTTP request may never receive its ID.
export function historyEntries(session: RunLog[], archive: RecordedRun[]): HistoryEntry[] {
    const byId = new Map(archive.map((r) => [r.id, r]));
    const byClient = new Map(archive.filter((r) => r.clientId).map((r) => [r.clientId, r]));
    const current = session.map((run): HistoryEntry => {
        const record = run.executionId ? byId.get(run.executionId) : byClient.get(run.id);
        if (record) byId.delete(record.id);
        return {
            ...run,
            local: true,
            executionId: record?.id || run.executionId,
            at: record?.at ?? run.at,
            elapsed: record ? record.elapsedMs + 'ms' : run.elapsed,
            record,
        };
    });
    for (const record of byId.values()) {
        current.push({
            local: false,
            record,
            id: record.id,
            executionId: record.id,
            at: record.at,
            boardId: record.boardId,
            file: record.file,
            query: {
                text: record.sql,
                beginLine: 1,
                endLine: 1,
                isComment: false,
                env: record.database && record.database !== 'Bridge' ? { use: record.database } : {},
            },
            status: record.status,
            elapsed: record.elapsedMs + 'ms',
            count: record.count,
            partial: record.partial,
            zone: record.zone,
            format: record.format,
            error: record.error,
        });
    }
    return current.sort((a, b) => b.at - a.at);
}

export const executionKey = (r: HistoryEntry) => r.executionId || r.id;
export function historyMatch(r: HistoryEntry, text: string) {
    return [r.file, r.query.text, r.error, r.query.env?.use, r.id, r.executionId, r.record?.database].some((t) =>
        t?.toLowerCase().includes(text.trim().toLowerCase()),
    );
}
export function milestones(run: RecordedRun) {
    return [
        { label: 'Connection ready', ms: run.connectedMs },
        { label: 'Query ready', ms: run.readyMs },
        { label: 'First row', ms: run.firstRowMs },
        { label: 'SQL finished', ms: run.finishedMs },
        { label: 'Response', ms: run.elapsedMs },
    ].filter((step): step is { label: string; ms: number } => step.ms !== undefined);
}
