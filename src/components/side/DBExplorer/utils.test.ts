import { isArrayTypeColumn } from '@/utils/arrayValue';
import { getColumnType, isNumberTypeColumn, isStringTypeColumn } from '@/utils/dashboardUtil';
import { TABLE_COLUMN_TYPE as publicColumnTypes, DB_NUMBER_TYPE as publicNumbers } from '@/public-dashboard/utils/constants';
import {
    buildDatabaseNodeList,
    filterVisibleTableRows,
    buildDataViewerColumnConfigFromColumnRows,
    buildDisplayColumnInfo,
    formatDisplayColumnType,
    decodeColumns,
    buildDropObjectQuery,
    buildQualifiedTableName,
    buildRetentionQuery,
    CheckIndexFlag,
    describeTablePrivilege,
    E_COLUMN_FLAG,
    formatTableBaseExtent,
    GettColumnFlag,
    parseTablePrivilege,
    resolveDisplayColumnInfo,
    resolveTableBaseColumn,
} from './utils';

const DATETIME_TYPE = 6;
const DOUBLE_TYPE = 20;

describe('buildQualifiedTableName', () => {
    test('always qualifies with the database, even for the current user on the current DB', () => {
        expect(
            buildQualifiedTableName({
                dbName: 'MACHBASEDB',
                userName: 'SYS',
                tableName: 'TAG',
                databaseId: 1,
                currentUserName: 'SYS',
            })
        ).toBe('MACHBASEDB.SYS.TAG');
    });

    test('qualifies a table owned by someone else the same way', () => {
        expect(
            buildQualifiedTableName({
                dbName: 'MACHBASEDB',
                userName: 'USER',
                tableName: 'TAG',
                databaseId: 1,
                currentUserName: 'SYS',
            })
        ).toBe('MACHBASEDB.USER.TAG');
    });

    test('keeps a table in a second database distinct from a same-named one in the first', () => {
        expect(
            buildQualifiedTableName({
                dbName: 'FACTORY_A',
                userName: 'SYS',
                tableName: 'ATABLE',
                databaseId: 2,
                currentUserName: 'SYS',
            })
        ).toBe('FACTORY_A.SYS.ATABLE');
    });

    test('falls back to the parts it has rather than emitting an empty segment', () => {
        expect(
            buildQualifiedTableName({
                dbName: '',
                userName: 'SYS',
                tableName: 'TAG',
                databaseId: -1,
                currentUserName: 'SYS',
            })
        ).toBe('SYS.TAG');
    });
});

describe('buildRetentionQuery', () => {
    // Measured on engine dev-4158, MACHBASEDB (id 1) and FACTORY_A (id 2) each holding a
    // `SYS.DEMO_TAG`: `V$RETENTION_JOB` carries `DATABASE_ID`/`DATABASE_NAME` and returns both
    // jobs whatever the session is, so the statement — not the session — has to say which
    // database is meant.
    test('scopes the job view by DATABASE_ID when the server has logical databases', () => {
        const sQuery = buildRetentionQuery({ tableName: 'DEMO_TAG', userName: 'SYS', databaseId: '2' });

        expect(sQuery).toContain("table_name=upper('DEMO_TAG')");
        expect(sQuery).toContain("user_name=upper('SYS')");
        expect(sQuery).toContain('and DATABASE_ID=2');
    });

    test('accepts the id as a number as well as text', () => {
        expect(buildRetentionQuery({ tableName: 'T', userName: 'SYS', databaseId: 1073741825 })).toContain(
            'and DATABASE_ID=1073741825'
        );
    });

    test('leaves the statement unscoped on a server without logical databases', () => {
        // There the column does not exist, and the view is scoped to the session anyway.
        expect(buildRetentionQuery({ tableName: 'T', userName: 'SYS' })).not.toContain('DATABASE_ID');
    });

    test.each([['-1'], [''], ['   '], ['2 or 1=1'], ['MACHBASEDB']])(
        'drops the condition rather than interpolating %p',
        (aId) => {
            expect(buildRetentionQuery({ tableName: 'T', userName: 'SYS', databaseId: aId })).not.toContain(
                'DATABASE_ID'
            );
        }
    );
});

