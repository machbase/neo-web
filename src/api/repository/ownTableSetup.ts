import { findOwnTable, NoAnswerError, ownTable, readRows, runStatement, StatementError, type CatalogEntry } from './sysTable';
import { TABLE_COLUMN_TYPE } from '@/utils/constants';

// Making a table the workspace screens need (#1610), in the schema of the account signed in, a step at a time: can it be made, the table, its indexes,
// is it what it should be, and the use it was made for. A table that is there already is only checked, never changed
// or dropped; more columns than are needed are fine, as a table an earlier version made has. The one exception is a
// column the spec calls optional: it is added to a table an earlier version made, and done without when it cannot be.

export interface OwnTableSpec {
    name: string;
    /** optional: added later than the table's first version; what is kept does not need it. */
    columns: readonly { name: string; type: string; rule?: string; optional?: boolean }[];
    indexes: readonly { name: string; columns: readonly string[]; unique?: boolean }[];
}

const pathOf = (aSpec: OwnTableSpec) => ownTable(aSpec.name);

const createTable = (aSpec: OwnTableSpec) => {
    const sName = Math.max(...aSpec.columns.map((aColumn) => aColumn.name.length));
    const sType = Math.max(...aSpec.columns.map((aColumn) => aColumn.type.length));
    const sColumns = aSpec.columns.map(({ name, type, rule }) => `    ${name.padEnd(sName)}  ${rule ? `${type.padEnd(sType)}  ${rule}` : type}`);
    return `CREATE TABLE IF NOT EXISTS ${pathOf(aSpec)} (\n${sColumns.join(',\n')}\n)`;
};
const createIndex = (aSpec: OwnTableSpec, { name, columns, unique }: OwnTableSpec['indexes'][number]) =>
    `CREATE ${unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${name} ON ${pathOf(aSpec)} (${columns.join(', ')})`;

/** What is run to make it, to read and to copy. */
export const setupSql = (aSpec: OwnTableSpec) =>
    [createTable(aSpec), ...aSpec.indexes.map((aIndex) => createIndex(aSpec, aIndex))].map((aSql) => `${aSql};`).join('\n');

/** A column or an index that is not as it should be. */
export interface ShapeDiff {
    name: string;
    expected: string;
    /** Empty when it is not there. */
    found: string;
}

/** What a step found, for the screen to put in words. */
export type SetupNote = 'name-taken' | 'name-free' | 'present' | 'skipped' | 'works' | { columns: number; indexes: number };
/** Why a step stopped, when it was not the server that said so. */
export type SetupProblem = 'table-missing' | 'not-read' | 'not-removed' | 'no-response' | { columns: number; indexes: number };

/** A refusal of our own, which the screen puts in words. */
export class SetupError extends StatementError {
    constructor(
        readonly problem: SetupProblem,
        aReason: string,
    ) {
        super(aReason);
    }
}

export interface SetupStep {
    /** pass: nothing to do; unknown: no answer came, so whether it was done is not known. */
    state: 'wait' | 'run' | 'ok' | 'pass' | 'fail' | 'unknown';
    ms: number;
    /** What it found; none until it is done. A string is a name, shown as it is. */
    note?: string | { found: SetupNote };
}

/** The steps, in order. */
export const SETUP = { check: 0, table: 1, indexes: 2, shape: 3, use: 4 } as const;

export interface SetupFailure {
    /** The step it stopped at. */
    at: number;
    /** shape: the table there has another structure, see `diffs`. */
    cause: 'refused' | 'unanswered' | 'shape';
    reason: string;
    /** Absent when `reason` is the server's own. */
    problem?: SetupProblem;
    diffs: ShapeDiff[];
}
export type SetupReport = (aSteps: SetupStep[]) => void;
export type SetupResult<T> = { ok: true; steps: SetupStep[]; data: T } | { ok: false; steps: SetupStep[]; failure: SetupFailure };

/** 5 → VARCHAR. An engine's new type keeps its number. */
const typeName = (aCode: number) => TABLE_COLUMN_TYPE.find(({ key }) => key === Number(aCode))?.value ?? `type ${aCode}`;

const inTable = ({ id, databaseId }: CatalogEntry, aAlias = '') => `${aAlias}TABLE_ID = ${id} AND ${aAlias}DATABASE_ID = ${databaseId}`;

