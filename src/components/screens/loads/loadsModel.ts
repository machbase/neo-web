import { getUserName } from '@/utils';
import { SILENT_MS, type ImportJob, type ImportJobStatus } from '@/api/repository/importJobs';

// What Load history (#1610) works out from the recorded loads.

/** `closed`: its page went away before the load ended, whatever its row still says. */
export type LoadLook = ImportJobStatus | 'closed';
export type LoadGroup = 'going' | 'check' | 'completed' | 'cancelled';
export type StatusFilter = 'all' | LoadGroup;

const GROUPS: Readonly<Record<LoadLook, LoadGroup>> = {
    running: 'going',
    stopping: 'going',
    completed: 'completed',
    partial: 'check',
    review: 'check',
    failed: 'check',
    closed: 'check',
    cancelled: 'cancelled',
};

export interface LoadSpecInfo {
    newTable?: unknown;
    writeMode?: 'append' | 'replace';
    cleared?: 'no' | 'yes' | 'unknown';
    cause?: 'create' | 'clear' | 'table-check' | 'table-changed' | 'refused' | 'unasked' | 'unanswered' | 'file';
}

export const loadSpecOf = ({ spec }: Pick<ImportJob, 'spec'>): LoadSpecInfo =>
    spec && typeof spec === 'object' ? (spec as LoadSpecInfo) : {};

/** A recorded load as it is shown. `isMine`: this window loads it, which alone can stop it. */
export interface ShownLoad extends ImportJob {
    look: LoadLook;
    isMine: boolean;
    isClearing?: boolean;
    canStop?: boolean;
    /** Rows a second, and how long the rest takes at that; known only of this window's. */
    speed?: number;
    msLeft?: number;
    /** How much of what goes in is saved, 0 to 1, as Import data tells it. */
    done?: number;
}

export const lookOf = ({ status, updatedAt }: Pick<ImportJob, 'status' | 'updatedAt'>, aNow: number): LoadLook =>
    (status === 'running' || status === 'stopping') && aNow - updatedAt >= SILENT_MS ? 'closed' : status;
export const groupOf = ({ look }: Pick<ShownLoad, 'look'>) => GROUPS[look];

export const tableKey = ({ database, user, table }: Pick<ImportJob, 'database' | 'user' | 'table'>) => JSON.stringify([database, user, table]);
export const tableOf = (aKey: string) => {
    const [database, user, table] = JSON.parse(aKey) as string[];
    return { database, user, table };
};

export interface LoadFilter {
    /** A `tableKey`, or empty for every table. */
    table: string;
    /** OWNER.NAME of a stage, `COMPUTER`, or empty for all. */
    source: string;
    status: StatusFilter;
    search: string;
}
/** Files of a computer: no stage has this name, which has no owner. */
export const COMPUTER = 'computer';
export const NO_FILTER: LoadFilter = { table: '', source: '', status: 'all', search: '' };

export const inPlaces = (aLoads: readonly ShownLoad[], { table, source }: LoadFilter) =>
    aLoads.filter((aLoad) => (!table || tableKey(aLoad) === table) && (!source || (aLoad.stage ?? COMPUTER) === source));

export const matchLoads = (aLoads: readonly ShownLoad[], { status, search }: LoadFilter) => {
    const sSearch = search.trim().toLowerCase();
    return aLoads.filter(
        (aLoad) =>
            (status === 'all' || groupOf(aLoad) === status) &&
            (!sSearch || [...aLoad.files.map(({ name }) => name), tableText(aLoad)].join('\n').toLowerCase().includes(sSearch)),
    );
};

export const countGroups = (aLoads: readonly ShownLoad[]): Record<StatusFilter, number> => {
    const sCounts = { all: aLoads.length, going: 0, check: 0, completed: 0, cancelled: 0 };
    aLoads.forEach((aLoad) => (sCounts[groupOf(aLoad)] += 1));
    return sCounts;
};

/** A table of this account goes by its name alone. */
export const tableText = ({ user, table }: Pick<ImportJob, 'user' | 'table'>) =>
    user.toUpperCase() === String(getUserName() ?? '').toUpperCase() ? table : `${user}.${table}`;

/** The tables to pick from, by name; a name more than one of them has is told by its owner. */
export const tableOptions = (aTables: readonly Pick<ImportJob, 'database' | 'user' | 'table'>[]) => {
    const sTables = [...new Map(aTables.map((aTable) => [tableKey(aTable), aTable])).entries()];
    return sTables
        .map(([value, { database, user, table }]) => ({
            value,
            label: sTables.filter(([, aOther]) => aOther.table === table).length > 1 ? `${database}.${user}.${table}` : table,
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
};

/** How much of what goes in is saved, 0 to 1: the same in this window (`done`, as Import data tells it) and in any other. */
export const progressOf = ({ done, rows, saved, left, refused }: ImportJob & Pick<ShownLoad, 'done'>) =>
    done ?? Math.min(1, saved / Math.max(rows - left - refused, 1));

/** '5 min 55 sec' in the words of the language; under a second is one. */
export const formatSpan = (aMs: number, aLocale: string) => {
    const sSeconds = Math.max(1, Math.round(aMs / 1000));
    const sParts: [number, string][] = [
        [Math.floor(sSeconds / 3600), 'hour'],
        [Math.floor(sSeconds / 60) % 60, 'minute'],
        [sSeconds % 60, 'second'],
    ];
    const sShown = sParts.filter(([aValue]) => aValue).slice(0, 2);
    return sShown.map(([aValue, unit]) => aValue.toLocaleString(aLocale, { style: 'unit', unit, unitDisplay: 'short' })).join(' ');
};