describe('buildDropObjectQuery', () => {
    test('uses DROP VIEW without CASCADE for VIEW objects (flag 7)', () => {
        expect(
            buildDropObjectQuery({
                tableType: 7,
                dbName: 'MACHBASEDB',
                userName: 'USER',
                tableName: 'V1',
                cascade: true,
            })
        ).toBe('DROP VIEW MACHBASEDB.USER.V1');
    });

    test('appends CASCADE for TAG objects (flag 6) when cascade is true', () => {
        expect(
            buildDropObjectQuery({
                tableType: 6,
                dbName: 'MACHBASEDB',
                userName: 'USER',
                tableName: 'T1',
                cascade: true,
            })
        ).toBe('DROP TABLE MACHBASEDB.USER.T1 CASCADE');
    });

    test('omits CASCADE for TAG objects (flag 6) when cascade is false', () => {
        expect(
            buildDropObjectQuery({
                tableType: 6,
                dbName: 'MACHBASEDB',
                userName: 'USER',
                tableName: 'T1',
                cascade: false,
            })
        ).toBe('DROP TABLE MACHBASEDB.USER.T1');
    });

    test('uses plain DROP TABLE for LOG objects (flag 0) since the call site never enables cascade for them', () => {
        expect(
            buildDropObjectQuery({
                tableType: 0,
                dbName: 'MACHBASEDB',
                userName: 'USER',
                tableName: 'NM',
                cascade: false,
            })
        ).toBe('DROP TABLE MACHBASEDB.USER.NM');
    });

    test('names the database the row belongs to, not the one the session is in', () => {
        // Measured on v8.7: with ZZDROPTEST present in both databases, `DROP TABLE SYS.ZZDROPTEST`
        // issued for the FACTORY_A row deleted the MACHBASEDB one. The two-part form resolves
        // against the current database, so the database part is what keeps the drop honest.
        expect(
            buildDropObjectQuery({
                tableType: 0,
                dbName: 'FACTORY_A',
                userName: 'SYS',
                tableName: 'ZZDROPTEST',
                cascade: false,
            })
        ).toBe('DROP TABLE FACTORY_A.SYS.ZZDROPTEST');
    });

    test('builds nothing when the database is unknown, rather than a two-part DROP', () => {
        // `DROP TABLE USER.NM` resolves against whichever database the session is in, so it
        // would delete that database's copy of a table the tree showed under another one.
        expect(
            buildDropObjectQuery({
                tableType: 0,
                dbName: '',
                userName: 'USER',
                tableName: 'NM',
                cascade: false,
            })
        ).toBe('');
    });
});

describe('GettColumnFlag', () => {
    test('labels a datetime BASETIME column as base time', () => {
        expect(GettColumnFlag(E_COLUMN_FLAG.BASETIME, DATETIME_TYPE)).toBe('base time');
    });

    test('labels a non-datetime (double) BASETIME column as base distance', () => {
        // base distance and base time share the BASETIME flag; the double TYPE disambiguates them.
        expect(GettColumnFlag(E_COLUMN_FLAG.BASETIME, DOUBLE_TYPE)).toBe('base distance');
    });

    test('defaults to base time when the column type is unknown', () => {
        expect(GettColumnFlag(E_COLUMN_FLAG.BASETIME)).toBe('base time');
    });

    test('keeps other flag labels regardless of type', () => {
        expect(GettColumnFlag(E_COLUMN_FLAG.TAGNAME, DOUBLE_TYPE)).toBe('tag name');
        expect(GettColumnFlag(E_COLUMN_FLAG.SUMMARIZED, DOUBLE_TYPE)).toBe('summarized');
    });
});

describe('buildDisplayColumnInfo', () => {
    test('shows base distance for a double basetime-flagged column (odometer base distance)', () => {
        const displayColumnInfo = buildDisplayColumnInfo(decodeColumns({
            columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'],
            rows: [
                ['NAME', 5, 32, E_COLUMN_FLAG.TAGNAME],
                ['ODOMETER_M', DOUBLE_TYPE, 8, E_COLUMN_FLAG.BASETIME],
                ['VALUE', DOUBLE_TYPE, 8, E_COLUMN_FLAG.SUMMARIZED],
            ],
            types: ['string', 'number', 'number', 'number'],
        }));

        const descByName = new Map(displayColumnInfo.rows.map((row) => [String(row[0]), row[4]]));
        expect(descByName.get('ODOMETER_M')).toBe('base distance');
        expect(descByName.get('NAME')).toBe('tag name');
    });

    test('still shows base time for a datetime basetime-flagged column', () => {
        const displayColumnInfo = buildDisplayColumnInfo(decodeColumns({
            columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'],
            rows: [['TS', DATETIME_TYPE, 8, E_COLUMN_FLAG.BASETIME]],
            types: ['string', 'number', 'number', 'number'],
        }));

        expect(displayColumnInfo.rows[0][4]).toBe('base time');
    });
});