/** The columns of the spec the table lacks, or has as another type. */
const compareColumns = async (aSpec: OwnTableSpec, aTable: CatalogEntry) => {
    const sColumns = new Map(
        (await readRows(`SELECT NAME, TYPE, LENGTH FROM M$SYS_COLUMNS WHERE ${inTable(aTable)}`)).map(([aName, aType, aLength]) => [
            aName,
            { type: typeName(aType), length: Number(aLength) },
        ]),
    );
    const diffsOf = (aColumns: OwnTableSpec['columns']) =>
        aColumns.flatMap(({ name, type }): ShapeDiff[] => {
            const [, sType, sLength] = /^(\w+)(?:\((\d+)\))?$/.exec(type) as RegExpExecArray;
            const sFound = sColumns.get(name);
            // a longer text column holds what is written too
            if (sFound?.type === sType && (!sLength || sFound.length >= Number(sLength))) return [];
            return [{ name, expected: type, found: sFound ? `${sFound.type}${sFound.type === 'VARCHAR' ? `(${sFound.length})` : ''}` : '' }];
        });
    return { columns: diffsOf(aSpec.columns.filter(({ optional }) => !optional)), optional: diffsOf(aSpec.columns.filter(({ optional }) => optional)) };
};

/** What the table that is there lacks of what is needed. */
const compareShape = async (aSpec: OwnTableSpec, aTable: CatalogEntry) => {
    const sColumns = await compareColumns(aSpec, aTable);
    const sIndexes = new Map<string, string[]>();
    const sIndexRows = await readRows(
        'SELECT I.NAME AS INDEX_NAME, C.NAME AS COLUMN_NAME FROM M$SYS_INDEXES I, M$SYS_INDEX_COLUMNS C' +
            ` WHERE I.DATABASE_ID = C.DATABASE_ID AND I.TABLE_ID = C.TABLE_ID AND I.ID = C.INDEX_ID AND ${inTable(aTable, 'I.')}`,
    );
    for (const [aName, aColumn] of sIndexRows) sIndexes.set(aName, [...(sIndexes.get(aName) ?? []), aColumn]);
    const indexes = aSpec.indexes.flatMap(({ name, columns: aNeeded }): ShapeDiff[] => {
        const sFound = sIndexes.get(name);
        // the catalog does not say their order on every version
        if (sFound && [...sFound].sort().join() === [...aNeeded].sort().join()) return [];
        return [{ name, expected: aNeeded.join(', '), found: sFound?.join(', ') ?? '' }];
    });
    return { ...sColumns, indexes };
};

const presentOptional = (aSpec: OwnTableSpec, aLacking: readonly ShapeDiff[]) =>
    aSpec.columns.filter(({ name, optional }) => optional && !aLacking.some((aDiff) => aDiff.name === name)).map(({ name }) => name);

/** The optional columns the table has. */
export const optionalColumns = async (aSpec: OwnTableSpec, aTable: CatalogEntry): Promise<string[]> => presentOptional(aSpec, (await compareColumns(aSpec, aTable)).optional);

/** Adds the optional columns a table of ours does not have yet. Answers those it has then: one that was refused is done without. */
export const addOptionalColumns = async (aSpec: OwnTableSpec, aTable: CatalogEntry): Promise<string[]> => {
    const { columns, optional } = await compareColumns(aSpec, aTable);
    // another structure: not ours to add to
    const sMissing = columns.length ? [] : optional.filter(({ found }) => !found);
    if (!sMissing.length) return presentOptional(aSpec, optional);
    for (const { name, expected } of sMissing) {
        try {
            // one at a time: the engine takes no list
            await runStatement(`ALTER TABLE ${pathOf(aSpec)} ADD COLUMN (${name} ${expected})`);
        } catch (aError) {
            // another window may have added it meanwhile: the catalog tells
            if (!(aError instanceof StatementError)) throw aError;
        }
    }
    return optionalColumns(aSpec, aTable);
};

const plural = (aNumber: number, aOne: string, aMany = `${aOne}s`) => `${aNumber} ${aNumber === 1 ? aOne : aMany}`;
const countText = (aColumns: number, aIndexes: number) =>
    [aColumns && plural(aColumns, 'column'), aIndexes && plural(aIndexes, 'index', 'indexes')].filter(Boolean).join(' and ');

