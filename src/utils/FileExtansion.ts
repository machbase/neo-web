import { getId } from '.';
import { createEmptyDshDocument } from '@/features/tabs/codecs/dshCodec';

// Default contents of a new .wrk / .taz / .dsh file (New file). The name rule lives in src/utils/fileName.ts.
// WRK
export const FileWrkDfltVal = {
    data: [
        {
            contents: '',
            height: 200,
            id: getId(),
            lang: [
                ['markdown', 'Markdown'],
                ['SQL', 'SQL'],
                ['javascript', 'TQL'],
            ],
            minimal: false,
            result: '',
            status: true,
            type: 'mrk',
        },
    ],
};
// TAZ
export const FileTazDfltVal = { id: getId(), type: 'new', name: 'new', path: '', code: '', panels: [], range_bgn: '', range_end: '', sheet: [], savedCode: false };
// DSH
export const FileDshDfltVal = { dashboard: createEmptyDshDocument() };