describe('catalog column types and lengths', () => {
    const raw = {
        columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'],
        rows: [
            ['V', 173, 32, 0], ['W', 173, 1024, 0], ['ID', 8, 4, 0], ['BODY', 5, 32, 0], ['A', 145, 32, 0],
        ],
        types: ['string', 'int32', 'int32', 'int32'],
    };
    const desc = {
        columns: ['NAME', 'TYPE', 'LENGTH'],
        rows: [
            ['ID', 'integer', 11], ['A', 'int32_array', 32], ['W', 'vector', 1024], ['BODY', 'varchar', 32], ['V', 'vector', 32],
        ],
        types: ['string', 'string', 'int32'],
    };
    test.each([true, false])('keeps dimension separate from bytes with logical lengths = %s', (haveDesc) => {
        const original = structuredClone(raw);
        const expected = [
            ['V', 'vector[32]', 32, 128, ''], ['W', 'vector[1024]', 1024, 4096, ''],
            ['ID', 'integer', haveDesc ? 11 : 4, 4, ''], ['BODY', 'varchar', 32, 32, ''], ['A', 'integer[32]', 32, 128, ''],
        ];
        expect(buildDisplayColumnInfo(decodeColumns(raw), haveDesc ? desc : undefined).rows).toEqual(expected);
        const resolved = resolveDisplayColumnInfo(decodeColumns(raw), haveDesc ? [desc] : [], { includeMeta: false, hideHidden: true });
        expect(resolved.columnInfo.rows).toEqual(expected);
        expect(resolved.status).toBe(haveDesc ? 'complete' : 'missing');
        expect(raw).toEqual(original);
    });

    test.each(['', '   ', null, undefined, 0, -1, NaN, Infinity, 1.5])(
        'uses the description dimension when the catalog VECTOR length is %p', (length) => {
            const column = { ...raw, rows: [['V', 173, length, 0]] };
            expect(buildDisplayColumnInfo(decodeColumns(column), desc).rows).toEqual([['V', 'vector[32]', 32, 128, '']]);
        }
    );

    test.each([
        ['', ''], ['   ', ''], [null, ''], [undefined, ''], [0, 0], [-1, -1], [NaN, ''], [Infinity, ''], [1.5, 1.5],
    ])('leaves VECTOR bytes empty when dimension %p has no valid description', (length, logicalLength) => {
        const column = { ...raw, rows: [['V', 173, length, 0]] };
        expect(buildDisplayColumnInfo(decodeColumns(column)).rows).toEqual([['V', 'vector', logicalLength, '', '']]);
    });

    // issue #1610 — an array's LENGTH is its element count, not its size
    test.each([
        [137, 'short[8]', 16], [141, 'ushort[8]', 16], [145, 'integer[8]', 32], [149, 'uinteger[8]', 32],
        [153, 'long[8]', 64], [157, 'ulong[8]', 64], [161, 'float[8]', 32], [165, 'double[8]', 64], [169, 'decimal[8]', ''],
    ])('ARRAY type %i says how many it holds and their bytes', (type, name, bytes) => {
        const column = { ...raw, rows: [['A', type, 8, 0]] };
        expect(buildDisplayColumnInfo(decodeColumns(column)).rows).toEqual([['A', name, 8, bytes, '']]);
        expect(formatDisplayColumnType(type, 8)).toBe(name);
    });

    test.each([['', ''], [0, 0], [-1, -1]])('an ARRAY whose length reads %p takes the described one, or says none', (length, shown) => {
        const column = { ...raw, rows: [['A', 145, length, 0]] };
        expect(buildDisplayColumnInfo(decodeColumns(column), desc).rows).toEqual([['A', 'integer[32]', 32, 128, '']]);
        expect(buildDisplayColumnInfo(decodeColumns(column)).rows).toEqual([['A', 'integer[]', shown, '', '']]);
    });

    test('uses the catalog dimension for type and bytes when both sources provide one', () => {
        const column = { ...raw, rows: [['V', 173, 1024, 0]] };
        expect(buildDisplayColumnInfo(decodeColumns(column), desc).rows).toEqual([['V', 'vector[1024]', 32, 4096, '']]);
    });

    test('decodes numeric strings, preserves unknown codes and lowercases text types', () => {
        const { rows } = buildDisplayColumnInfo(decodeColumns({ ...raw, rows: [['V', '173', '32', 0], ['X', 999, 8, 0], ['S', 'CUSTOM', 12, 0]] }));
        expect(rows).toEqual([['V', 'vector[32]', 32, 128, ''], ['X', 'unknown (999)', 8, 8, ''], ['S', 'custom', 12, 12, '']]);
    });

    test('recognizes VECTOR without treating it as a chart scalar or an ARRAY', () => {
        expect(getColumnType(173)).toBe('vector');
        expect(isNumberTypeColumn(173)).toBe(false);
        expect(isStringTypeColumn(173)).toBe(false);
        expect(isArrayTypeColumn(173)).toBe(false);
        expect(publicColumnTypes.find(({ key }) => key === 173)?.value).toBe('VECTOR');
        expect(publicNumbers).not.toContain('VECTOR');
    });
});

