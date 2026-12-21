import type en from '@/i18n/locales/en.json';
import { useSelectedTabId } from '@/features/tabs/runtime';
import { useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { isNeoInternalTable } from '@/utils/internalTable';
import { Alert, Page, CommonTable } from '@/design-system/components';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { backupStatus, databaseBackup, getAllowBackupTable, getBackupDBList } from '@/api/repository/api';
import { IconButton } from '@/components/buttons/IconButton';
import { LuFlipVertical } from 'react-icons/lu';
import { backupSyntax, exampleBackup, explainRestoreCmd } from './contents';
import { useSetRecoilState } from 'recoil';
import { gBackupList } from '@/recoil/recoil';
import moment from 'moment';
import { changeUtcToText } from '@/utils/helpers/date';
import { useSchedule } from '@/hooks/useSchedule';
import { useTargetDatabases } from '@/components/database/targetDatabase';
import { buildBackupRequest, createBackupCode, ENTIRE_INSTANCE, normalizeBackupStatus, type BackupIssue } from './backupPayload';

const backupKeys: Record<BackupIssue, keyof (typeof en)['backup-ui']['errors']> = {
    'select-type': 'select-type',
    'enter-path': 'enter-path',
    'select-table': 'select-table',
    'select-duration': 'select-duration',
    'enter-previous': 'enter-previous',
    'select-database': 'select-database',
    'table-requires-database': 'table-requires-database',
    'invalid-database': 'invalid-database',
};

// The API interceptor unwraps successful responses but leaves transport errors intact.
type BackupResponse = { success?: boolean; data: any; statusText?: string };

function backupResponseError(result: BackupResponse) {
    const reason = result?.data?.reason ?? result?.statusText;
    return reason ? { kind: 'external' as const, value: reason } : undefined;
}

export const BackupDatabase = ({ pCode }: { pCode: any }) => {
    const { t } = useTranslation();
    const [sPayload, setPayload] = useState<any>(pCode);
    const [sPageMode, setPageMode] = useState<'VIEW' | 'CREATE'>('CREATE');
    const [isVertical, setIsVertical] = useState<boolean>(true);
    const [sGroupWidth, setGroupWidth] = useState<any[]>(['50', '50']);
    const [sTableList, setTableList] = useState<{ database: string | null; rows: any[] }>({ database: undefined as any, rows: [] });
    const [sCreateRes, setCreateRes] = useState<{ kind: 'local'; value: BackupIssue } | { kind: 'external'; value: string }>();
    const { owner, edited, write } = useManagementForm(pCode.id);
    const tableRequest = useRef(0);
    const statusRequest = useRef(0);
    const setBackupList = useSetRecoilState<any[]>(gBackupList);
    const [sTimestampErr, setTimestampErr] = useState<any>({ from: undefined, to: undefined });
    const sSelectedTab = useSelectedTabId();
    const [sLastCheckTime, setLastCheckTime] = useState<any>(undefined);
    const { databases: sDatabaseList, reload: reloadDatabases } = useTargetDatabases();

    /**
     * What may be backed up. Mounted rows are attached backups — read-only copies rather than
     * places data lives — so they are never offered as a target.
     */
    const sBackupTargets = useMemo(() => sDatabaseList.filter((aDb) => !aDb.mounted), [sDatabaseList]);
    /**
     * Was a choice offered? Only then does one have to be made. Empty on every pre-v8.7 server,
     * where there is no catalogue and the request goes out in its original shape.
     */
    const sHasDatabaseChoice = sBackupTargets.length > 0;
    const sBuildOptions = useMemo(() => ({ requireDatabase: sHasDatabaseChoice }), [sHasDatabaseChoice]);
    /**
     * Is the table step blocked on the database step?
     *
     * Only where a choice was offered — a pre-v8.7 server has one database, the selector never
     * renders, and the table picker there works exactly as it always did. `ENTIRE_INSTANCE` counts
     * as unanswered for a table backup: the selectors will not let the two be combined, but a board
     * saved before this rule, or a status response, can still arrive holding the pair.
     */
    const sNeedsDatabaseFirst =
        sPayload?.type === 'table' && sHasDatabaseChoice && (sPayload?.database === null || sPayload?.database === ENTIRE_INSTANCE);
    /** The same rule read from the other side: "all databases" is chosen, so `table` cannot be. */
    const sTableTypeBlocked = sHasDatabaseChoice && sPayload?.database === ENTIRE_INSTANCE;

    const typeOptions = [
        { name: t('backup-ui.type-database.label'), data: 'database' },
        { name: t('backup-ui.type-table.label'), data: 'table', disabled: sTableTypeBlocked, hint: t('backup-ui.one-database-hint.hint') },
    ];
    const durationOptions = [
        { name: t('backup-ui.full.label'), data: 'full' },
        { name: t('backup-ui.incremental.label'), data: 'incremental' },
        { name: t('backup-ui.time-range.label'), data: 'time range' },
    ];
    const typeLabel = typeOptions.find(option => option.data === sPayload?.type)?.name;
    const duration = sPayload?.duration?.type;
    const durationLabel = durationOptions.find(option => option.data === (duration === 'time' ? 'time range' : duration))?.name ?? duration;

    const setDurationTypeSelect = (aSelectedItem: 'full' | 'incremental' | 'time range') => {
        edited();
        setPayload((prev: any) => {
            return { ...prev, duration: { type: aSelectedItem, after: '', from: '', to: '' } };
        });
    };
    const setTypeSelect = (aSelectedItem: 'database' | 'table') => {
        edited();
        setPayload((prev: any) => {
            // The database is the step above this one, so choosing a type must not touch it. The
            // one pair that cannot be sent — "all databases" with a table backup — is prevented by
            // disabling each option under the other, so there is nothing here to clean up. Silently
            // resetting the target instead would be the worse trade: the field the user chose
            // changes under them, and the reason is only in a warning they may not read.
            return { ...prev, type: aSelectedItem };
        });
    };
    const setTargetDatabase = (aSelectedItem: string) => {
        tableRequest.current++;
        edited();
        setPayload((prev: any) => {
            // The table list belongs to a database, so a table picked from the previous one is not
            // a choice any more — it would name a table this backup is not pointed at.
            return { ...prev, database: aSelectedItem, tableName: '' };
        });
    };
    const setDurationAfter = (aEvent: React.FormEvent<HTMLInputElement>) => {
        edited();
        setPayload((prev: any) => {
            return { ...prev, duration: { ...prev.duration, after: (aEvent.target as HTMLInputElement).value } };
        });
    };
    const setPath = (aEvent: React.FormEvent<HTMLInputElement>) => {
        edited();
        setPayload((prev: any) => {
            return { ...prev, path: (aEvent.target as HTMLInputElement).value };
        });
    };
    const handleTime = (aKey: string, aTime: string) => {
        const sMomentValid = ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD HH', 'YYYY-MM-DD', 'YYYY-MM', 'YYYY'];
        const sIsVaildTime = moment(aTime, sMomentValid, true).isValid() || aTime === '';
        if (!sIsVaildTime)
            setTimestampErr((prev: any) => {
                return { ...prev, [aKey]: true };
            });
        else
            setTimestampErr((prev: any) => {
                return { ...prev, [aKey]: undefined };
            });

        edited();
        setPayload((prev: any) => {
            return { ...prev, duration: { ...prev.duration, [aKey]: aTime } };
        });
    };
    const setTableName = (aSelectedItem: string) => {
        edited();
        setPayload((prev: any) => {
            return { ...prev, tableName: aSelectedItem };
        });
    };
    /** Cached per database, since that is what the list is of. */
    const getTableNameList = async () => {
        // Nothing to list until the step above is answered. `getAllowBackupTable(null)` falls back
        // to the *session* database, which is the wrong list to show under an unmade choice — and
        // worse than wrong, because the backup would not go there: the daemon resolves a bare
        // table name in its own default database, not in this session's.
        if (sNeedsDatabaseFirst) return;
        const sDatabase = sPayload?.database ?? null;
        if (sTableList.database === sDatabase) return;
        const request = ++tableRequest.current;
        const sResTableList = await getAllowBackupTable(sDatabase);
        if (request !== tableRequest.current || !owner.read()) return;
        const sRows = sResTableList?.data?.rows;
        // `getAllowBackupTable` selects on TYPE and FLAG, which cannot tell neo's own `_NEO_*`
        // tables from a user's — they are TYPE 8 / FLAG 0 like any `CREATE TABLE`. Filtering here
        // rather than in that SQL keeps one rule in one place: Machbase `LIKE` treats `_` as a
        // single-character wildcard, so `NAME like '_NEO_%'` would not even say what it means.
        setTableList({
            database: sDatabase,
            rows: Array.isArray(sRows) ? sRows.filter((aRow: any) => !isNeoInternalTable(aRow?.[3])) : [],
        });
    };
    // A status change replaces the form without remounting the panel. Reject
    // responses for an older check or a previous CREATE / VIEW cycle.
    const checkStatus = async (afterCreate: boolean, unchanged: () => boolean) => {
        const request = ++statusRequest.current;
        const result: BackupResponse = await backupStatus();
        if (request !== statusRequest.current || !unchanged()) return;
        setLastCheckTime(moment().format('yyyy-MM-DD HH:mm:ss'));
        if (afterCreate && !result?.success) {
            setCreateRes(backupResponseError(result));
            return;
        }
        const code = normalizeBackupStatus(result?.success ? result.data : undefined);
        setCreateRes(undefined);
        owner.update(board => ({ ...board, name: 'DATABASE: backup', code, savedCode: undefined }));
        if (!afterCreate && code.path === '') {
            const list: BackupResponse = await getBackupDBList();
            if (request === statusRequest.current && owner.read()) setBackupList(list?.success ? list.data || [] : []);
        }
    };
    const handleStatusRefresh = () => checkStatus(false, () => owner.read()?.code === pCode.code);

    const createBackup = () => write(async ({ unchanged }) => {
        if (sTimestampErr.from || sTimestampErr.to) return;
        const built = buildBackupRequest(sPayload, sBuildOptions);
        if ('error' in built) return setCreateRes({ kind: 'local', value: built.error });
        setCreateRes(undefined);
        const result: BackupResponse = await databaseBackup(built.request);
        if (!unchanged()) return;
        if (result?.success) await checkStatus(true, unchanged);
        else setCreateRes(backupResponseError(result));
    });

    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };

    useEffect(() => {
        tableRequest.current++;
        setCreateRes(undefined);
        setTimestampErr({ from: undefined, to: undefined });
        if (pCode?.code?.path !== '') setPageMode('VIEW');
        else setPageMode('CREATE');
        // A board saved before per-database backup existed carries no `database`. Absent is
        // "not chosen", which is what a fresh form means — not "all databases", which is a choice.
        const sCode = { ...createBackupCode(), ...(pCode?.code ?? {}) };
        setPayload({ ...sCode, database: sCode.database ?? null });
    }, [pCode.code]);
    useEffect(() => {
        if (pCode.id === sSelectedTab && sPageMode === 'VIEW') handleStatusRefresh();
    }, [sSelectedTab]);

    useSchedule(pCode.id === sSelectedTab && sPageMode === 'VIEW' ? handleStatusRefresh : undefined, 1000 * 30);

    return (
        <>
            <Page>
                <SplitPane sashRender={() => Resizer()} split={isVertical ? 'vertical' : 'horizontal'} sizes={sGroupWidth} onChange={setGroupWidth}>
                    {
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                {/* VIEW Backup in progress */}
                                {sPageMode === 'VIEW' && (
                                    <Page.ContentBlock>
                                        <Page.DpRowBetween>
                                            <Page.SubTitle>{t('backup-ui.in-progress.label')}</Page.SubTitle>
                                            <div style={{ display: 'flex', marginTop: '12px', flexDirection: 'column', alignItems: 'end' }}>
                                                <Page.TextButton pText={t('backup-ui.check.label')} pType="CREATE" pCallback={handleStatusRefresh} />
                                                <div style={{ marginRight: '16px', marginTop: '-12px' }}>
                                                    <span style={{ fontSize: '10px', color: 'var(--neo-text-muted, #818181)' }}>{t('backup-ui.last-checked.label', { time: sLastCheckTime ?? '' })}</span>
                                                </div>
                                            </div>
                                        </Page.DpRowBetween>
                                    </Page.ContentBlock>
                                )}
                                {/* 1. Target database — the choice everything below is scoped by, so it leads.
                                    Offered wherever the server answered V$DATABASES; in VIEW, shown only when the
                                    running backup actually named a database. */}
                                {(sPageMode === 'CREATE' ? sHasDatabaseChoice : !!sPayload?.database) && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('backup-ui.target-database.label')}</Page.ContentTitle>
                                        {sPageMode === 'CREATE' && (
                                            <>
                                                <div onClick={reloadDatabases}>
                                                    <Page.Selector
                                                        capitalize={false}
                                                        pList={[
                                                            // "All databases" is one instance-wide image, which is not a
                                                            // thing a table backup can be. Shown but unpickable rather
                                                            // than removed: a row that disappears when the type changes
                                                            // takes its own explanation with it.
                                                            {
                                                                name: t('backup-ui.all-databases.label'),
                                                                data: ENTIRE_INSTANCE,
                                                                disabled: sPayload?.type === 'table',
                                                                hint: t('backup-ui.database-only.label'),
                                                            },
                                                            ...sBackupTargets.map((aDb) => ({ name: aDb.name, data: aDb.name })),
                                                        ]}
                                                        pSelectedItem={sPayload?.database === null ? t('backup-ui.select-database.label') : sPayload.database || t('backup-ui.all-databases.label')}
                                                        pCallback={(aSelectedItem: any) => {
                                                            setTargetDatabase(aSelectedItem);
                                                        }}
                                                    />
                                                </div>
                                                {sPayload?.database === ENTIRE_INSTANCE && sPayload?.type !== 'table' && (
                                                    <>
                                                        <Page.Space />
                                                        <Alert variant="warning" message={t('backup-ui.entire-instance.label')} />
                                                    </>
                                                )}
                                            </>
                                        )}
                                        {sPageMode === 'VIEW' && <Page.ContentDesc>{sPayload.database}</Page.ContentDesc>}
                                    </Page.ContentBlock>
                                )}
                                {/* 2. Backup type */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.backup-type.label')}</Page.ContentTitle>
                                    {sPageMode === 'CREATE' && (
                                        <>
                                            <Page.Selector
                                                pList={typeOptions}
                                                pSelectedItem={typeLabel ?? sPayload?.type}
                                                pCallback={(aSelectedItem: any) => {
                                                    setTypeSelect(aSelectedItem);
                                                }}
                                            />
                                            {sTableTypeBlocked && (
                                                <>
                                                    <Page.Space />
                                                    <Alert variant="warning" message={t('backup-ui.errors.table-requires-database.error')} />
                                                </>
                                            )}
                                        </>
                                    )}
                                    {sPageMode === 'VIEW' && <Page.ContentDesc>{typeLabel ?? sPayload.type.toUpperCase()}</Page.ContentDesc>}
                                </Page.ContentBlock>
                                {/* 3. Table name — a step of its own, below the two choices that decide whether it
                                    can be taken at all. A table the chosen database cannot reach says so instead of
                                    offering a picker that would list the wrong database's tables. */}
                                {sPayload?.type === 'table' && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('backup-ui.table-name.label')}</Page.ContentTitle>
                                        {/* Only the "step not answered yet" case belongs here. When the target is
                                            "all databases" the backup-type block above already carries the reason,
                                            and it is a different one — not late, but incompatible. */}
                                        {sPageMode === 'CREATE' && sNeedsDatabaseFirst && !sTableTypeBlocked && <Alert variant="warning" message={t('backup-ui.database-first.error')} />}
                                        {sPageMode === 'CREATE' && !sNeedsDatabaseFirst && (
                                            <div onClick={getTableNameList}>
                                                <Page.Selector
                                                    pList={sTableList.rows.map((aItem: any) => {
                                                        return { name: aItem[3], data: aItem[3] };
                                                    })}
                                                    pSelectedItem={sPayload?.tableName || ''}
                                                    pCallback={(aSelectedItem: any) => {
                                                        setTableName(aSelectedItem);
                                                    }}
                                                />
                                            </div>
                                        )}
                                        {sPageMode === 'VIEW' && <Page.ContentDesc>{sPayload.tableName.toUpperCase()}</Page.ContentDesc>}
                                    </Page.ContentBlock>
                                )}
                                {/* Backup duration type  */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.duration.label')}</Page.ContentTitle>
                                    {sPageMode === 'CREATE' && (
                                        <Page.Selector
                                            pList={durationOptions}
                                            pSelectedItem={durationLabel}
                                            pCallback={(aSelectedItem: any) => {
                                                setDurationTypeSelect(aSelectedItem);
                                            }}
                                        />
                                    )}
                                    {sPageMode === 'VIEW' && (
                                        <Page.ContentDesc>{durationLabel}</Page.ContentDesc>
                                    )}
                                    {/* Incremental backup */}
                                    {sPayload?.duration?.type === 'incremental' && sPageMode === 'CREATE' && (
                                        <>
                                            <Page.Space />
                                            <Page.ContentText pContent={t('backup-ui.previous-directory.label')}></Page.ContentText>
                                            <Page.ContentDesc>{t('backup-ui.previous-hint.hint')}</Page.ContentDesc>
                                            <Page.Input pAutoFocus pCallback={(event: React.FormEvent<HTMLInputElement>) => setDurationAfter(event)} />
                                            <Page.ContentDesc>{t('backup-ui.incremental-hint.hint')}</Page.ContentDesc>
                                        </>
                                    )}
                                    {/* Time Duration backup */}
                                    {sPayload?.duration?.type === 'time range' && sPageMode === 'CREATE' && (
                                        <>
                                            <Page.Space />
                                            <Page.ContentText pContent={t('backup-ui.from.label')} />
                                            <Page.DateTimePicker pTime={sPayload?.duration?.from} pSetApply={(e: any) => handleTime('from', e)} />
                                            <Page.ContentText pContent={t('backup-ui.to.label')} />
                                            <Page.DateTimePicker pTime={sPayload?.duration?.to} pSetApply={(e: any) => handleTime('to', e)} />
                                            <Page.Space />
                                            {((sTimestampErr?.from && String(sTimestampErr?.from)) || (sTimestampErr?.to && String(sTimestampErr?.to))) && (
                                                <Page.ContentDesc>
                                                    <Page.TextResErr pText={t('backup-ui.invalid-time.error')} />
                                                </Page.ContentDesc>
                                            )}
                                        </>
                                    )}
                                </Page.ContentBlock>
                                {/* Incremental bakcup VIEW */}
                                {sPayload?.duration?.type === 'incremental' && sPageMode === 'VIEW' && (
                                    <>
                                        <Page.Space />
                                        <Page.ContentTitle>{t('backup-ui.previous-directory.label')}</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload.duration.after}</Page.ContentDesc>
                                    </>
                                )}
                                {/* Time Duration VIEW */}
                                {sPayload?.duration?.type === 'time' && sPageMode === 'VIEW' && (
                                    <>
                                        <Page.ContentBlock>
                                            <Page.ContentTitle>{t('backup-ui.from.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>{sPayload.duration.from ? changeUtcToText(Number(sPayload.duration.from)) : sPayload.duration.from}</Page.ContentDesc>
                                        </Page.ContentBlock>
                                        <Page.ContentBlock>
                                            <Page.ContentTitle>{t('backup-ui.to.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>{sPayload.duration.to ? changeUtcToText(Number(sPayload.duration.to)) : sPayload.duration.to}</Page.ContentDesc>
                                        </Page.ContentBlock>
                                    </>
                                )}
                                {/* Backup path */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.destination.label')}</Page.ContentTitle>
                                    {sPageMode === 'CREATE' && (
                                        <>
                                            <Page.ContentDesc>{t('backup-ui.path-hint.hint')}</Page.ContentDesc>
                                            <Page.Input pAutoFocus pValue={sPayload?.path ?? ''} pCallback={(event: React.FormEvent<HTMLInputElement>) => setPath(event)} />
                                        </>
                                    )}
                                    {sPageMode === 'VIEW' && <Page.ContentDesc>{sPayload.path}</Page.ContentDesc>}
                                </Page.ContentBlock>
                                {/* Create btn */}
                                {sPageMode === 'CREATE' && (
                                    <Page.ContentBlock>
                                        <Page.TextButton pText={t('backup-ui.backup.label')} pType="CREATE" pCallback={createBackup} />
                                        {sCreateRes && (
                                            <Page.ContentDesc>
                                                <Page.TextResErr pText={sCreateRes.kind === 'local' ? t(`backup-ui.errors.${backupKeys[sCreateRes.value]}.error`) : sCreateRes.value} />
                                            </Page.ContentDesc>
                                        )}
                                    </Page.ContentBlock>
                                )}
                            </Page.Body>
                        </Pane>
                    }
                    <Pane>
                        <Page.Header>
                            <div />
                            <div style={{ display: 'flex' }}>
                                <IconButton
                                    pIsToopTip
                                    pToolTipContent={t('backup-ui.vertical.label')}
                                    pToolTipId="timer-tab-hori"
                                    pIcon={<LuFlipVertical style={{ transform: 'rotate(90deg)' }} />}
                                    pIsActive={isVertical}
                                    onClick={() => setIsVertical(true)}
                                />
                                <IconButton
                                    pIsToopTip
                                    pToolTipContent={t('backup-ui.horizontal.label')}
                                    pToolTipId="timer-tab-ver"
                                    pIcon={<LuFlipVertical />}
                                    pIsActive={!isVertical}
                                    onClick={() => setIsVertical(false)}
                                />
                            </div>
                        </Page.Header>
                        {sPageMode === 'CREATE' && (
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.SubTitle>{t('backup-ui.header.title')}</Page.SubTitle>
                                    <Page.ContentDesc>
                                        {t('backup-ui.introduction.label')}
                                    </Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <div style={{ width: 'auto', maxWidth: '1000px' }}>
                                        <CommonTable
                                            data={{
                                                columns: ['', '', ''],
                                                rows: [
                                                    [t('backup-ui.table.full.label'), t('backup-ui.table.full-desc.description')],
                                                    [t('backup-ui.table.incremental.label'), t('backup-ui.table.incremental-desc.description')],
                                                    [t('backup-ui.table.duration.label'), t('backup-ui.table.duration-desc.description')],
                                                ],
                                            }}
                                            dotted
                                        />
                                    </div>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('backup-ui.syntax.label')}</Page.ContentDesc>
                                    <Page.CopyBlock pContent={backupSyntax} />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('backup-ui.path-and-time.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('backup-ui.example.label')}</Page.ContentDesc>
                                    <Page.CopyBlock pContent={exampleBackup} />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.restore.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{explainRestoreCmd}</Page.ContentDesc>
                                    <Page.ContentDesc>{t('backup-ui.tag-restore.warning')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.backup-type.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{t('backup-ui.explain-type.description')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.duration.title')}</Page.ContentTitle>
                                    <Page.ContentDesc>{t('backup-ui.explain-duration.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('backup-ui.destination.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{t('backup-ui.explain-path.description')}</Page.ContentDesc>
                                    <Page.ContentDesc>{t('backup-ui.explain-default-path.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                            </Page.Body>
                        )}
                    </Pane>
                </SplitPane>
            </Page>
        </>
    );
};
