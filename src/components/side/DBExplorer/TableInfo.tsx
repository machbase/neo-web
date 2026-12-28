import { showTranslatedToast } from '@/i18n/LiveText';
import './TableInfo.scss';
import { isMountedDatabaseName, normalizeDatabaseId } from '@/utils/currentDatabaseState';
import { getTableInfo, getColumnIndexInfo, getRecordCount, unMountDB, mountDB } from '@/api/repository/api';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { Loader } from '@/components/loader';
import { ErrorBoundary, Toast } from '@/design-system/components';
import { IsKeyword, MountNameRegEx } from '@/utils/database';
import { LuArchive, LuChartLine, LuColumns3, LuDatabase, LuDatabaseBackup, LuFilter, LuListOrdered, LuPlug, LuUnplug, LuUser } from 'react-icons/lu';
import { useExplorerTabs } from './useExplorerTabs';
import {
    CheckIndexFlag, CheckTableFlag, E_TABLE_INFO, E_TABLE_TYPE, TableTypeOrderList,
    buildQualifiedTableName, describeTablePrivilege, formatDisplayColumnType, formatRowCount, getIndexRowKey, isSameTable,
} from './utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { Virtuoso } from 'react-virtuoso';
import { Alert, Button, Input, Page, Side } from '@/design-system/components';
import { useTabSelector } from '@/features/tabs/runtime';
import { DbFilterStat, formatCount, normalizeQuery } from './explorerFilter';
import { HighlightedName } from './HighlightedName';
import { useSideRead } from '@/hooks/useSideRead';
import { getFileRequestFailureDetails } from '@/utils/fileRequestResult';
import { TableTypeFilterMenu } from './TableTypeFilterMenu';
import { TableTypeIcon } from './TableTypeIcon';

/** The type menu's outer width — its 184px body plus the shared Popover's 8px side padding. */
const TYPE_MENU_WIDTH = 200;

export const BackupTableInfo = ({ pValue, pRefresh, pBackupRefresh }: any) => {
    const { t } = useTranslation();
    const [sBkCollapseTree, setBkCollapseTree] = useState(true);
    const { openBackup } = useExplorerTabs();

    const handleBackup = (e: React.MouseEvent) => {
        e.stopPropagation();
        return openBackup(pBackupRefresh);
    };

    return (
        <>
            <Side.Collapse pCallback={() => setBkCollapseTree(!sBkCollapseTree)} pCollapseState={sBkCollapseTree}>
                <span>{t('db-tree.backups.label')}</span>
                <Button.Group>
                    <Button size="side" variant="ghost" isToolTip toolTipContent={t('db-tree.backup.label')} aria-label={t('db-tree.backup.label')} icon={<LuDatabaseBackup size={16} />} onClick={handleBackup} />
                </Button.Group>
            </Side.Collapse>
            <Side.List>
                {sBkCollapseTree &&
                    pValue.map((aBackup: any, aIdx: number) => {
                        return (
                            <Side.Item key={aBackup.path + '-backup' + aIdx}>
                                <BACKUP_DB_DIV backupInfo={aBackup} pUpdate={pRefresh} />
                            </Side.Item>
                        );
                    })}
            </Side.List>
        </>
    );
};
const BACKUP_DB_DIV = ({ backupInfo, pUpdate }: { backupInfo: { path: string; isMount: boolean; mountName: string }; pUpdate: any }) => {
    const { t } = useTranslation();
    const [isUnmount, setIsUnmount] = useState<boolean>(false);
    const [isMount, setIsMount] = useState<boolean>(false);
    const [sMountState, setMountState] = useState<string>('');
    const [sMountAlias, setMountAlias] = useState<string>(backupInfo.path?.toUpperCase());
    const sMountAliasRef = useRef<any>(undefined);

    const mountBackupDB = async () => {
        if (IsKeyword(sMountAliasRef?.current?.value)) return;
        setIsMount(false);
        setMountState('LOADING');
        const sResMount: any = await mountDB(sMountAlias, backupInfo.path);
        if (sResMount && sResMount?.success) pUpdate();
        else Toast.error(sResMount?.data?.reason ?? sResMount.statusText);
        setMountState('');
    };
    const unmountDB = async () => {
        const sResUnmount: any = await unMountDB(backupInfo.mountName);
        if (sResUnmount && sResUnmount?.success) pUpdate();
        else Toast.error(sResUnmount?.data?.reason ?? sResUnmount.statusText);
        setIsUnmount(false);
    };
    const handleUnmountModal = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsUnmount(true);
    };
    const handleMountModal = (e: React.MouseEvent) => {
        e.stopPropagation();
        setMountAlias(() => backupInfo.path?.toUpperCase());
        setIsMount(true);
    };
    const handleMountName = (e: React.ChangeEvent<HTMLInputElement>) => {
        const start = e.target.selectionStart ?? 0;
        const end = e.target.selectionEnd ?? 0;
        if (!MountNameRegEx.test(e.target.value) && e.target.value !== '') return sMountAliasRef.current.setSelectionRange(start - 1, end - 1);
        sMountAliasRef.current.setSelectionRange(start, end);
        setMountAlias(() => e.target.value?.toUpperCase());
    };

    return (
        <>
            <Side.ItemContent>
                <Side.ItemIcon>
                    <LuArchive size={16} />
                </Side.ItemIcon>
                <Side.ItemText>{backupInfo.isMount ? backupInfo.path : <span className="backup-unmounted">{backupInfo?.path}</span>}</Side.ItemText>
            </Side.ItemContent>
            <Side.ItemAction>
                {sMountState !== 'LOADING' ? (
                    <Button
                        size="side"
                        variant="ghost"
                        isToolTip
                        toolTipContent={t(backupInfo.isMount ? 'db-tree.unmount.label' : 'db-tree.mount.label')}
                        aria-label={t(backupInfo.isMount ? 'db-tree.unmount.label' : 'db-tree.mount.label')}
                        icon={backupInfo.isMount ? <LuUnplug size={16} /> : <LuPlug size={16} />}
                        onClick={backupInfo.isMount ? handleUnmountModal : handleMountModal}
                    />
                ) : (
                    <div style={{ marginRight: '4px' }}>
                        <Loader width="12px" height="12px" borderRadius="90%" />
                    </div>
                )}
            </Side.ItemAction>
            {/* DELETE CONFIRM MODAL */}
            {isUnmount && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsUnmount}
                    pCallback={unmountDB}
                    pContents={
                        <Page.ContentBlock>
                            <span>{t('db-tree.unmount-backup-confirm.body', { path: backupInfo.path, name: backupInfo.mountName ?? '' })}</span>
                        </Page.ContentBlock>
                    }
                />
            )}
            {/* MOUNT CONFIRM MODAL */}
            {isMount && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsMount}
                    pCallback={mountBackupDB}
                    pContents={
                        <Page.ContentBlock>
                            <span>{t('db-tree.mount-confirm.body')}</span>
                            <Page.Space />
                            <Input ref={sMountAliasRef} type="text" autoFocus label={t('db-tree.name.label')} value={sMountAliasRef?.current?.value ?? sMountAlias} onChange={handleMountName} />
                            {IsKeyword(sMountAliasRef?.current?.value) && <Alert variant="error" message={t('db-tree.keyword-error.error')} />}
                        </Page.ContentBlock>
                    }
                />
            )}
        </>
    );
};

