import { useRecoilCallback, useRecoilValue, useSetRecoilState } from 'recoil';
import { gBoardList, gSelectedExtension, gSelectedTab, gShellList, type GBoardListType } from '@/recoil/recoil';
import { getId, getUserName } from '@/utils';
import { TAZ_FORMAT_VERSION } from '@/components/tagAnalyzer/persistence/tazFormat';
import { loadBoardFromFile } from '@/components/side/FileExplorer/loadBoardFromFile';
import { recordRecentFile } from '@/utils/recentFiles';
import { getRequestSession } from '@/api/core/requestSession';
import { Toast } from '@/design-system/components';
import type { SqlStatementEnv } from '@/utils/sqlFormatter';

export const pageNames = {
    home: 'Home',
    system: 'System status',
    catalog: 'Data explorer',
    import: 'Import data',
    assets: 'Equipment',
    monitor: 'Collection health',
    history: 'Query history',
    library: 'My workspace',
    assistant: 'Query assistant',
};
export type PageKey = keyof typeof pageNames;
export type Tool = 'sql' | 'tql' | 'taz' | 'dsh' | 'wrk' | 'term';
export type Source = {
    table: string;
    tag?: string;
    start?: number;
    end?: number;
    zone?: string;
    aggregate?: string;
    name?: string;
    time?: string;
    value?: string;
};
export type WorkspacePage = {
    asset?: string;
    saved?: import('./snapshot').SavedAnalysis;
    page: PageKey;
    table?: string;
    file?: File;
    source?: Source;
    signals?: string[];
    target?: string;
    view?: string;
};
export type SqlOptions = {
    source?: Source;
    zone?: string;
    format?: string;
    env?: SqlStatementEnv;
    view?: 'chart' | 'table';
};
export type ToolInfo = { type: Tool; id: string; label: string; theme?: string; icon?: string };
export type OpenBoard = Partial<GBoardListType> & { type: string; name: string };

export const accountStoreKey = (key: string) =>
    'neo.workspace.' + encodeURIComponent(String(getUserName() || '').toUpperCase()) + '.' + key;

export function readSetting<T>(key: string, fallback: T): T {
    try {
        const value = localStorage.getItem(accountStoreKey(key));
        return value ? (JSON.parse(value) ?? fallback) : fallback;
    } catch {
        return fallback;
    }
}
export function saveSetting(key: string, value: unknown) {
    try {
        localStorage.setItem(accountStoreKey(key), JSON.stringify(value));
    } catch {
        Toast.error('Browser storage is unavailable. This setting will only last for this session.');
    }
}

export function makeBoard(fields: OpenBoard): GBoardListType {
    return {
        id: getId(),
        path: '',
        code: '',
        panels: [],
        sheet: [],
        range_bgn: '',
        range_end: '',
        savedCode: false,
        ...fields,
    };
}

export const toolBoard = (tool: ToolInfo) =>
    makeBoard({
        type: tool.type,
        name: tool.label,
        ...(tool.type === 'term' && { shell: { id: tool.id, icon: tool.icon, theme: tool.theme || '' } }),
        ...(tool.type === 'taz' && {
            version: TAZ_FORMAT_VERSION,
            boardTimeRange: { start: '', end: '' },
            boardNumericRange: { start: '', end: '' },
        }),
        ...(tool.type === 'dsh' && {
            dashboard: {
                variables: [],
                timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
                distanceRange: { start: '', end: '' },
                title: 'New dashboard',
                panels: [],
            },
        }),
    });

export function useWorkspace() {
    const side = useSetRecoilState(gSelectedExtension);
    const shells = useRecoilValue(gShellList) || [];
    const open = useRecoilCallback(
        ({ snapshot, set }) =>
            (fields: OpenBoard, unique = false) => {
                const boards = snapshot.getLoadable(gBoardList).getValue();
                const match = boards.find(
                    (b) =>
                        (fields.path && b.path === fields.path && b.name === fields.name) ||
                        (unique &&
                            b.type === fields.type &&
                            b.code?.page === fields.code?.page &&
                            b.code?.target === fields.code?.target &&
                            b.code?.table === fields.code?.table &&
                            b.code?.view === fields.code?.view),
                );
                const board = match || makeBoard(fields);
                if (!match) set(gBoardList, (previous) => [...previous, board]);
                set(gSelectedTab, board.id);
                return board.id;
            },
        [],
    );
    const page = (page: PageKey, opts: Omit<WorkspacePage, 'page'> = {}) => {
        if (page === 'home') side('');
        return open(
            {
                type: 'workbench',
                name:
                    page === 'catalog' && opts.table
                        ? (opts.view === 'Analyze' ? 'Analyze · ' : 'Table · ') + opts.table.split('.').at(-1)
                        : pageNames[page],
                code: { page, ...opts },
            },
            !opts.file && !opts.source && page !== 'import',
        );
    };
    const tool = (type: Tool, id?: string) => {
        if (type === 'term') {
            const shell = shells.find((entry: ToolInfo) => entry.id === id);
            if (!shell) {
                Toast.error('This shell is unavailable for the current account.');
                return;
            }
            return open(toolBoard(shell));
        }
        const labels = { sql: 'SQL', tql: 'TQL', taz: 'TAG ANALYZER', dsh: 'DASHBOARD', wrk: 'WORKSHEET' };
        return open(toolBoard({ type, id: type.toUpperCase(), label: labels[type] }));
    };
    const sql = (text: string, name = 'Query.sql', options?: SqlOptions, autoRun = false) =>
        open({ type: 'sql', name, code: text, sqlOptions: options, autoRun });
    const recent = useRecoilCallback(
        ({ snapshot, set }) =>
            async (file: { name: string; path: string }) => {
                const existing = snapshot
                    .getLoadable(gBoardList)
                    .getValue()
                    .find((b) => b.name === file.name && b.path === file.path);
                if (existing) {
                    set(gSelectedTab, existing.id);
                    recordRecentFile(file);
                    return;
                }
                const session = getRequestSession();
                try {
                    const result = await loadBoardFromFile(file);
                    if (session !== getRequestSession()) return;
                    if (result.error !== undefined) {
                        Toast.error('Could not open ' + file.name + '. ' + result.error);
                        return;
                    }
                    recordRecentFile(file);
                    open(result.board);
                } catch {
                    if (session === getRequestSession()) Toast.error('Could not read ' + file.name + '.');
                }
            },
        [open],
    );
    return { open, tool, page, side, sql, recent, shells };
}