describe('CheckIndexFlag', () => {
    test.each([[8, 'BTREE'], [3, 'REDBLACK'], [undefined, 'REDBLACK']] as const)(
        'decodes index type 8 on table type %p', (tableType, label) => {
            expect(CheckIndexFlag(8, tableType)).toBe(label);
        }
    );

    test.each([
        [1, 'BITMAP'], [2, 'KEYWORD'], [3, 'REDBLACK'], [6, 'LSM'], [9, 'KEYWORD_LSM'], [11, 'TAG'],
        [13, 'HNSW'], [14, 'BM25'], [15, 'IVF'], [99, ''],
    ] as const)('decodes index type %i independently of the table type', (code, label) => {
        expect(CheckIndexFlag(code, 8)).toBe(label);
        expect(CheckIndexFlag(code)).toBe(label);
    });
});

describe('buildDataViewerColumnConfigFromColumnRows', () => {
    test('resolves the base column from a base distance display desc', () => {
        expect(
            buildDataViewerColumnConfigFromColumnRows([
                ['NAME', 'varchar', 32, 32, 'tag name'],
                ['ODOMETER_M', 'double', 8, 8, 'base distance'],
                ['VALUE', 'double', 8, 8, 'summarized'],
            ])
        ).toEqual({
            tagColumn: 'NAME',
            timeColumn: 'ODOMETER_M',
            valueColumn: 'VALUE',
            metaTagColumn: 'NAME',
        });
    });

    test('uses TAG table flags before hard-coded column names', () => {
        expect(
            buildDataViewerColumnConfigFromColumnRows([
                ['TAG_NAME', 5, 40, 0, E_COLUMN_FLAG.TAGNAME],
                ['TS', 6, 8, 1, E_COLUMN_FLAG.BASETIME],
                ['READING', 20, 8, 2, E_COLUMN_FLAG.SUMMARIZED],
            ])
        ).toEqual({
            tagColumn: 'TAG_NAME',
            timeColumn: 'TS',
            valueColumn: 'READING',
            metaTagColumn: 'TAG_NAME',
        });
    });

    test('falls back to column order when flags are not available', () => {
        expect(
            buildDataViewerColumnConfigFromColumnRows([
                ['MY_NAME', 5, 40],
                ['MY_TIME', 6, 8],
                ['MY_VALUE', 20, 8],
            ])
        ).toEqual({
            tagColumn: 'MY_NAME',
            timeColumn: 'MY_TIME',
            valueColumn: 'MY_VALUE',
            metaTagColumn: 'MY_NAME',
        });
    });

    test('uses safe defaults when column rows are unavailable', () => {
        expect(buildDataViewerColumnConfigFromColumnRows(undefined)).toEqual({
            tagColumn: 'NAME',
            timeColumn: 'TIME',
            valueColumn: 'VALUE',
            metaTagColumn: 'NAME',
        });
    });
});

