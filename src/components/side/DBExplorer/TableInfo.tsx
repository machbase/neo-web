import './TableInfo.scss';
import { isMountedDatabaseName, normalizeDatabaseId } from '@/utils/currentDatabaseState';
import { getTableInfo, getColumnIndexInfo, getRecordCount, unMountDB, mountDB, backupStatus } from '@/api/repository/api';
import React, { useEffect, useRef, useState } from 'react';
import { FaDatabase, TfiLayoutColumn3Alt, FaUser } from '@/assets/icons/Icon';
import MaterialIcon from '@/components/common/MaterialIcon';
import { generateUUID, getUserName, isCurUserEqualAdmin } from '@/utils';
import { TbDatabaseMinus, TbDatabasePlus, TbFileDatabase } from 'react-icons/tb';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { Loader } from '@/components/loader';
import { ErrorBoundary, Toast } from '@/design-system/components';
import { IsKeyword, MountNameRegEx } from '@/utils/database';
import { LuDatabaseBackup } from 'react-icons/lu';
import { gBoardList, gSelectedTab } from '@/recoil/recoil';
import { normalizeBackupStatus } from '@/components/database/backup/backupPayload';
import { useRecoilState, useSetRecoilState } from 'recoil';
import {
    CheckIndexFlag, CheckTableFlag, E_TABLE_INFO, E_TABLE_TYPE, TableTypeOrderList,
    buildDataViewerColumnConfigFromColumnRows, buildQualifiedTableName, describeTablePrivilege, formatDisplayColumnType, getIndexRowKey, getTableTypeIconColor,
} from './utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { Tooltip } from 'react-tooltip';
import { Virtuoso } from 'react-virtuoso';
import { Alert, Button, Input, Page, Side } from '@/design-system/components';
import { VscFilter, VscFilterFilled } from 'react-icons/vsc';
import { DbFilterStat, formatCount, normalizeQuery } from './explorerFilter';
import { HighlightedName } from './HighlightedName';
import { TableTypeFilterMenu } from './TableTypeFilterMenu';

const TAB_TYPE = 'DBTable';
/** The type menu's outer width — its 184px body plus the shared Popover's 8px side padding. */
const TYPE_MENU_WIDTH = 200;

