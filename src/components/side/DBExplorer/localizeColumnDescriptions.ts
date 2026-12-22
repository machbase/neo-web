import type en from '@/i18n/locales/en.json';
import type { TFunction } from 'i18next';
import type { ColumnDescription, FetchCommonType } from './utils';

type Flag = Extract<ColumnDescription, { kind: 'flag' }>['code'];
const flagKeys: Record<Flag, keyof (typeof en)['db-column-flag'] | null> = {
    'tag-name': 'tag-name',
    'base-time': 'base-time',
    'base-distance': 'base-distance',
    summarized: 'summarized',
    meta: 'meta',
    'meta-lsl': 'meta-lsl',
    'meta-usl': 'meta-usl',
    pk: null,
    none: null,
};

/** Only the table rendered by CommonTable receives translated descriptions. */
export function localizeColumnDescriptions(
    { columnInfo, descriptions }: { columnInfo: FetchCommonType; descriptions: ColumnDescription[] },
    t: TFunction
): FetchCommonType {
    return {
        ...columnInfo,
        rows: columnInfo.rows.map((row, index) => {
            const description = descriptions[index];
            const key = description.kind === 'flag' && flagKeys[description.code];
            return key ? [...row.slice(0, 4), t(`db-column-flag.${key}.label`)] : [...row];
        }),
    };
}
