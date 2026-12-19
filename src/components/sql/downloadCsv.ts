import Papa from 'papaparse';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import type { Grid } from './results';
export function downloadCsv(data: Pick<Grid, 'columns' | 'rows'>, name: string) {
    const raw = Papa.unparse({ fields: data.columns, data: data.rows as any[][] }, { escapeFormulae: true });
    const url = URL.createObjectURL(new Blob(['\uFEFF', raw], { type: 'text/csv;charset=utf-8' }));
    sqlOriginDataDownloader(url, DOWNLOADER_EXTENSION.CSV, name);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
