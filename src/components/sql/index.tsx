import { useEffect, useMemo, useRef, useState } from 'react';
import { DocumentBand } from '@/components/screens/library/DocumentTab';
import { ErrorBoundary, Pane, SplitPane } from '@/design-system/components';
import { TabTargetDatabaseResolver, useTabOwner, type GBoardListType, type TabTargetDatabaseValue } from '@/features/tabs/runtime';
import { OpenInToolModal, type OpenInToolSource } from '@/components/screens/shared/OpenInToolModal';
import { useHomeOpen } from '@/components/screens/home/useHomeOpen';
import { getUserName } from '@/utils';
import { touchRecentDatabase } from '@/utils/targetDatabaseStore';
import type { LocationType } from '@/utils/TQL/SqlSplitHelper';
import { MonacoEditor, type EditorHandle } from '../monaco/MonacoEditor';
import { TimeZoneModal } from '../modal/TimeZoneModal';
import { ResultPane } from './ResultPane';
import { isSelect, readSource, renameTable, type SqlResult } from './sqlResult';
import { SqlToolbar, type CursorHandle } from './SqlToolbar';
import { useSqlRuns } from './useSqlRuns';
import styles from './Sql.module.scss';

interface SqlProps {
    pInfo: GBoardListType;
    externalSyncRevision?: number;
    pHandleSaveModalOpen: any;
    setIsSaveModal: (aValue: boolean) => void;
    pSetDragStat: any;
    pIsActiveTab: boolean;
}

const Sql = (props: SqlProps) => <TabTargetDatabaseResolver>{(database) => <SqlEditor {...props} database={database} />}</TabTargetDatabaseResolver>;

const SqlEditor = ({
    database,
    pInfo,
    externalSyncRevision = 0,
    pHandleSaveModalOpen,
    setIsSaveModal,
    pSetDragStat,
    pIsActiveTab,
}: SqlProps & { database: TabTargetDatabaseValue }) => {
    const owner = useTabOwner(pInfo.id);
    const open = useHomeOpen();
    const editorRef = useRef<EditorHandle | null>(null);
    const sCursor = useRef<LocationType>();
    const sCursorText = useRef<CursorHandle>(null);
    const [sIsBeside, setBeside] = useState(false);
    const [sSizes, setSizes] = useState<(string | number)[]>(['55%', '45%']);
    const [sIsTimeModal, setTimeModal] = useState(false);
    const [sOpening, setOpening] = useState<OpenInToolSource>();
    const { targetDatabase, setTargetDatabase, sessionDatabase } = database;
    const runs = useSqlRuns({ owner, board: pInfo, editorRef, cursorRef: sCursor, targetDatabase, sessionDatabase });

    // the last statement of a run is the one that failed: the run stops there
    const sLast = runs.runs.at(-1);
    const sFailed = !runs.running && sLast?.status === 'failed' ? sLast.statement : undefined;
    const sErrorLines = useMemo(() => sFailed && { begin: sFailed.beginLine, end: sFailed.endLine }, [sFailed]);

    useEffect(() => {
        // A replace can shorten the document without another mouse click.
        const position = editorRef.current?.getPosition();
        const selection = editorRef.current?.getSelection();
        sCursor.current = position && selection ? { position, selection } : undefined;
    }, [externalSyncRevision]);

    // A tab opened from a New-tab example runs once on arrival, so its result is already showing.
    useEffect(() => {
        if (!pInfo.autoRun) return;
        owner.update((board) => ({ ...board, autoRun: false }));
        void runs.run();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const changeCode = (code: string | undefined) => {
        if (code !== undefined) owner.update((board) => ({ ...board, code }));
    };

    /**
     * Picking a database says nothing anywhere else. The console is shared by every tab, so a line
     * about this worksheet's chip would surface while the user is running something in another one
     * — the chip's own label says which database is in play.
     */
    const changeDatabase = (aDatabase: string | null) => {
        setTargetDatabase(aDatabase);
        if (aDatabase) touchRecentDatabase(aDatabase);
        runs.forgetDatabase();
    };

    const rename = ({ statement }: SqlResult, aFrom: string, aTo: string) => changeCode(renameTable(owner.read()?.code ?? pInfo.code, statement, aFrom, aTo));

    // a bridge's tables are not this server's: no other tool can read them
    const sourceOf = ({ statement }: SqlResult) =>
        statement.env?.bridge || !isSelect(statement)
            ? undefined
            : readSource(statement.text, statement.env?.use || sessionDatabase || '', String(getUserName()).toUpperCase());
    const sSource = runs.current && sourceOf(runs.current);

    return (
        <div className={styles.editor}>
            <SqlToolbar
                tabId={pInfo.id}
                name={pInfo.name}
                runs={runs}
                database={database}
                onDatabase={changeDatabase}
                cursorRef={sCursorText}
                isSaved={pInfo.savedCode === pInfo.code}
                onSave={pHandleSaveModalOpen}
                onSaveAs={() => setIsSaveModal(true)}
                onHistory={() => open.screen('history')}
                onTimeZone={() => setTimeModal(true)}
            />
            <DocumentBand tabId={pInfo.id} />
            <div className={styles.frame}>
                <SplitPane
                    split={sIsBeside ? 'vertical' : 'horizontal'}
                    onDragEnd={() => pSetDragStat(false)}
                    onDragStart={() => pSetDragStat(true)}
                    sizes={sSizes}
                    onChange={setSizes}
                >
                    <Pane minSize={80} boundaryResetKeys={[externalSyncRevision]}>
                        <div className={styles.code}>
                            <MonacoEditor
                                owner={owner}
                                pIsActiveTab={pIsActiveTab}
                                pText={pInfo.code}
                                editorRef={editorRef}
                                pLang="sql"
                                errorLines={sErrorLines}
                                onChange={changeCode}
                                onRunCode={(_, aLocation) => runs.run(false, aLocation)}
                                onSelectLine={(aLocation) => {
                                    sCursor.current = aLocation;
                                    sCursorText.current?.show(aLocation.position);
                                }}
                            />
                        </div>
                    </Pane>
                    <Pane minSize={80}>
                        {/* The result side on its own: a result that cannot be shown does not take the query editor with
                            it, so the query can be fixed and run again — the next result is shown afresh. */}
                        <ErrorBoundary name="tab-result:sql" variant="region" resetKeys={[runs.current, runs.running, runs.failure]}>
                            <ResultPane
                                runs={runs}
                                isBeside={sIsBeside}
                                onBeside={setBeside}
                                onOpenIn={sSource && (() => setOpening(sSource))}
                                onTimeFormat={() => setTimeModal(true)}
                                hint={{ onRename: rename, onOpenCatalog: () => open.screen('catalog') }}
                            />
                        </ErrorBoundary>
                    </Pane>
                </SplitPane>
            </div>
            {sOpening ? <OpenInToolModal isOpen from="sql" source={sOpening} onClose={() => setOpening(undefined)} /> : null}
            <TimeZoneModal
                isOpen={sIsTimeModal}
                formatInitValue={runs.time.timeFormat}
                zoneInitValue={runs.time.timeZone}
                onClose={(aTime) => {
                    runs.changeTime(aTime);
                    setTimeModal(false);
                }}
            />
        </div>
    );
};

export default Sql;