export const TableInfo = ({
    pShowHiddenObj,
    pValue,
    pRefresh,
    pUpdate,
    pContextMenu,
    pQuery = '',
    pStat,
    pIsNarrow = false,
    pOnToggleType,
    pOnSelectAllTypes,
    pOnClearTypes,
}: any) => {
    const { t } = useTranslation();
    const { openTable, openDataViewer } = useExplorerTabs();
    const [sCollapseTree, setCollapseTree] = useState(true);
    const [isUnmount, setIsUnmount] = useState<boolean>(false);
    const [sFilterMenu, setFilterMenu] = useState<{ open: boolean; x: number; y: number }>({ open: false, x: 0, y: 0 });

    const sNormalizedQuery = normalizeQuery(pQuery);
    // Searching expands the tree so the hits are visible without clicking, but it does not
    // overwrite the collapse the user chose — clearing the query puts it straight back.
    const sIsExpanded = sNormalizedQuery.length > 0 ? true : sCollapseTree;
    const sStat: DbFilterStat | undefined = pStat;
    const sSelectedCount = sStat?.selectedTypes.length ?? 0;
    const sHasFilter = sSelectedCount > 0;
    // The database row carries its table count at all times; search or a filter turns it
    // into `shown / total`, which is what says the list on screen is not the whole list.
    const sIsNarrowed = sHasFilter || sNormalizedQuery.length > 0;
    const sShowCount = !!sStat && sStat.total > 0 && !pIsNarrow;
    // Only while the filter is the sole cause. With a search running too, "N hidden by type
    // filter" would blame the filter for rows the query excluded, and its Clear link would
    // not bring them back — the `shown / total` count carries that case instead.
    const sHiddenByFilter = !!sStat && sHasFilter && sNormalizedQuery.length === 0 && sStat.shown === 0 && sStat.total > 0;

    const handleOpenFilterMenu = (aEvent: React.MouseEvent) => {
        // The row's own click toggles the database node; opening the menu must not.
        aEvent.stopPropagation();
        aEvent.preventDefault();
        const sRect = (aEvent.currentTarget as HTMLElement).getBoundingClientRect();
        // Anchored under the trigger and right-aligned to it, so the menu opens over the
        // tree rather than off the panel's narrow edge. Popover clamps to the viewport.
        setFilterMenu({ open: true, x: sRect.right - TYPE_MENU_WIDTH, y: sRect.bottom + 4 });
    };

    const handleOpenDataViewer = (e: React.MouseEvent, table: (number | string)[]) => {
        e.stopPropagation();
        return openDataViewer(table);
    };

    const handleUnmountModal = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsUnmount(true);
    };
    const unmountDB = async () => {
        // The server's answer has to reach the screen. UNMOUNT is refused outright while any
        // session still holds a statement against the database — *MACHCLI-ERR-2317, UMOUNT
        // DATABASE target has active sessions or statements* — and this tree produces exactly
        // such statements itself: every table node runs `select count(*) from <db>.<user>.<table>`
        // through `fetchRecordCount`. Discarding the response and refreshing anyway left the node
        // in place with nothing said, which reads as the tree failing to update rather than as the
        // engine declining. The BACKUPS list right below has always reported this; the database
        // node did not.
        const sRes: any = await unMountDB(pValue.dbName);
        // Closed here rather than by the modal, which leaves that to its caller. It used to happen
        // by accident — the refresh removed the node and took the modal with it — so on the failure
        // path the confirm dialog stayed open on top of the toast. This is what the BACKUPS list's
        // own unmount already did.
        setIsUnmount(false);
        if (sRes && sRes?.success) pUpdate();
        else showTranslatedToast(Toast.error, t => sRes?.data?.reason ?? sRes?.statusText ?? t('db-tree.unmount-error.error'));
    };

    return (
        <>
            {/* DB */}
            {pValue && pValue.dbName && (
                <Side.Item data-testid={`db-node-${encodeURIComponent(pValue.dbName)}`} onClick={() => setCollapseTree(!sCollapseTree)}>
                    <Side.ItemContent>
                        <Side.ItemIcon>
                            <LuDatabase size={16} />
                        </Side.ItemIcon>
                        <Side.ItemText>
                            <HighlightedName pText={pValue.dbName} pQuery={sNormalizedQuery} />
                        </Side.ItemText>
                    </Side.ItemContent>
                    <div className="db-explorer-db-tail">
                        {!!sStat && (
                            <button
                                type="button"
                                className={`db-explorer-filter-trigger ${sHasFilter ? 'is-active' : ''}`}
                                data-testid="type-filter"
                                aria-label={sHasFilter ? t('db-tree.filter-selected.label', { count: sSelectedCount }) : t('db-tree.filter.label')}
                                aria-haspopup="true"
                                aria-expanded={sFilterMenu.open}
                                onClick={handleOpenFilterMenu}
                            >
                                <LuFilter size={16} />
                                {sHasFilter && <span className="db-explorer-filter-trigger-count">{sSelectedCount}</span>}
                            </button>
                        )}
                        {sShowCount && (
                            <span className={`db-explorer-db-count ${sIsNarrowed ? 'is-narrowed' : ''}`}>
                                {sIsNarrowed ? `${formatCount(sStat!.shown)}/${formatCount(sStat!.total)}` : formatCount(sStat!.total)}
                            </span>
                        )}
                    </div>
                    <Side.ItemAction>
                        {/* Unmount applies to attached backups only. The old test — "not named MACHBASEDB" —
                                becomes wrong the moment a server holds a second *active* database: FACTORY_A
                                would be offered an unmount it cannot perform. KIND names the distinction. */}
                            {isCurUserEqualAdmin() && isMountedDatabaseName(pValue.dbName) && (
                            <Button size="side" variant="ghost" isToolTip toolTipContent={t('db-tree.unmount.label')} aria-label={t('db-tree.unmount.label')} icon={<LuUnplug size={16} />} onClick={handleUnmountModal} />
                        )}
                    </Side.ItemAction>
                    <Side.ItemArrow isOpen={sIsExpanded} />
                </Side.Item>
            )}
            {/* A database whose filter leaves nothing to show. Without this the node reads as
                empty, and the dropdown that caused it is the one place the filter can be seen. */}
            {sHiddenByFilter && sIsExpanded && (
                <div className="db-explorer-filter-blocked">
                    <span className="db-explorer-filter-blocked-text">{t('db-tree.hidden-by-type.label', { countText: formatCount(sStat!.total) })}</span>
                    <span>·</span>
                    <button type="button" className="db-explorer-inline-link" onClick={() => pOnClearTypes?.(pValue.dbName)}>
                        {t('db-tree.clear-filter.label')}
                    </button>
                </div>
            )}
            {sStat?.total === 0 && sIsExpanded && <div className="db-explorer-no-tables">{t('workspace.tables.empty.message')}</div>}
            {!!sStat && (
                <TableTypeFilterMenu
                    pIsOpen={sFilterMenu.open}
                    pPosition={{ x: sFilterMenu.x, y: sFilterMenu.y }}
                    pDbName={pValue?.dbName ?? ''}
                    pOptions={sStat.typeOptions}
                    pOnToggle={(aType: string) => pOnToggleType?.(pValue.dbName, aType)}
                    pOnSelectAll={() => pOnSelectAllTypes?.(pValue.dbName)}
                    pOnClear={() => pOnClearTypes?.(pValue.dbName)}
                    pOnClose={() => setFilterMenu((aPrev) => ({ ...aPrev, open: false }))}
                />
            )}
            {/* DELETE CONFIRM MODAL */}
            {isUnmount && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsUnmount}
                    pCallback={unmountDB}
                    pContents={
                        <div className="body-content">
                            <span>{t('db-tree.unmount-confirm.body', { name: pValue?.dbName })}</span>
                        </div>
                    }
                />
            )}
            {/* USER */}
            {pValue &&
                sIsExpanded &&
                pValue.userList.map((aUser: { userName: string; total: number; tableList: any }) => {
                    return (
                        <ErrorBoundary key={aUser.userName + '-user'} name={`db-row:${pValue.dbName}:${aUser.userName}`} variant="inline" resetKeys={[aUser]} fallbackStyle={{ height: 27 }}>
                        <UserDiv
                            pShowUserIcon={pValue.userList.length > 1}
                            pUserData={aUser}
                            pShowHiddenObj={pShowHiddenObj}
                            pRefresh={pRefresh}
                            pHandleDBTablePage={openTable}
                            pHandleOpenDataViewer={handleOpenDataViewer}
                            pContextMenu={pContextMenu}
                            pQuery={sNormalizedQuery}
                        />
                        </ErrorBoundary>
                    );
                })}
        </>
    );
};

