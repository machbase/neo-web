import type { TFunction } from 'i18next';

// Keep the origin of each message. The server can return the same English text as the editor.
export type SqlDiagnostic =
    | string
    | { kind: 'request-failed' | 'load-failed' | 'cancelled' }
    | { kind: 'missing-database'; name: string };

export function sqlDiagnosticText(diagnostic: SqlDiagnostic, t: TFunction): string {
    if (typeof diagnostic === 'string') return diagnostic;
    switch (diagnostic.kind) {
        case 'missing-database':
            return t('sql-ui.target-database.error', { name: diagnostic.name });
        case 'request-failed':
            return t('file-save.request-failed.error');
        case 'load-failed':
            return t('line-chart.load-failed.error');
        case 'cancelled':
            return t('worksheet-result.cancelled.message');
    }
}
