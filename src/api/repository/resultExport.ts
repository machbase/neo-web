import { getChartRequestFailureDetails, getFileRequestFailure } from '@/utils/fileRequestResult';
import { sqlString } from '@/utils/queryText';
import { sqlExecuteFormatter, type STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { getTqlChart } from './machiot';
import { readStageEntry, type Stage } from './stages';

// The result of a query as a file (#1610). The server makes it of the query, not of the rows on screen: those are the
// first ones, and their fractions are cut at the sixth digit.

export interface ExportFormat {
    /** As COPY names it. */
    id: string;
    name: string;
    /** What its files end in. */
    ending: string;
    /** Text the browser can write too. */
    isText?: true;
    /** An empty text has no place in it. */
    refusesNull?: true;
}

export const EXPORT_FORMATS: readonly ExportFormat[] = [
    { id: 'parquet', name: 'Parquet', ending: '.parquet' },
    { id: 'csv', name: 'CSV', ending: '.csv', isText: true },
    { id: 'tsv', name: 'TSV', ending: '.tsv', isText: true },
    { id: 'jsonl', name: 'JSON Lines', ending: '.jsonl', isText: true },
    { id: 'json', name: 'JSON', ending: '.json', isText: true },
    { id: 'hdf5', name: 'HDF5', ending: '.h5', refusesNull: true },
    { id: 'npy', name: 'NPY', ending: '.npy', refusesNull: true },
    { id: 'npz', name: 'NPZ', ending: '.npz', refusesNull: true },
];

/** What COPY takes: a query, and not one another database runs. */
export const canCopy = ({ text, env }: STATEMENT_TYPE) => !env?.bridge && /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(?:select|with)\b/i.test(text);

export interface ExportTarget {
    stage: Pick<Stage, 'stage' | 'canRead'>;
    /** From the stage's folder. */
    path: string;
    format: ExportFormat;
}

/** The query stands on lines of its own: a comment at its end would take the bracket with it. */
export const copySql = (aSql: string, { stage, path, format }: ExportTarget) =>
    `COPY (\n${aSql.trim().replace(/;\s*$/, '')}\n)\nTO FILE ${sqlString(`@${stage.stage}/${path}`)}\nFORMAT ${format.id.toUpperCase()}`;

/** taken: a file has that name, and COPY never writes over one; unanswered: whether it was made is not known. */
export type ExportResult = { ok: true; /** In bytes; undefined where this account cannot look. */ size?: number; /** How many the server says it wrote. */ rows?: number } | { ok: false; cause: 'taken' | 'unanswered' } | { ok: false; cause: 'refused'; reason: string };

/** `50,000 rows …`, `a row …` or `no rows …`, as the server words what a statement did; undefined for any other word. */
const rowsWritten = (aMessage: unknown) => {
    const sCount = /^(no|a|[\d,]+) rows?\b/.exec(String(aMessage ?? ''))?.[1];
    if (!sCount) return undefined;
    return sCount === 'no' ? 0 : sCount === 'a' ? 1 : Number(sCount.replace(/,/g, ''));
};

/** The engine runs the query to its end and writes the file itself: no row of it comes here. */
export const exportToStage = async (aStatement: STATEMENT_TYPE, aTarget: ExportTarget): Promise<ExportResult> => {
    const { stage, path } = aTarget;
    const look = async () => {
        const sEntry = stage.canRead ? await readStageEntry(stage.stage, path).catch(() => undefined) : undefined;
        return sEntry?.ok ? sEntry.data : undefined;
    };
    if (await look()) return { ok: false, cause: 'taken' };
    // the way the query itself was run: what its `-- env:` lines say goes for the file too
    const sAnswer: any = await getTqlChart(sqlExecuteFormatter(copySql(aStatement.text, aTarget), aStatement.env));
    if (sAnswer?.status === 200 && sAnswer.data?.success) return { ok: true, size: (await look())?.size, rows: rowsWritten(sAnswer.data.data?.rows?.[0]?.[0]) };
    if (getFileRequestFailure(sAnswer)?.transport) return { ok: false, cause: 'unanswered' };
    return { ok: false, cause: 'refused', reason: getChartRequestFailureDetails(sAnswer)?.reason ?? '' };
};
