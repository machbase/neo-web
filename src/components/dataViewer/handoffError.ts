import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { BridgeIssue } from '@/components/tagAnalyzer/application/adapters';
import { localizeBridgeError } from '@/components/tagAnalyzer/application/localizeBridgeError';
import type { JsonKeyHandoffIssue } from '@/utils/jsonKeyCatalog';

export type DataViewerHandoffError =
    | { kind: 'json-key'; issue: JsonKeyHandoffIssue }
    | { kind: 'bridge'; issue: BridgeIssue }
    | { kind: 'viewer'; key: 'valid-range' | 'open-analyzer-failed' };

export function localizeDataViewerHandoffError(error: DataViewerHandoffError, t: TFunction): string {
    if (error.kind === 'json-key') {
        const key: keyof (typeof en)['json-handoff'] = error.issue.code;
        return t(`json-handoff.${key}.error`, error.issue.params);
    }
    if (error.kind === 'bridge') return localizeBridgeError(error.issue, t);
    const key: keyof (typeof en)['viewer-controls'] = error.key;
    return t(`viewer-controls.${key}.error`);
}