interface UserDivPropsType {
    pUserData: { userName: string; total: number; tableList: any };
    pShowHiddenObj: boolean;
    pShowUserIcon: boolean;
    pRefresh: number;
    pHandleDBTablePage: (aCurLoginUserNm: string, aTableInfo: (number | string)[]) => void;
    pHandleOpenDataViewer: (e: React.MouseEvent, aTableInfo: (number | string)[]) => void;
    pContextMenu: (e: React.MouseEvent<HTMLDivElement, MouseEvent>, aTableInfo: (number | string)[], aUser: string, aPriv: string | number) => void;
    /** Already normalised by TableInfo — lowercase and trimmed. */
    pQuery?: string;
}
const UserDiv = (props: UserDivPropsType): JSX.Element => {
    const [sCollapseTree, setCollapseTree] = useState(true);
    const sQuery = props.pQuery ?? '';
    const sIsExpanded = sQuery.length > 0 ? true : sCollapseTree;

    let sUserName = getUserName();
    if (sUserName) sUserName = sUserName?.toUpperCase();

    const checkDisplay = (aValue: number): boolean => {
        if (aValue === 0) return true;
        if (!props.pShowHiddenObj) return true;
        return false;
    };

    return (
        <>
            {props.pUserData && props.pShowUserIcon && props.pUserData.total > 0 && (
                <Side.Item depth={1} onClick={() => setCollapseTree(!sCollapseTree)}>
                    <Side.ItemContent>
                        <Side.ItemIcon>
                            <LuUser size={16} />
                        </Side.ItemIcon>
                        <Side.ItemText>
                            <HighlightedName pText={props.pUserData.userName} pQuery={sQuery} />
                        </Side.ItemText>
                    </Side.ItemContent>
                    <Side.ItemArrow isOpen={sIsExpanded} />
                </Side.Item>
            )}
            {props.pUserData && props.pUserData.tableList && props.pUserData.total > 0 && sIsExpanded && (
                <div className="table-wrap db-exp-comm">
                    {TableTypeOrderList.map((aTableType: string, aIdx: number) => {
                        return (
                            <div key={`table-${aTableType}-${aIdx}`}>
                                {props.pUserData.tableList[aTableType].map((aTable: any, bIdx: number) => {
                                    return (
                                        <div className="table-wrap-content" key={`table-${aTableType}-${aIdx}-${bIdx}`} style={{ display: checkDisplay(aTable[5]) ? '' : 'none' }}>
                                            {sUserName && (
                                                <ErrorBoundary name={`db-row:${sUserName}:${aTable[3] ?? bIdx}`} variant="inline" resetKeys={[aTable]} fallbackStyle={{ height: 27 }}>
                                                <TableDiv
                                                    pShowHiddenObj={props.pShowHiddenObj}
                                                    pUserName={sUserName}
                                                    pTableIcon={<TableTypeIcon pType={aTableType} />}
                                                    pDepth={props.pShowUserIcon ? 2 : 1}
                                                    pTable={aTable}
                                                    pTableType={aTableType}
                                                    pTableFlag={aTable[5]}
                                                    pPriv={aTable[7] ?? ''}
                                                    pRefresh={props.pRefresh}
                                                    pHandleDBTablePage={props.pHandleDBTablePage}
                                                    pHandleOpenDataViewer={props.pHandleOpenDataViewer}
                                                    pContextMenu={props.pContextMenu}
                                                    pQuery={sQuery}
                                                />
                                                </ErrorBoundary>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
};

interface TableDivPropsType {
    pShowHiddenObj: boolean;
    pTableIcon: React.ReactElement;
    /** Its depth in the tree: under the user's row, or the database's when there is one user. */
    pDepth: number;
    pTableType: string;
    pTableFlag: number;
    pPriv: string | number;
    pUserName: string;
    pTable: (string | number)[];
    pRefresh: number;
    pHandleDBTablePage: (aCurLoginUserNm: string, aTableInfo: (number | string)[]) => void;
    pHandleOpenDataViewer: (e: React.MouseEvent, aTableInfo: (number | string)[]) => void;
    pContextMenu: (e: React.MouseEvent<HTMLDivElement, MouseEvent>, aTableInfo: (number | string)[], aUser: string, aPriv: string | number) => void;
    pQuery?: string;
}
const DISABLED_TABLE_TYPES = ['exception'];

const TableDiv = (props: TableDivPropsType): JSX.Element => {
    const { t } = useTranslation();
    const [sIsOpen, setIsOpen] = useState<boolean>(false);
    // undefined until it has been read
    const [sRecordCount, setRecordCount] = useState<number | string>();
    // v8.7 sends PRIV as an int64 bitmask, so the old `split('|')[1]` threw here and took the
    // whole explorer down with it. The label is derived from the mask instead.
    const sPriv = describeTablePrivilege(props?.pPriv);
    const sIsDisabled = DISABLED_TABLE_TYPES.includes(props.pTableType);
    const sTableType = Number(props.pTable[E_TABLE_INFO.TB_TYPE]);
    const sTableKey = [props.pTable[E_TABLE_INFO.DB_NM], props.pTable[E_TABLE_INFO.USER_NM], props.pTable[E_TABLE_INFO.TB_NM]].join('.');
    const sIsTagTable = CheckTableFlag(sTableType) === E_TABLE_TYPE.TAG;
    // the open tab is this table's page
    const sIsActive = useTabSelector<boolean>(({ tabById, activeTabId }) => {
        const sOpen = tabById[activeTabId]?.payload;
        return sOpen?.kind === 'DBTable' && isSameTable(sOpen.page.tableInfo, props.pTable);
    });

    // a press shows the table and unfolds it, or folds it when it is already the one on screen (#1610);
    // the arrow and the ← → keys only fold and unfold
    const handleTableDetail = () => {
        if (sIsDisabled) return;
        props.pHandleDBTablePage(props.pUserName, props.pTable);
        setIsOpen(!(sIsActive && sIsOpen));
    };

    const fetchRecordCount = async () => {
        const res: any = await getRecordCount(
            `${props.pTable[E_TABLE_INFO.TB_NM].toString()}`,
            // getRecordCount joins this to the table name with a dot, so it receives
            // `database.owner` and the query ends up fully qualified. Dropping the database for
            // MACHBASEDB was safe only while that was the sole database.
            `${props.pTable[E_TABLE_INFO.DB_NM] ? props.pTable[E_TABLE_INFO.DB_NM] + '.' : ''}${props.pTable[E_TABLE_INFO.USER_NM].toString()}`
        );
        // a read that failed says nothing about the table: keep the count already shown instead of
        // writing 0 over it, which made every table look emptied when a Refresh lost the
        // connection (issue #1570 F-180)
        if (!res?.success) return;
        setRecordCount(res.data?.rows?.[0]?.[0] || 0);
    };

    const handleContextMenu = (e: React.MouseEvent<HTMLDivElement, MouseEvent>) => {
        if (sIsDisabled) return;
        props.pContextMenu(e, props.pTable, props.pUserName, props.pPriv);
    };

    useEffect(() => {
        if (sIsDisabled) return;
        if (props.pTableFlag == 0 || !props.pShowHiddenObj) fetchRecordCount();
    }, [props.pRefresh, props.pShowHiddenObj]);

    const sQualifiedName = buildQualifiedTableName({
        dbName: String(props.pTable[E_TABLE_INFO.DB_NM] ?? ''),
        userName: String(props.pTable[E_TABLE_INFO.USER_NM] ?? ''),
        tableName: String(props.pTable[E_TABLE_INFO.TB_NM] ?? ''),
        databaseId: normalizeDatabaseId(props.pTable[E_TABLE_INFO.DB_ID] ?? -1),
        currentUserName: getUserName(),
    });

    const sTooltip = [
        sQualifiedName,
        sIsDisabled
            ? t('workspace.controls.unknown-table-type.label')
            : [
                  t('db-tree.table-info.label', { type: props.pTableType, privilege: '' }).trim(),
                  // Only the plural rule uses Number. The displayed count can be a 64-bit integer string.
                  sRecordCount !== undefined && t('workspace.controls.table-rows.label', { count: Number(sRecordCount), countText: formatCount(sRecordCount) }),
              ]
                  .filter(Boolean)
                  .join(' · '),
        sPriv && t('workspace.controls.privileges.label', { privileges: sPriv }),
    ]
        .filter(Boolean)
        .join('\n');

    const handleCopyTableName = () => {
        ClipboardCopy(sQualifiedName);
    };

    return (
        <>
            <Side.Item
                data-testid={`db-table-${encodeURIComponent(sTableKey)}`}
                className="db-explorer-row"
                depth={props.pDepth}
                onClick={handleTableDetail}
                onContextMenu={handleContextMenu}
                active={sIsActive}
                tooltip={sTooltip}
                style={sIsDisabled ? { cursor: 'default' } : undefined}
            >
                <Side.ItemContent>
                    <Side.ItemIcon>{props.pTableIcon}</Side.ItemIcon>
                    <Side.ItemText>
                        <span style={sIsDisabled ? { color: 'var(--neo-text-disabled, #818181)' } : undefined}>
                            <HighlightedName pText={String(props.pTable[E_TABLE_INFO.TB_NM] ?? '')} pQuery={props.pQuery ?? ''} />
                        </span>
                    </Side.ItemText>
                </Side.ItemContent>
                <div className="db-explorer-row-tail is-count">
                    {!sIsDisabled && sRecordCount !== undefined && <span className="r-txt">{formatRowCount(sRecordCount)}</span>}
                    <div className="db-explorer-row-actions">
                        <Button.Copy size="side" variant="ghost" isToolTip toolTipContent={t('db-tree.copy-table.label')} aria-label={t('db-tree.copy-table.label')} onClick={handleCopyTableName} />
                        {sIsTagTable && !sIsDisabled && (
                            <Button
                                size="side"
                                variant="ghost"
                                isToolTip
                                toolTipContent={t('db-tree.open-viewer.label')} aria-label={t('db-tree.open-viewer.label')}
                                icon={<LuChartLine size={16} />}
                                onClick={(e) => props.pHandleOpenDataViewer(e, props.pTable)}
                            />
                        )}
                    </div>
                </div>
                {!sIsDisabled && <Side.ItemArrow isOpen={sIsOpen} onToggle={() => setIsOpen(!sIsOpen)} />}
            </Side.Item>
            {!sIsDisabled && sIsOpen && (
                <ColumnDiv
                    pTableKey={sTableKey}
                    pDepth={props.pDepth + 1}
                    pTableType={sTableType}
                    pShowHiddenObj={props.pShowHiddenObj}
                    pDatabaseId={props.pTable[E_TABLE_INFO.DB_ID].toString()}
                    pTableId={props.pTable[E_TABLE_INFO.TB_ID].toString()}
                />
            )}
        </>
    );
};

interface ColumnDivPropsType {
    pTableKey: string;
    pDepth: number;
    pTableType: number;
    pShowHiddenObj: boolean;
    pDatabaseId: string;
    pTableId: string;
}
// Columns / index rows follow the table row layout: the trailing meta text (data type,
// index type) is swapped for the copy button while the row is hovered or has the keyboard.
const ColumnRow = ({ pColumn, pDepth }: { pColumn: (string | number)[]; pDepth: number }): JSX.Element => {
    const { t } = useTranslation();
    const sColumnName = pColumn[0].toString();

    return (
        <Side.Item data-testid={`column-${encodeURIComponent(sColumnName)}`} className="db-explorer-row" depth={pDepth}>
            <Side.ItemContent>
                <Side.ItemText>{sColumnName}</Side.ItemText>
            </Side.ItemContent>
            <div className="db-explorer-row-tail">
                <span className="r-txt" data-testid="column-type">
                    {formatDisplayColumnType(pColumn[1], pColumn[2])}
                    {Number(pColumn[1]) === 5 && ` (${pColumn[2]})`}
                </span>
                <div className="db-explorer-row-actions">
                    <Button.Copy size="side" variant="ghost" isToolTip toolTipContent={t('db-tree.copy-column.label')} aria-label={t('db-tree.copy-column.label')} onClick={() => ClipboardCopy(sColumnName)} />
                </div>
            </div>
        </Side.Item>
    );
};

const IndexRow = ({ pIndex, pTableType, pDepth }: { pIndex: (string | number)[]; pTableType: number; pDepth: number }): JSX.Element => {
    const { t } = useTranslation();
    const sIndexName = pIndex[1].toString();
    const sIndexType = `${CheckIndexFlag(Number(pIndex[2]), pTableType)} (${pIndex[0]})`.trim();

    return (
        <Side.Item data-testid={`index-${getIndexRowKey(sIndexName, pIndex[0])}`} className="db-explorer-row" depth={pDepth} tooltip={`${sIndexName}\n${sIndexType}`}>
            <Side.ItemContent>
                <Side.ItemText>{sIndexName}</Side.ItemText>
            </Side.ItemContent>
            <div className="db-explorer-row-tail">
                <span className="r-txt" data-testid="index-type">
                    {sIndexType}
                </span>
                <div className="db-explorer-row-actions">
                    <Button.Copy size="side" variant="ghost" isToolTip toolTipContent={t('db-tree.copy-index.label')} aria-label={t('db-tree.copy-index.label')} onClick={() => ClipboardCopy(sIndexName)} />
                </div>
            </div>
        </Side.Item>
    );
};

const ColumnSkeleton = ({ count = 5, depth }: { count?: number; depth: number }) => {
    return (
        <div className="column-skeleton-wrapper">
            {Array.from({ length: count }).map((_, index) => (
                <Side.Item depth={depth} className="table-column-content" key={`skeleton-${index}`}>
                    <Side.ItemContent>
                        <div className="table-column-content-row">
                            <div className="skeleton skeleton-text" style={{ width: '60%' }}></div>
                            <div className="skeleton skeleton-text" style={{ width: '25%' }}></div>
                        </div>
                    </Side.ItemContent>
                </Side.Item>
            ))}
        </div>
    );
};

const LabelSkeleton = ({ depth }: { depth: number }) => {
    return (
        <Side.Item depth={depth}>
            <div className="table-rap-label-content" style={{ height: '21px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div className="skeleton skeleton-text" style={{ width: '12px', height: '12px', minWidth: '12px', marginRight: '4px' }}></div>
                <div className="skeleton skeleton-text" style={{ width: '70px', height: '14px' }}></div>
            </div>
        </Side.Item>
    );
};

/** A catalog read's rows, as useSideRead takes them. */
const readRows = async (aRead: Promise<any>) => {
    const sRes = await aRead;
    const sFailure = getFileRequestFailureDetails(sRes);
    return sFailure ? { success: false, ...sFailure } : { success: true, data: (sRes.data?.rows ?? []) as (string | number)[][] };
};

const ColumnDiv = (props: ColumnDivPropsType): JSX.Element => {
    const { t } = useTranslation();
    const [sColOpen, setColOpen] = useState<boolean>(false);
    const [sIndexOpen, setIndexOpen] = useState<boolean>(false);
    const [sColumnList, setColumnList] = useState<(string | number)[][]>([]);
    const [sIndexList, setIndexList] = useState<(string | number)[][]>([]);
    const [sColumnsLoading, setColumnsLoading] = useState<boolean>(false);
    const [sIndexLoading, setIndexLoading] = useState<boolean>(true);
    const sColumnRead = useSideRead(`columns:${props.pTableKey}`, () => readRows(getTableInfo(props.pDatabaseId, props.pTableId)), setColumnList, t('db-tree.load-columns-error.error'));
    const sIndexRead = useSideRead(`indexes:${props.pTableKey}`, () => readRows(getColumnIndexInfo(props.pDatabaseId, props.pTableId)), setIndexList, t('file-save.request-failed.error'));

    const checkDisplay = (aColumn: string, aData?: (string | number)[]): boolean => {
        // if (!props.pShowHiddenObj) return true;
        switch (aColumn) {
            case 'column': {
                if (!aData) return false;
                if (aData[3].toString() === '65534') return false;
                if (aData[3].toString() === '0' && aData[0].toString() === '_ARRIVAL_TIME') return false;
                if (aData[3].toString() === '0' && aData[0].toString() === '_ROWID') return false;
                return true;
            }
            default:
                return true;
        }
    };

    const handleColumnsToggle = async () => {
        const newColOpen = !sColOpen;
        setColOpen(newColOpen);

        if (newColOpen) {
            setColumnsLoading(true);
            await sColumnRead.reload();
            setTimeout(() => {
                setColumnsLoading(false);
            }, 350);
        }
    };

    const handleIndexToggle = () => {
        setIndexOpen(!sIndexOpen);
    };

    useEffect(() => {
        const fetchIndexCheck = async () => {
            setIndexLoading(true);
            await sIndexRead.reload();
            setTimeout(() => {
                setIndexLoading(false);
            }, 350);
        };

        fetchIndexCheck();
    }, [props.pDatabaseId, props.pTableId]);

    // Filter columns and indexes
    const visibleColumns = sColumnList.filter((col) => checkDisplay('column', col));
    const visibleIndexes = sIndexList.filter(() => checkDisplay('index'));

    return (
        <div data-testid={`db-table-tree-${encodeURIComponent(props.pTableKey)}`}>
            {sIndexLoading ? (
                <LabelSkeleton depth={props.pDepth} />
            ) : (
                <>
                    {/* Columns Section */}
                    <Side.Item data-testid="columns-toggle" depth={props.pDepth} onClick={handleColumnsToggle}>
                        <Side.ItemContent>
                            <Side.ItemIcon>
                                <LuColumns3 size={16} />
                            </Side.ItemIcon>
                            <Side.ItemText>{t('db-tree.columns.label')}</Side.ItemText>
                        </Side.ItemContent>
                        {visibleColumns.length > 0 && <div className="r-txt">{visibleColumns.length}</div>}
                        <Side.ItemArrow isOpen={sColOpen} />
                    </Side.Item>
                    {sColOpen && (
                        <>
                            {sColumnRead.error && (
                                <Side.LoadError
                                    data-testid="columns-load-error"
                                    pReason={sColumnRead.error}
                                    pLastLoadedAt={sColumnList.length > 0 ? sColumnRead.loadedAt : undefined}
                                    pRetrying={sColumnRead.loading}
                                    pOnRetry={sColumnRead.reload}
                                />
                            )}
                            {sColumnsLoading && !sColumnRead.error ? (
                                <ColumnSkeleton count={3} depth={props.pDepth + 1} />
                            ) : visibleColumns.length > 50 ? (
                                <Virtuoso
                                    className="scrollbar-dark"
                                    style={{ height: '40vh' }}
                                    data={visibleColumns}
                                    itemContent={(_, bColumn) => <ColumnRow pColumn={bColumn} pDepth={props.pDepth + 1} />}
                                />
                            ) : (
                                <div>
                                    {visibleColumns.map((bColumn, index) => (
                                        <ColumnRow key={`${props.pTableKey}-col-${index}`} pColumn={bColumn} pDepth={props.pDepth + 1} />
                                    ))}
                                </div>
                            )}
                        </>
                    )}

                    {/* Index Section */}
                    {(visibleIndexes.length > 0 || sIndexRead.error) && (
                        <>
                            <Side.Item data-testid="indexes-toggle" depth={props.pDepth} onClick={visibleIndexes.length > 0 ? handleIndexToggle : undefined}>
                                <Side.ItemContent>
                                    <Side.ItemIcon>
                                        <LuListOrdered size={16} />
                                    </Side.ItemIcon>
                                    <Side.ItemText>{t('db-tree.index.label')}</Side.ItemText>
                                </Side.ItemContent>
                                {visibleIndexes.length > 0 && <div className="r-txt">{visibleIndexes.length}</div>}
                                {visibleIndexes.length > 0 && <Side.ItemArrow isOpen={sIndexOpen} />}
                            </Side.Item>
                            {sIndexRead.error && (
                                <Side.LoadError
                                    data-testid="indexes-load-error"
                                    pReason={sIndexRead.error}
                                    pLastLoadedAt={sIndexList.length > 0 ? sIndexRead.loadedAt : undefined}
                                    pRetrying={sIndexRead.loading}
                                    pOnRetry={sIndexRead.reload}
                                />
                            )}
                            {sIndexOpen && (
                                <>
                                    {visibleIndexes.length > 50 ? (
                                        <Virtuoso
                                            className="scrollbar-dark"
                                            style={{ height: '40vh' }}
                                            data={visibleIndexes}
                                            itemContent={(_, aIndex) => <IndexRow pIndex={aIndex} pTableType={props.pTableType} pDepth={props.pDepth + 1} />}
                                        />
                                    ) : (
                                        <div>
                                            {visibleIndexes.map((aIndex, index) => (
                                                <IndexRow key={`${props.pTableKey}-idx-${index}`} pIndex={aIndex} pTableType={props.pTableType} pDepth={props.pDepth + 1} />
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </>
            )}
        </div>
    );
};
