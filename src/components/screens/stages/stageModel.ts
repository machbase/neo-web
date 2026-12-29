import type { TFunction } from 'i18next';
import { isInstant, isLocalTime, type StageColumn } from '@/api/repository/stages';
import type { CatalogRows } from '@/api/repository/catalog';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import type { StageFileRef } from '@/recoil/stages';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { formatNanos } from '../catalog/catalogModel';

// The words for a stage's files (#1610), and their rows as they are shown.

/** A stage of this account goes by its name alone. */
export const stageLabel = (aStage: string) => {
    const sAt = aStage.indexOf('.');
    return aStage.slice(0, sAt).toUpperCase() === String(getUserName() ?? '').toUpperCase() ? aStage.slice(sAt + 1) : aStage;
};

/** SYS and the stage's owner rename it, give permissions on it and drop it. */
export const canManageStage = (aStage: string) => isCurUserEqualAdmin() || stageLabel(aStage) !== aStage;

/** Why a stage could not be read, in the reader's words where the server said nothing. */
export const failureText = ({ reason, unanswered }: { reason: string; unanswered?: boolean }, t: TFunction) => (unanswered ? t('workspace.no-response.error') : reason);

export const isSameFile = (a: StageFileRef | null | undefined, b: StageFileRef | null | undefined) => !!a && !!b && a.stage === b.stage && a.path === b.path;

/** The file's extension, for its icon and for a format READ does not know; a compressed text's is the text's own. */
export const extensionOf = (aPath: string) => {
    const sName = aPath.slice(aPath.lastIndexOf('/') + 1).replace(/\.(gz|gzip|zst|zstd)$/i, '');
    return sName.includes('.') ? sName.slice(sName.lastIndexOf('.') + 1).toLowerCase() : '';
};

/** What a query that reads the file is called: `sub/motor.csv.gz` as `motor.sql`. */
export const queryName = (aPath: string) => {
    const sName = aPath.slice(aPath.lastIndexOf('/') + 1).replace(/\.(gz|gzip|zst|zstd)$/i, '');
    return `${sName.replace(/(?!^)\.[^.]+$/, '')}.sql`;
};

/** A column's type by the name it has in a table, as Import data calls it. */
export const typeText = (aColumn: StageColumn) => {
    const { type } = aColumn;
    if (isInstant(aColumn) || isLocalTime(aColumn) || /^date$/i.test(type)) return 'DATETIME';
    if (/int/i.test(type)) return 'LONG';
    if (/^(double|float|decimal)/i.test(type)) return 'DOUBLE';
    return /^json$/i.test(type) ? 'JSON' : 'VARCHAR';
};

export const timeColumns = (aColumns: readonly StageColumn[]) => aColumns.filter((aColumn) => isInstant(aColumn) || isLocalTime(aColumn));
/** The columns worth charting: a measured value is more often a fraction than a whole number. */
export const numberColumns = (aColumns: readonly StageColumn[]) => {
    const isFraction = ({ type }: StageColumn) => /^(double|float|decimal)/i.test(type);
    return aColumns.filter(({ type }) => isNumericType(type)).sort((a, b) => Number(isFraction(b)) - Number(isFraction(a)));
};

/** Times as a table's are shown, so that the filter and the statistics work on what is on screen. */
export const shownRows = ({ columns, types, rows }: CatalogRows) => {
    const sColumns = columns.map((name, i): StageColumn => ({ name, type: types[i] }));
    const sShow = sColumns.map((aColumn) =>
        isInstant(aColumn) ? formatNanos : isLocalTime(aColumn) ? (aCell: unknown) => String(aCell).replace(/(\d{3})(000){1,2}$/, '$1') : undefined,
    );
    return { columns: sColumns, rows: rows.map((aRow) => aRow.map((aCell, i) => (aCell === null ? null : (sShow[i]?.(aCell) ?? aCell)))) };
};