class ShapeError extends Error {
    constructor(
        readonly diffs: ShapeDiff[],
        readonly problem: { columns: number; indexes: number },
    ) {
        super(`${countText(problem.columns, problem.indexes)} ${diffs.length === 1 ? 'is' : 'are'} not as needed.`);
    }
}

/**
 * Makes sure the table is there and is what it should be, then does `aUse` as the last step (it answers its data and a
 * note). `aReport` is told of every change. Rejects only when a request was cancelled with its session.
 */
export const setUpOwnTable = async <T>(aSpec: OwnTableSpec, aUse: () => Promise<{ data: T; note: string | { found: SetupNote } }>, aReport?: SetupReport): Promise<SetupResult<T>> => {
    const sSteps: SetupStep[] = Object.values(SETUP).map(() => ({ state: 'wait', ms: 0 }));
    let sAt: number = SETUP.check;
    const put = (aStep: SetupStep) => {
        sSteps[sAt] = aStep;
        aReport?.([...sSteps]);
    };
    /** Does a step and says how it went. A step answers what it found, or that there was nothing to do. */
    const step = async <R extends { note: string | { found: SetupNote }; pass?: boolean }>(aIndex: number, aWork: () => Promise<R>): Promise<R> => {
        sAt = aIndex;
        put({ state: 'run', ms: 0 });
        const sStart = performance.now();
        const took = () => performance.now() - sStart;
        try {
            const sDone = await aWork();
            put({ state: sDone.pass ? 'pass' : 'ok', ms: sDone.pass ? 0 : took(), note: sDone.note });
            return sDone;
        } catch (aError) {
            const sUnanswered = aError instanceof NoAnswerError;
            put({ state: sUnanswered ? 'unknown' : 'fail', ms: sUnanswered ? 0 : took() });
            throw aError;
        }
    };

    try {
        const { found } = await step(SETUP.check, async () => {
            const sFound = await findOwnTable(aSpec.name);
            return { found: sFound, note: { found: sFound ? ('name-taken' as const) : ('name-free' as const) } };
        });
        await step(SETUP.table, async () => {
            if (found) return { pass: true, note: { found: 'present' } };
            await runStatement(createTable(aSpec));
            return { note: aSpec.name };
        });
        await step(SETUP.indexes, async () => {
            let sMissing = aSpec.indexes;
            if (found) {
                const sDiff = await compareShape(aSpec, found);
                // another structure: not ours to add to
                if (sDiff.columns.length) return { pass: true, note: { found: 'skipped' } };
                if (sDiff.optional.length) await addOptionalColumns(aSpec, found);
                sMissing = aSpec.indexes.filter(({ name }) => sDiff.indexes.some((aIndex) => aIndex.name === name && !aIndex.found));
                if (!sMissing.length) return { pass: true, note: { found: 'present' } };
            }
            for (const sIndex of sMissing) await runStatement(createIndex(aSpec, sIndex));
            return { note: sMissing.map(({ name }) => name.replace(aSpec.name, '')).join(', ') };
        });
        await step(SETUP.shape, async () => {
            const sTable = await findOwnTable(aSpec.name);
            if (!sTable) throw new SetupError('table-missing', 'The table is not there any more.');
            const { columns, optional, indexes } = await compareShape(aSpec, sTable);
            const sDiffs = [...columns, ...indexes];
            if (sDiffs.length) throw new ShapeError(sDiffs, { columns: columns.length, indexes: indexes.length });
            return { note: { found: { columns: aSpec.columns.length - optional.length, indexes: aSpec.indexes.length } } };
        });
        const { data } = await step(SETUP.use, aUse);
        return { ok: true, steps: sSteps, data };
    } catch (aError) {
        const sShape = aError instanceof ShapeError;
        if (!sShape && !(aError instanceof StatementError)) throw aError;
        const cause = sShape ? 'shape' : aError instanceof NoAnswerError ? 'unanswered' : 'refused';
        const problem = aError instanceof ShapeError || aError instanceof SetupError ? aError.problem : (aError as StatementError).reason ? undefined : 'no-response';
        return { ok: false, steps: sSteps, failure: { at: sAt, cause, reason: aError.message, problem, diffs: sShape ? aError.diffs : [] } };
    }
};