describe('parseTablePrivilege / describeTablePrivilege', () => {
    test('reads the v8.7 int64 bitmask straight through', () => {
        // The crash this guards: PRIV became a number, and `.split('|')` on a number throws
        // inside render, taking the whole explorer down rather than one badge.
        expect(parseTablePrivilege(1)).toBe(1);
        expect(parseTablePrivilege(575)).toBe(575);
    });

    test('still reads the older "<mask>|<label>" string form', () => {
        expect(parseTablePrivilege('3|SELECT, INSERT')).toBe(3);
        expect(parseTablePrivilege('3')).toBe(3);
    });

    test('answers 0 — no privileges — for anything it cannot read', () => {
        expect(parseTablePrivilege('')).toBe(0);
        expect(parseTablePrivilege(null)).toBe(0);
        expect(parseTablePrivilege(undefined)).toBe(0);
        expect(parseTablePrivilege('nonsense')).toBe(0);
        expect(parseTablePrivilege(NaN)).toBe(0);
    });

    test('spells out the granted privileges from the mask', () => {
        expect(describeTablePrivilege(1)).toBe('SELECT');
        expect(describeTablePrivilege(3)).toBe('SELECT, INSERT');
        expect(describeTablePrivilege(15)).toBe('SELECT, INSERT, DELETE, UPDATE');
        expect(describeTablePrivilege(0)).toBe('');
    });

    test('a numeric PRIV never throws where the old parser did', () => {
        expect(() => describeTablePrivilege(575)).not.toThrow();
        expect(describeTablePrivilege(575)).toContain('SELECT');
    });
});

describe('buildDropObjectQuery refuses a name it cannot fully qualify', () => {
    /**
     * A two-part name resolves against the current database, so `DROP TABLE SYS.ATABLE` issued
     * for a FACTORY_A row deletes MACHBASEDB's copy — measured. buildQualifiedTableName
     * shortens rather than emitting an empty segment, so an empty dbName used to degrade into
     * exactly that statement, and the confirmation modal showed the same shortened label.
     */
    test('an empty database name yields no statement at all', () => {
        expect(
            buildDropObjectQuery({ tableType: 6, dbName: '', userName: 'SYS', tableName: 'ATABLE', cascade: false })
        ).toBe('');
    });

    test('a missing owner is refused for the same reason', () => {
        expect(
            buildDropObjectQuery({ tableType: 6, dbName: 'FACTORY_A', userName: '', tableName: 'ATABLE', cascade: false })
        ).toBe('');
    });

    test('a fully qualified row still drops, cascade and all', () => {
        expect(
            buildDropObjectQuery({ tableType: 6, dbName: 'FACTORY_A', userName: 'SYS', tableName: 'ATABLE', cascade: true })
        ).toBe('DROP TABLE FACTORY_A.SYS.ATABLE CASCADE');
    });

    test('a view is refused on the same rule', () => {
        expect(
            buildDropObjectQuery({ tableType: 7, dbName: '', userName: 'SYS', tableName: 'AVIEW', cascade: false })
        ).toBe('');
    });
});