export const BackupTableInfo = ({ pValue, pRefresh, pBackupRefresh }: any) => {
    const [sBkCollapseTree, setBkCollapseTree] = useState(true);
    const [sBoardList, setBoardList] = useRecoilState<any[]>(gBoardList);
    const setSelectedTab = useSetRecoilState<any>(gSelectedTab);

    const handleBackup = async (e: React.MouseEvent) => {
        e.stopPropagation();

        const sResBackupStatus: any = await backupStatus();
        const sStatusCode = normalizeBackupStatus(sResBackupStatus?.success ? sResBackupStatus?.data : undefined);

        if (sStatusCode.path === '') pBackupRefresh();

        const sExistKeyTab = sBoardList.reduce((prev: boolean, cur: any) => {
            return prev || cur.type === 'backupdb';
        }, false);

        if (sExistKeyTab) {
            const aTarget = sBoardList.find((aBoard: any) => aBoard.type === 'backupdb');
            setBoardList((aBoardList: any) => {
                return aBoardList.map((aBoard: any) => {
                    if (aBoard.id === aTarget.id) {
                        return {
                            ...aTarget,
                            name: `DATABASE: backup`,
                            code: sStatusCode,
                            savedCode: undefined,
                        };
                    }
                    return aBoard;
                });
            });
            setSelectedTab(aTarget.id);
            return;
        } else {
            const sId = generateUUID();
            setBoardList([
                ...sBoardList,
                {
                    id: sId,
                    type: 'backupdb',
                    name: `DATABASE: backup`,
                    code: sStatusCode,
                    savedCode: undefined,
                    path: '',
                },
            ]);
            setSelectedTab(sId);
            return;
        }
    };

    return (
        <>
            <Side.Collapse pCallback={() => setBkCollapseTree(!sBkCollapseTree)} pCollapseState={sBkCollapseTree}>
                <span>BACKUPS</span>
                <Button.Group>
                    <Button size="side" variant="ghost" isToolTip toolTipContent="Database backup" icon={<LuDatabaseBackup size={12} />} onClick={handleBackup} />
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
                    <TbFileDatabase className="size-16" color={backupInfo.isMount ? 'rgb(196,196,196)' : '#939498'} />
                </Side.ItemIcon>
                <Side.ItemText>{backupInfo?.path}</Side.ItemText>
            </Side.ItemContent>
            <Side.ItemAction>
                {sMountState !== 'LOADING' ? (
                    <Button
                        size="side"
                        variant="ghost"
                        isToolTip
                        toolTipContent={backupInfo.isMount ? 'Database unmount' : 'Database mount'}
                        icon={backupInfo.isMount ? <TbDatabaseMinus size={13} /> : <TbDatabasePlus size={13} />}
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
                            <span>{`Do you want to unmount this database (${backupInfo.path} = ${backupInfo.mountName ?? ''})?`}</span>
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
                            <span>Do you want to mount this database?</span>
                            <Page.Space />
                            <Input ref={sMountAliasRef} type="text" autoFocus label="Name" value={sMountAliasRef?.current?.value ?? sMountAlias} onChange={handleMountName} />
                            {IsKeyword(sMountAliasRef?.current?.value) && <Alert variant="error" message={'Mount name cannot be a keyword.'} />}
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
    const setSelectedTab = useSetRecoilState<any>(gSelectedTab);
    const [sBoardList, setBoardList] = useRecoilState<any[]>(gBoardList);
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

    const handleDBTablePage = (aCurLoginUserNm: string, aTableInfo: (number | string)[]) => {
        const sExistKeyTab = sBoardList.reduce((prev: boolean, cur: any) => {
            return prev || cur.type === TAB_TYPE;
        }, false);

        let sApplyTabID = generateUUID();

        if (sExistKeyTab) {
            const aTarget = sBoardList.find((aBoard: any) => aBoard.type === TAB_TYPE);
            sApplyTabID = aTarget.id;
            setBoardList((aBoardList: any) => {
                return aBoardList.map((aBoard: any) => {
                    if (aBoard.id === aTarget.id) {
                        return {
                            ...aTarget,
                            name: `TABLE: ${aTableInfo[3]}`,
                            code: { curUserNm: aCurLoginUserNm, tableInfo: aTableInfo },
                            savedCode: false,
                        };
                    }
                    return aBoard;
                });
            });
        } else {
            setBoardList([
                ...sBoardList,
                {
                    id: sApplyTabID,
                    type: TAB_TYPE,
                    name: `TABLE: ${aTableInfo[3]}`,
                    code: { curUserNm: aCurLoginUserNm, tableInfo: aTableInfo },
                    savedCode: false,
                    path: '',
                },
            ]);
        }
        setSelectedTab(sApplyTabID);
    };

    const handleOpenDataViewer = async (e: React.MouseEvent, aTableInfo: (number | string)[]) => {
        e.stopPropagation();
        if (CheckTableFlag(Number(aTableInfo[E_TABLE_INFO.TB_TYPE])) !== E_TABLE_TYPE.TAG) return;

        let columnConfig = buildDataViewerColumnConfigFromColumnRows();
        try {
            const res = await getTableInfo(String(aTableInfo[E_TABLE_INFO.DB_ID] ?? ''), String(aTableInfo[E_TABLE_INFO.TB_ID] ?? ''));
            columnConfig = buildDataViewerColumnConfigFromColumnRows(res.data?.rows);
        } catch (err) {
            Toast.error(err instanceof Error ? err.message : 'Failed to load table columns.');
        }

        const code = {
            dbName: String(aTableInfo[E_TABLE_INFO.DB_NM] ?? ''),
            userName: String(aTableInfo[E_TABLE_INFO.USER_NM] ?? ''),
            tableName: String(aTableInfo[E_TABLE_INFO.TB_NM] ?? ''),
            tableType: E_TABLE_TYPE.TAG,
            databaseId: String(aTableInfo[E_TABLE_INFO.DB_ID] ?? ''),
            ...columnConfig,
        };
        const existing = sBoardList.find((board) => board.type === 'DataViewer');
        if (existing) {
            setBoardList((boardList) =>
                boardList.map((board) =>
                    board.id === existing.id
                        ? {
                              ...board,
                              name: `DATA: ${code.tableName}`,
                              code,
                              savedCode: false,
                          }
                        : board,
                ),
            );
            setSelectedTab(existing.id);
            return;
        }

        const id = generateUUID();
        setBoardList([
            ...sBoardList,
            {
                id,
                type: 'DataViewer',
                name: `DATA: ${code.tableName}`,
                path: '',
                code,
                panels: [],
                range_bgn: '',
                range_end: '',
                sheet: [],
                savedCode: false,
            },
        ]);
        setSelectedTab(id);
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
        else Toast.error(sRes?.data?.reason ?? sRes?.statusText ?? 'Unmount failed.');
    };

    return (
        <>
            {/* DB */}
            {pValue && pValue.dbName && (
                <Side.Item data-testid={`db-node-${encodeURIComponent(pValue.dbName)}`} onClick={() => setCollapseTree(!sCollapseTree)}>
                    <Side.ItemContent>
                        <Side.ItemArrow isOpen={sIsExpanded} />
                        <Side.ItemIcon>
                            <FaDatabase size={13} />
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
                                aria-label={sHasFilter ? `Table type filter (${sSelectedCount} selected)` : 'Filter table types'}
                                aria-haspopup="true"
                                aria-expanded={sFilterMenu.open}
                                onClick={handleOpenFilterMenu}
                            >
                                {sHasFilter ? <VscFilterFilled size={11} /> : <VscFilter size={11} />}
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
                            <Button size="side" variant="ghost" isToolTip toolTipContent="Database unmount" icon={<TbDatabaseMinus size={13} />} onClick={handleUnmountModal} />
                        )}
                    </Side.ItemAction>
                </Side.Item>
            )}
            {/* A database whose filter leaves nothing to show. Without this the node reads as
                empty, and the dropdown that caused it is the one place the filter can be seen. */}
            {sHiddenByFilter && sIsExpanded && (
                <div className={`db-explorer-filter-blocked ${pIsNarrow ? 'is-narrow' : ''}`}>
                    <span className="db-explorer-filter-blocked-text">{formatCount(sStat!.total)} hidden by type filter</span>
                    <span>·</span>
                    <button type="button" className="db-explorer-inline-link" onClick={() => pOnClearTypes?.(pValue.dbName)}>
                        Clear
                    </button>
                </div>
            )}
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
                            <span>{`Do you want to unmount this database (${pValue?.dbName})?`}</span>
                        </div>
                    }
                />
            )}
            {/* USER */}
            {pValue &&
                sIsExpanded &&
                pValue.userList.map((aUser: { userName: string; total: number; tableList: any }) => {
                    return (
                        <ErrorBoundary key={aUser.userName + '-user'} name={`db-row:${pValue.dbName}:${aUser.userName}`} variant="inline" resetKeys={[aUser]} fallbackStyle={{ height: 22 }}>
                        <UserDiv
                            pShowUserIcon={pValue.userList.length > 1}
                            pUserData={aUser}
                            pShowHiddenObj={pShowHiddenObj}
                            pRefresh={pRefresh}
                            pHandleDBTablePage={handleDBTablePage}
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
                <Side.Item paddingLeft={28} onClick={() => setCollapseTree(!sCollapseTree)}>
                    <Side.ItemContent>
                        <Side.ItemArrow isOpen={sIsExpanded} />
                        <Side.ItemIcon>
                            <FaUser size={13} />
                        </Side.ItemIcon>
                        <Side.ItemText>
                            <HighlightedName pText={props.pUserData.userName} pQuery={sQuery} />
                        </Side.ItemText>
                    </Side.ItemContent>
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
                                                <ErrorBoundary name={`db-row:${sUserName}:${aTable[3] ?? bIdx}`} variant="inline" resetKeys={[aTable]} fallbackStyle={{ height: 22 }}>
                                                <TableDiv
                                                    pShowHiddenObj={props.pShowHiddenObj}
                                                    pUserName={sUserName}
                                                    pTableIcon={<TfiLayoutColumn3Alt style={{ color: getTableTypeIconColor(aTableType), rotate: '90deg' }} />}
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
    const [sIsOpen, setIsOpen] = useState<boolean>(false);
    const [sRecordCount, setRecordCount] = useState<number>(0);
    // v8.7 sends PRIV as an int64 bitmask, so the old `split('|')[1]` threw here and took the
    // whole explorer down with it. The label is derived from the mask instead.
    const sPriv = describeTablePrivilege(props?.pPriv);
    const sIsDisabled = DISABLED_TABLE_TYPES.includes(props.pTableType);
    const sTableType = Number(props.pTable[E_TABLE_INFO.TB_TYPE]);
    const sTableKey = [props.pTable[E_TABLE_INFO.DB_NM], props.pTable[E_TABLE_INFO.USER_NM], props.pTable[E_TABLE_INFO.TB_NM]].join('.');
    const sIsTagTable = CheckTableFlag(sTableType) === E_TABLE_TYPE.TAG;

    const handleTableDetail = () => {
        if (sIsDisabled) return;
        props.pHandleDBTablePage(props.pUserName, props.pTable);
        setIsOpen(!sIsOpen);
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

    const handleCopyTableName = () => {
        ClipboardCopy(sQualifiedName);
    };

    return (
        <>
            <Side.Item
                data-testid={`db-table-${encodeURIComponent(sTableKey)}`}
                className="db-explorer-row"
                paddingLeft={40}
                onClick={handleTableDetail}
                onContextMenu={handleContextMenu}
                style={sIsDisabled ? { cursor: 'default' } : undefined}
            >
                <Side.ItemContent>
                    {sIsDisabled ? <div style={{ minWidth: '16px', maxWidth: '16px', marginRight: '2px' }} /> : <Side.ItemArrow isOpen={sIsOpen} />}
                    <Side.ItemIcon className={`tooltip-table-type-${props.pTable[E_TABLE_INFO.TB_ID]}`}>{props.pTableIcon}</Side.ItemIcon>
                    <Tooltip
                        place="top"
                        positionStrategy="fixed"
                        anchorSelect={`.tooltip-table-type-${props.pTable[E_TABLE_INFO.TB_ID]}`}
                        content={props.pTableType + ' table ' + sPriv}
                        delayShow={700}
                        style={{ zIndex: 9999 }}
                    />
                    <TableNameText pTable={props.pTable} disabled={sIsDisabled} qualifiedName={sQualifiedName} query={props.pQuery ?? ''} />
                </Side.ItemContent>
                <div className="db-explorer-row-tail">
                    {!sIsDisabled && <span className="r-txt">{sRecordCount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}</span>}
                    <div className="db-explorer-row-actions">
                        <Button.Copy size="side" variant="ghost" isToolTip toolTipContent="Copy table name" onClick={handleCopyTableName} />
                        {sIsTagTable && !sIsDisabled && (
                            <Button
                                size="side"
                                variant="ghost"
                                isToolTip
                                toolTipContent="Open Data Viewer"
                                icon={<MaterialIcon name="query_stats" size={14} />}
                                onClick={(e) => props.pHandleOpenDataViewer(e, props.pTable)}
                            />
                        )}
                    </div>
                </div>
            </Side.Item>
            {!sIsDisabled && sIsOpen && (
                <ColumnDiv
                    pTableKey={sTableKey}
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
    pTableType: number;
    pShowHiddenObj: boolean;
    pDatabaseId: string;
    pTableId: string;
}
const TableNameText = ({ pTable, disabled, qualifiedName, query }: { pTable: (string | number)[]; disabled: boolean; qualifiedName: string; query: string }) => {
    const tableName = String(pTable[E_TABLE_INFO.TB_NM] ?? '');
    const tooltipId = `table-name-${pTable[E_TABLE_INFO.TB_ID]}`;

    return (
        <Side.ItemText>
            <div className={`table-name-text tooltip-${tooltipId}`} style={disabled ? { color: 'var(--neo-text-disabled, #818181)' } : undefined}>
                <HighlightedName pText={tableName} pQuery={query} />
            </div>
            <Tooltip place="top" positionStrategy="fixed" anchorSelect={`.tooltip-${tooltipId}`} content={qualifiedName} delayShow={700} style={{ zIndex: 9999 }} />
        </Side.ItemText>
    );
};

const ColumnNameText = ({ columnName }: { columnName: string }) => {
    const tooltipId = `column-name-${columnName.replace(/[^a-zA-Z0-9]/g, '_')}`;

    return (
        <Side.ItemText>
            <div className={`column-name-text tooltip-${tooltipId}`}>{columnName}</div>
            <Tooltip place="top" positionStrategy="fixed" anchorSelect={`.tooltip-${tooltipId}`} content={columnName} delayShow={700} style={{ zIndex: 9999 }} />
        </Side.ItemText>
    );
};

// Columns / index rows follow the table row layout: the trailing meta text (data type,
// index type) is swapped for the copy button while the row is hovered.
const ColumnRow = ({ pColumn, pIsLast }: { pColumn: (string | number)[]; pIsLast: boolean }): JSX.Element => {
    const sColumnName = pColumn[0].toString();

    return (
        <Side.Item data-testid={`column-${encodeURIComponent(sColumnName)}`} className="db-explorer-row" paddingLeft={71}>
            <Side.ItemContent>
                <Side.ItemIcon>{pIsLast ? '└' : '├'}</Side.ItemIcon>
                <ColumnNameText columnName={sColumnName} />
            </Side.ItemContent>
            <div className="db-explorer-row-tail">
                <span className="r-txt" data-testid="column-type">
                    {formatDisplayColumnType(pColumn[1], pColumn[2])}
                    {Number(pColumn[1]) === 5 && ` (${pColumn[2]})`}
                </span>
                <div className="db-explorer-row-actions">
                    <Button.Copy size="side" variant="ghost" isToolTip toolTipContent="Copy column name" onClick={() => ClipboardCopy(sColumnName)} />
                </div>
            </div>
        </Side.Item>
    );
};

const IndexRow = ({ pIndex, pTableType, pIsLast }: { pIndex: (string | number)[]; pTableType: number; pIsLast: boolean }): JSX.Element => {
    const sIndexName = pIndex[1].toString();

    return (
        <Side.Item data-testid={`index-${getIndexRowKey(sIndexName, pIndex[0])}`} className="db-explorer-row" paddingLeft={71}>
            <Side.ItemContent>
                <Side.ItemIcon>{pIsLast ? '└' : '├'}</Side.ItemIcon>
                <ColumnNameText columnName={sIndexName} />
            </Side.ItemContent>
            <div className="db-explorer-row-tail">
                <span className="r-txt" data-testid="index-type">
                    {CheckIndexFlag(Number(pIndex[2]), pTableType)} ({pIndex[0]})
                </span>
                <div className="db-explorer-row-actions">
                    <Button.Copy size="side" variant="ghost" isToolTip toolTipContent="Copy index name" onClick={() => ClipboardCopy(sIndexName)} />
                </div>
            </div>
        </Side.Item>
    );
};

const ColumnSkeleton = ({ count = 5 }: { count?: number }) => {
    return (
        <div className="column-skeleton-wrapper">
            {Array.from({ length: count }).map((_, index) => (
                <Side.Item paddingLeft={72} className="table-column-content" key={`skeleton-${index}`}>
                    <Side.ItemContent>
                        <span style={{ marginRight: '4px', opacity: '0.5' }}>{index >= count - 1 ? '└' : '├'}</span>
                        <div className="table-column-content-row">
                            <div className="skeleton skeleton-text" style={{ width: '60%' }}></div>
                            <div className="skeleton skeleton-text" style={{ width: '25%', marginRight: '16px' }}></div>
                        </div>
                    </Side.ItemContent>
                </Side.Item>
            ))}
        </div>
    );
};

const LabelSkeleton = () => {
    return (
        <Side.Item paddingLeft={52}>
            <div className="table-rap-label-content" style={{ height: '21px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div className="skeleton skeleton-text" style={{ width: '12px', height: '12px', minWidth: '12px', marginRight: '4px' }}></div>
                <div className="skeleton skeleton-text" style={{ width: '70px', height: '14px' }}></div>
            </div>
        </Side.Item>
    );
};

const ColumnDiv = (props: ColumnDivPropsType): JSX.Element => {
    const [sColOpen, setColOpen] = useState<boolean>(false);
    const [sIndexOpen, setIndexOpen] = useState<boolean>(false);
    const [sColumnList, setColumnList] = useState<(string | number)[][]>([]);
    const [sIndexList, setIndexList] = useState<(string | number)[][]>([]);
    const [sColumnsLoading, setColumnsLoading] = useState<boolean>(false);
    const [sIndexLoading, setIndexLoading] = useState<boolean>(true);
    const [sIndexFetched, setIndexFetched] = useState<boolean>(false);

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
            try {
                const res = await getTableInfo(props.pDatabaseId, props.pTableId);
                if (res.data && res.data.rows) {
                    setColumnList(res.data.rows);
                }
            } finally {
                setTimeout(() => {
                    setColumnsLoading(false);
                }, 350);
            }
        }
    };

    const handleIndexToggle = () => {
        setIndexOpen(!sIndexOpen);
    };

    useEffect(() => {
        const fetchIndexCheck = async () => {
            setIndexLoading(true);
            try {
                const res = await getColumnIndexInfo(props.pDatabaseId, props.pTableId);
                if (res.data && res.data.rows && res.data.rows.length > 0) {
                    setIndexList(res.data.rows);
                }
                setIndexFetched(true);
            } catch {
                setIndexFetched(true);
            } finally {
                setTimeout(() => {
                    setIndexLoading(false);
                }, 350);
            }
        };

        fetchIndexCheck();
    }, [props.pDatabaseId, props.pTableId]);

    // Filter columns and indexes
    const visibleColumns = sColumnList.filter((col) => checkDisplay('column', col));
    const visibleIndexes = sIndexList.filter(() => checkDisplay('index'));

    return (
        <div data-testid={`db-table-tree-${encodeURIComponent(props.pTableKey)}`}>
            {sIndexLoading ? (
                <LabelSkeleton />
            ) : (
                <>
                    {/* Columns Section */}
                    <Side.Item data-testid="columns-toggle" paddingLeft={52} onClick={handleColumnsToggle}>
                        <Side.ItemArrow isOpen={sColOpen} />
                        <Side.ItemText>columns</Side.ItemText>
                    </Side.Item>
                    {sColOpen && (
                        <>
                            {sColumnsLoading ? (
                                <ColumnSkeleton count={3} />
                            ) : visibleColumns.length > 50 ? (
                                <Virtuoso
                                    className="scrollbar-dark"
                                    style={{ height: '40vh', backgroundColor: 'var(--neo-menu-bg, #2d2d2d)' }}
                                    data={visibleColumns}
                                    itemContent={(index, bColumn) => <ColumnRow pColumn={bColumn} pIsLast={index === visibleColumns.length - 1} />}
                                />
                            ) : (
                                <div style={{ backgroundColor: 'var(--neo-menu-bg, #2d2d2d)' }}>
                                    {visibleColumns.map((bColumn, index) => (
                                        <ColumnRow key={`${props.pTableKey}-col-${index}`} pColumn={bColumn} pIsLast={index === visibleColumns.length - 1} />
                                    ))}
                                </div>
                            )}
                        </>
                    )}

                    {/* Index Section */}
                    {sIndexFetched && visibleIndexes.length > 0 && (
                        <>
                            <Side.Item data-testid="indexes-toggle" paddingLeft={52} onClick={handleIndexToggle}>
                                <Side.ItemArrow isOpen={sIndexOpen} />
                                <Side.ItemText>index</Side.ItemText>
                            </Side.Item>
                            {sIndexOpen && (
                                <>
                                    {visibleIndexes.length > 50 ? (
                                        <Virtuoso
                                            className="scrollbar-dark"
                                            style={{ height: '40vh', backgroundColor: 'var(--neo-menu-bg, #2d2d2d)' }}
                                            data={visibleIndexes}
                                            itemContent={(index, aIndex) => <IndexRow pIndex={aIndex} pTableType={props.pTableType} pIsLast={index === visibleIndexes.length - 1} />}
                                        />
                                    ) : (
                                        <div style={{ backgroundColor: 'var(--neo-menu-bg, #2d2d2d)' }}>
                                            {visibleIndexes.map((aIndex, index) => (
                                                <IndexRow key={`${props.pTableKey}-idx-${index}`} pIndex={aIndex} pTableType={props.pTableType} pIsLast={index === visibleIndexes.length - 1} />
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
