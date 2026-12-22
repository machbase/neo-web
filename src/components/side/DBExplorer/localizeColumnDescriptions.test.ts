import i18n from '@/i18n';
import { decodeColumns, E_COLUMN_FLAG, resolveDisplayColumnInfo, resolveTableBaseColumn } from './utils';
import { localizeColumnDescriptions } from './localizeColumnDescriptions';

test('keeps descriptors with duplicate rows across filtering, length normalization and language changes', () => {
    const raw = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], types: [], rows: [
        ['_hidden', 6, 8, E_COLUMN_FLAG.BASETIME],
        ['tag', 5, 8, E_COLUMN_FLAG.TAGNAME],
        ['duplicate', 20, 8, E_COLUMN_FLAG.BASETIME],
        ['duplicate', 6, 8, E_COLUMN_FLAG.BASETIME],
        ['duplicate', 5, 8, 'base distance'],
        ['duplicate', 5, 8, '16777216'],
        ['value', 5, 8, E_COLUMN_FLAG.SUMMARIZED],
        ['meta', 5, 8, E_COLUMN_FLAG.METACOLUMN],
        ['_lsl', 5, 8, E_COLUMN_FLAG.METACOLUMN | E_COLUMN_FLAG.LSL],
        ['usl', 5, 8, E_COLUMN_FLAG.METACOLUMN | E_COLUMN_FLAG.USL],
        ['pk', 5, 8, E_COLUMN_FLAG.PK],
        ['server', 5, 8, 'tag name'],
    ] };
    const original = structuredClone(raw);
    const decoded = decodeColumns(raw);
    const lengths = [{ columns: ['NAME', 'LENGTH'], rows: [['duplicate', 3]], types: [] }];
    const main = resolveDisplayColumnInfo(decoded, lengths, { includeMeta: false, hideHidden: true });
    const meta = resolveDisplayColumnInfo(decoded, lengths, { includeMeta: true, hideHidden: true });
    const computation = structuredClone(main.columnInfo);
    expect(main.columnInfo.rows[1]).toEqual(['duplicate', 'double', 3, 8, 'base distance']);
    expect(main.columnInfo.rows.every(row => row.length === 5)).toBe(true);
    for (const language of ['en', 'ko', 'en']) {
        const t = i18n.getFixedT(language);
        const display = localizeColumnDescriptions(main, t);
        expect(display.rows.map(row => row[4])).toEqual([
            t('db-column-flag.tag-name.label'), t('db-column-flag.base-distance.label'), t('db-column-flag.base-time.label'),
            'base distance', '16777216', t('db-column-flag.summarized.label'), 'PK', 'tag name',
        ]);
        expect(localizeColumnDescriptions(meta, t).rows.map(row => row[4])).toEqual([
            t('db-column-flag.meta.label'), t('db-column-flag.meta-lsl.label'), t('db-column-flag.meta-usl.label'),
        ]);
        expect(resolveTableBaseColumn(main.columnInfo)).toEqual({ name: 'duplicate', isDistance: true });
        expect(main.columnInfo).toEqual(computation);
        expect(raw).toEqual(original);
    }
});