describe('buildDatabaseNodeList', () => {
    // V$DATABASES as the live v8.7 server reports it, in DATABASE_ID order.
    const CATALOGUE = [{ name: 'MACHBASEDB' }, { name: 'FACTORY_A' }, { name: 'MOUNT_DDD' }];

    test('an administrator sees every database, including one holding no tables', () => {
        // The whole point: `CREATE DATABASE FACTORY_B` used to leave no trace in the UI, because
        // the node list was derived from table rows and a new database has none.
        expect(
            buildDatabaseNodeList({
                catalogue: [...CATALOGUE, { name: 'FACTORY_B' }],
                connectable: undefined,
                tableRowDbNames: ['MACHBASEDB', 'MACHBASEDB'],
            })
        ).toEqual(['MACHBASEDB', 'FACTORY_A', 'MOUNT_DDD', 'FACTORY_B']);
    });

    test('a non-admin sees the databases they may connect to, tables or not', () => {
        // KEV with CONNECT on FACTORY_A but no table grants there: the database is still theirs
        // to open, so it gets a node even though the table query returned nothing for it.
        expect(
            buildDatabaseNodeList({
                catalogue: CATALOGUE,
                connectable: ['MACHBASEDB', 'FACTORY_A'],
                tableRowDbNames: ['MACHBASEDB'],
            })
        ).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });

    test('a database the user cannot connect to is hidden', () => {
        expect(
            buildDatabaseNodeList({
                catalogue: CATALOGUE,
                connectable: ['MACHBASEDB'],
                tableRowDbNames: ['MACHBASEDB'],
            })
        ).toEqual(['MACHBASEDB']);
    });

    test('...unless its tables are in the list, which must never be orphaned', () => {
        // Reachable for a non-admin whose CONNECT was revoked while they still own tables there.
        // Dropping the node would drop their tables out of the tree; showing it is the lesser ill.
        expect(
            buildDatabaseNodeList({
                catalogue: CATALOGUE,
                connectable: ['MACHBASEDB'],
                tableRowDbNames: ['MACHBASEDB', 'FACTORY_A'],
            })
        ).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });

    test('a database absent from the catalogue is appended rather than dropped', () => {
        expect(
            buildDatabaseNodeList({
                catalogue: [{ name: 'MACHBASEDB' }],
                connectable: undefined,
                tableRowDbNames: ['MACHBASEDB', 'LATE_ARRIVAL'],
            })
        ).toEqual(['MACHBASEDB', 'LATE_ARRIVAL']);
    });

    test('an empty catalogue falls back to the pre-v8.7 behaviour', () => {
        // No V$DATABASES on the server, or it would not answer. The old table-derived list is
        // the best available one, and it is what this code did before.
        expect(
            buildDatabaseNodeList({
                catalogue: [],
                connectable: undefined,
                tableRowDbNames: ['MACHBASEDB', 'MACHBASEDB', 'MNTDB'],
            })
        ).toEqual(['MACHBASEDB', 'MNTDB']);
    });

    test('names are matched without regard to case, and the catalogue spelling wins', () => {
        expect(
            buildDatabaseNodeList({
                catalogue: CATALOGUE,
                connectable: ['factory_a'],
                tableRowDbNames: ['machbasedb'],
            })
        ).toEqual(['MACHBASEDB', 'FACTORY_A']);
    });
});

describe('buildDatabaseNodeList ordering', () => {
    test('the catalogue order is preserved, so mounted backups stay at the bottom', () => {
        // The resolver asks for `order by KIND, DATABASE_ID`, which puts ACTIVE above MOUNTED.
        // Re-sorting here would undo that, so the only job is not to disturb it — note the
        // table rows lead with the mounted database and must not drag it up the list.
        expect(
            buildDatabaseNodeList({
                catalogue: [{ name: 'MACHBASEDB' }, { name: 'FACTORY_A' }, { name: 'FACTORY_B' }, { name: 'MOUNT_DDD' }],
                connectable: undefined,
                tableRowDbNames: ['MOUNT_DDD', 'FACTORY_A'],
            })
        ).toEqual(['MACHBASEDB', 'FACTORY_A', 'FACTORY_B', 'MOUNT_DDD']);
    });
});

/**
 * The table detail header's data range.
 *
 * A base distance is a plain number in the column's own unit. Dividing it by a million and
 * formatting it as a date is what made DISTANCE_SENSOR — whose ODOMETER_M runs 0 .. 999990 —
 * read `N/A ~ 1970-01-01 09:00:00`: the min was rejected by a `> 0` guard that is only true of
 * timestamps, and 999990 ns is a millisecond past the epoch.
 */
describe('formatTableBaseExtent', () => {
    test('uses the active empty label only for missing values, including an invalid timestamp', () => {
        for (const value of [null, undefined, '', 'nope', 0, -1]) {
            expect(formatTableBaseExtent(value, false, '정보 없음')).toBe('정보 없음');
        }
        expect(formatTableBaseExtent(null, true, '정보 없음')).toBe('정보 없음');
        expect(formatTableBaseExtent(0, true, '정보 없음')).toBe('0');
    });

    test('renders a base distance as the number it is', () => {
        expect(formatTableBaseExtent(999990, true)).toBe('999,990');
        // 0 is the first metre of the odometer, not "no data" — the bug this replaced showed N/A.
        expect(formatTableBaseExtent(0, true)).toBe('0');
        expect(formatTableBaseExtent(12345.5, true)).toBe('12,345.5');
    });

    test('still renders a base time as a timestamp', () => {
        expect(formatTableBaseExtent(1788134400000000000, false)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        // Epoch 0 is not a timestamp any table holds, so the time axis keeps refusing it.
        expect(formatTableBaseExtent(0, false)).toBe('N/A');
    });

    test('refuses what is not a number, on either axis', () => {
        [true, false].forEach((isDistance) => {
            expect(formatTableBaseExtent(null, isDistance)).toBe('N/A');
            expect(formatTableBaseExtent(undefined, isDistance)).toBe('N/A');
            expect(formatTableBaseExtent('', isDistance)).toBe('N/A');
            expect(formatTableBaseExtent('nope', isDistance)).toBe('N/A');
        });
    });
});

/** The header reads the axis off the DESC the Column table already shows. */
describe('resolveTableBaseColumn', () => {
    const columns = ['NAME', 'TYPE', 'LENGTH', 'BYTE', 'DESC'];

    test('finds a base distance column and says so', () => {
        const info = {
            columns,
            types: [],
            rows: [
                ['NAME', 'varchar', 32, 32, 'tag name'],
                ['ODOMETER_M', 'double', 17, 8, 'base distance'],
                ['VALUE', 'double', 17, 8, ''],
            ],
        } as any;
        expect(resolveTableBaseColumn(info)).toEqual({ name: 'ODOMETER_M', isDistance: true });
    });

    test('finds a base time column and says it is not a distance', () => {
        const info = {
            columns,
            types: [],
            rows: [
                ['NAME', 'varchar', 32, 32, 'tag name'],
                ['TIME', 'datetime', 31, 8, 'base time'],
                ['VALUE', 'double', 17, 8, 'summarized'],
            ],
        } as any;
        expect(resolveTableBaseColumn(info)).toEqual({ name: 'TIME', isDistance: false });
    });

    // Index 1 is the base column of every tag table by construction, so an unreadable DESC still
    // names the right column — it just cannot claim the axis.
    test('falls back to the second column when there is no DESC to read', () => {
        const info = { columns: ['NAME', 'TYPE'], types: [], rows: [['NAME', 'varchar'], ['ODOMETER_M', 'double']] } as any;
        expect(resolveTableBaseColumn(info)).toEqual({ name: 'ODOMETER_M', isDistance: false });
    });

    test('survives a missing column list', () => {
        expect(resolveTableBaseColumn(undefined)).toEqual({ name: '', isDistance: false });
    });
});

/**
 * `getTableList()` row shape: DB_NAME, USER_NAME, TABLE_ID, TABLE_NAME, TABLE_TYPE, TABLE_FLAG,
 * DBID, priv — the indexes `E_TABLE_INFO` names.
 */
const tableRow = (name: string, type = 8) => ['MACHBASEDB', 'SYS', 1, name, type, 0, '1', ''];

describe('filterVisibleTableRows', () => {
    // Measured on a v8.7 catalogue: the family is seven tables, all TYPE 8 / FLAG 0, which is why
    // the tree's FLAG-based hidden-object filter never removed any of them.
    test('drops every _NEO_ table and keeps the rest', () => {
        const sRows = [
            tableRow('_NEO_API_TOKEN'),
            tableRow('DEMO_TAG', 6),
            tableRow('_NEO_BRIDGE_DEF'),
            tableRow('_NEO_SHELL_DEF'),
            tableRow('_NEO_SUBSCRIBER_DEF'),
            tableRow('_NEO_TIMER_DEF'),
            tableRow('_NEO_X509_CERT'),
            tableRow('MY_LOG', 0),
        ];

        expect(filterVisibleTableRows(sRows).map((aRow: any) => aRow[3])).toEqual(['DEMO_TAG', 'MY_LOG']);
    });

    // The dashboard exempts it so a panel can chart runtime statistics. The tree does not: it is
    // not a table the user created, and it is not a backup target.
    test('drops _NEO_STATZ too, unlike the dashboard', () => {
        expect(filterVisibleTableRows([tableRow('_NEO_STATZ')])).toEqual([]);
    });

    // `_`-leading user objects are legal — `CREATE TABLE ZZCHK2 (_ZZC integer, ...)` succeeds — so
    // the rule is anchored to `_NEO_` and must not widen to a bare underscore.
    test('keeps a user table that merely starts with an underscore', () => {
        expect(filterVisibleTableRows([tableRow('_MYTABLE', 6)]).map((aRow: any) => aRow[3])).toEqual(['_MYTABLE']);
    });

    test('a missing or malformed response is an empty list, not a throw', () => {
        expect(filterVisibleTableRows(undefined)).toEqual([]);
        expect(filterVisibleTableRows(null)).toEqual([]);
        expect(filterVisibleTableRows([undefined, tableRow('DEMO_TAG', 6)]).length).toBe(2);
    });
});
