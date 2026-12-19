import { useEffect, useRef, useState } from 'react';
import { getRequestSession } from '@/api/core/requestSession';
import { useSetRecoilState } from 'recoil';
import { LuClock3, LuColumns2, LuHistory, LuPlay, LuRows2, LuSave, LuSaveAll, LuSquare } from 'react-icons/lu';
import { ErrorBoundary, SplitPane, Pane, Page, Toast } from '@/design-system/components';
import { gBoardList, type GBoardListType } from '@/recoil/recoil';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import { sqlBasicFormatter, SQL_EDITOR_PAGE_SIZE, type STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { getChartRequestFailureReason } from '@/utils/fileRequestResult';
import { type LocationType } from '@/utils/TQL/SqlSplitHelper';
import { getId, getUserName } from '@/utils';
import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { MonacoEditor } from '../monaco/MonacoEditor';
import { TimeZoneModal } from '../modal/TimeZoneModal';
import { isKnownDatabase, TargetDatabaseChip, useTabTargetDatabase } from '@/components/database/targetDatabase';
import { applyTargetDatabase } from '@/utils/sqlTargetDatabase';
import { touchRecentDatabase } from '@/utils/targetDatabaseStore';
import { useWorkspace } from '../workspace/workspace';
import { ResultPane } from './ResultPane';
import {
    appendRun,
    sourceHint,
    wireFormat,
    withInstants,
    capture,
    EMPTY,
    hasSelection,
    isSelect,
    MAX_BYTES,
    MAX_RESULTS,
    targets,
    type ResultRun,
    type RunLog,
    type Span,
} from './results';
import { queryLog, recordRun, trackQuery } from './queryLog';
import './index.scss';

const initialLocation: LocationType = {
    position: { column: 1, lineNumber: 1 },
    selection: {
        endColumn: 1,
        endLineNumber: 1,
        positionColumn: 1,
        positionLineNumber: 1,
        selectionStartColumn: 1,
        selectionStartLineNumber: 1,
        startColumn: 1,
        startLineNumber: 1,
    },
};

type Props = {
    pInfo: GBoardListType;
    pHandleSaveModalOpen: () => void;
    setIsSaveModal: (value: boolean) => void;
    pSetDragStat: (drag: boolean) => void;
    pIsActiveTab: boolean;
};

const Sql = ({ pInfo, pHandleSaveModalOpen, setIsSaveModal, pSetDragStat, pIsActiveTab }: Props) => {
    const setBoards = useSetRecoilState(gBoardList);
    const setLog = useSetRecoilState(queryLog);
    const { page } = useWorkspace();
    const [vertical, setVertical] = useState(false);
    const [sizes, setSizes] = useState<(number | string)[]>(['38%', '62%']);
    const [format, setFormat] = useState(pInfo.sqlOptions?.format || '2006-01-02 15:04:05');
    const [zone, setZone] = useState(pInfo.sqlOptions?.zone || 'LOCAL');
    const [modal, showModal] = useState(false);
    const [text, edit] = useState<string>(pInfo.code);
    const [location, locate] = useState(initialLocation);
    const [highlight, mark] = useState<Span[]>([]);
    const [notice, say] = useState('');
    const [busy, setBusy] = useState(false);
    const [runs, setRuns] = useState<ResultRun[]>([]);
    const [selected, select] = useState('');
    const [live, setLive] = useState(false);
    const pending = useRef<AbortController>();
    const originalText = useRef(text);
    const counter = useRef(0);
    const autoStarted = useRef(false);
    const db = useTabTargetDatabase();
    const chosen = runs.find((r) => r.id === selected) ?? runs.at(-1);
    const title = pInfo.path + pInfo.name;
    const updateText = (value = '') => {
        setLive(false);
        edit(value);
        mark([]);
        setBoards((boards) => boards.map((b) => (b.id === pInfo.id ? { ...b, code: value } : b)));
    };
    const changeTarget = (value: string | null) => {
        db.setTargetDatabase(value);
        setLive(false);
        if (value) touchRecentDatabase(value);
    };

    // A batch owns one abort signal. Each completed statement becomes a separate immutable
    // observation, including the successes before a failure. Paging is an explicit new run.
    const execute = async (
        scope: 'auto' | 'all' | 'refresh' | 'live' | 'profile',
        here = location,
        previous?: ResultRun,
        take = SQL_EDITOR_PAGE_SIZE,
    ) => {
        if (pending.current) return;
        if (scope !== 'live') setLive(false);
        const session = getRequestSession();
        const request = new AbortController();
        pending.current = request;
        const { signal } = request;
        setBusy(true);
        say('');
        try {
            let batch: STATEMENT_TYPE[];
            if (previous) {
                batch = [
                    scope === 'profile'
                        ? { ...previous.query, text: 'EXPLAIN FULL ' + previous.query.text }
                        : previous.query,
                ];
            } else {
                if (db.targetDatabase && !isKnownDatabase(db.targetDatabase))
                    throw new Error('Database (' + db.targetDatabase + ') does not exist.');
                const split = await postSplitter(text, signal);
                if (signal.aborted) return;
                if (!split.success) throw new Error(split.reason || 'Could not split SQL.');
                const matches = targets(text, split.data.statements || [], here, scope === 'all');
                mark(matches.map((t) => t.range));
                if (!matches.length) {
                    say('No SQL to run here. Select a statement or use Run all.');
                    return;
                }
                const restored = pInfo.sqlOptions?.env;
                batch = applyTargetDatabase(
                    matches.map(({ query }) => (restored ? { ...query, env: { ...restored, ...query.env } } : query)),
                    db.targetDatabase,
                );
            }
            const pinnedBytes = runs.reduce((sum, r) => sum + (r.pinned ? r.bytes : 0), 0);
            for (const [i, query] of batch.entries()) {
                if (signal.aborted) break;
                const at = Date.now();
                const sequence = ++counter.current;
                const id = getId() + '-' + sequence;
                const info: RunLog = {
                    id,
                    boardId: pInfo.id,
                    file: title,
                    query,
                    at,
                    status: 'Running',
                    format: query.env?.timeformat || previous?.format || format,
                    zone: query.env?.tz || previous?.zone || zone,
                    source: previous
                        ? previous.source
                        : text === originalText.current
                          ? (pInfo.sourceContext ?? pInfo.sqlOptions?.source)
                          : undefined,
                };
                if (!info.source) info.source = sourceHint(query, getCurrentDatabaseName(), String(getUserName() || ''));
                const untrack = trackQuery(id, () => request.abort());
                setLog((old) => recordRun(old, info));
                say('Running ' + (i + 1) + ' of ' + batch.length + ' · lines ' + query.beginLine + '–' + query.endLine);
                let done: RunLog;
                let executionId: string | undefined;
                let snapshot = { data: EMPTY, bytes: 0, clipped: false };
                try {
                    const wire = wireFormat(info.format);
                    const script = sqlBasicFormatter(query.text, 1, wire, info.zone, take, {
                        ...query.env,
                        timeformat: wire,
                    });
                    const label = encodeURIComponent(
                        JSON.stringify({
                            clientId: id,
                            boardId: pInfo.id,
                            file: title,
                            zone: info.zone,
                            format: info.format,
                            database: query.env?.use || getCurrentDatabaseName(),
                            parentId: previous?.executionId,
                            take,
                        }),
                    );
                    const res = await getTqlChart(script, undefined, signal, undefined, label);
                    executionId = res?.headers?.['x-neo-execution'];
                    if (signal.aborted) throw new Error('Cancelled');
                    if (!res?.data?.success) throw new Error(getChartRequestFailureReason(res) || 'Query failed.');
                    const grid = res.data.data;
                    if (!Array.isArray(grid?.columns) || !Array.isArray(grid?.rows))
                        throw new Error('No result data returned.');
                    snapshot = capture({ ...grid, types: grid.types || [] }, MAX_BYTES - pinnedBytes);
                    snapshot.data = withInstants(snapshot.data, info.format, info.zone);
                    done = {
                        ...info,
                        status: 'Completed',
                        elapsed: res.data.elapse || Date.now() - at + 'ms',
                        count: snapshot.data.rows.length,
                        partial: grid.rows.length >= take || snapshot.clipped,
                    };
                } catch (e) {
                    const error = signal.aborted
                        ? 'Request cancelled. Check the database before retrying a write.'
                        : e instanceof Error
                          ? e.message
                          : String(e);
                    done = {
                        ...info,
                        status: signal.aborted ? 'Cancelled' : 'Failed',
                        elapsed: Date.now() - at + 'ms',
                        error,
                    };
                    setLive(false);
                } finally {
                    untrack();
                }
                if (session !== getRequestSession()) return;
                done = { ...done, executionId };
                setLog((old) => recordRun(old, done));
                if (pending.current !== request) return;
                const sameLayout =
                    previous &&
                    scope !== 'profile' &&
                    !done.error &&
                    JSON.stringify(previous.data.columns) === JSON.stringify(snapshot.data.columns) &&
                    JSON.stringify(previous.data.types) === JSON.stringify(snapshot.data.types);
                const next = { ...done, ...snapshot, take, seriesId: sameLayout ? previous.seriesId : id };
                setRuns((old) => appendRun(old, next));
                select(id);
                say('');
                if (done.status !== 'Completed') break;
            }
        } catch (e) {
            say(signal.aborted ? 'Cancelled.' : e instanceof Error ? e.message : String(e));
            setLive(false);
        } finally {
            if (pending.current === request) {
                pending.current = undefined;
                setBusy(false);
                if (signal.aborted) say('Cancelled.');
            }
        }
    };
    const currentAction = useRef(execute);
    currentAction.current = execute;
    useEffect(
        () => () => {
            pending.current?.abort();
            pending.current = undefined;
        },
        [],
    );
    useEffect(() => {
        if (!pInfo.autoRun || autoStarted.current) return;
        autoStarted.current = true;
        setBoards((old) => old.map((b) => (b.id === pInfo.id ? { ...b, autoRun: false } : b)));
        void currentAction.current('all');
    }, [pInfo.autoRun, pInfo.id, setBoards]);
    useEffect(() => {
        if (!live || !chosen || busy || !pIsActiveTab || !isSelect(chosen.query)) return;
        const timer = window.setInterval(() => {
            if (!document.hidden) void currentAction.current('live', undefined, chosen, chosen.take);
        }, 5000);
        return () => window.clearInterval(timer);
    }, [live, chosen, busy, pIsActiveTab]);

    const togglePin = (run: ResultRun) => {
        if (
            !run.pinned &&
            (runs.filter((r) => r.pinned).length >= MAX_RESULTS - 1 ||
                runs.reduce((sum, r) => sum + (r.pinned ? r.bytes : 0), run.bytes) > MAX_BYTES * 0.8)
        ) {
            Toast.error('Unpin an older result to make room for new results.');
            return;
        }
        setRuns((old) => old.map((r) => (r.id === run.id ? { ...r, pinned: !r.pinned } : r)));
    };
    return (
        <>
            <Page className="nw-sql">
                <div className="nw-runbar">
                    <button
                        className="nw-btn primary"
                        data-testid="sql-run"
                        title="Ctrl+Enter"
                        onClick={() => (busy ? pending.current?.abort() : execute('auto'))}
                    >
                        {busy ? <LuSquare /> : <LuPlay />}
                        {busy ? 'Stop' : hasSelection(location) ? 'Run selection' : 'Run statement'}
                    </button>
                    <button
                        className="nw-btn"
                        data-testid="sql-run-all"
                        disabled={busy || !text.trim()}
                        onClick={() => execute('all')}
                    >
                        Run all
                    </button>
                    {db.databases.length > 1 && (
                        <TargetDatabaseChip
                            sessionDatabase={db.sessionDatabase}
                            databases={db.databases}
                            value={db.targetDatabase}
                            onChange={changeTarget}
                            onOpen={db.reload}
                        />
                    )}
                    {pInfo.sqlOptions?.env && Object.keys(pInfo.sqlOptions.env).length > 0 && (
                        <button
                            className="nw-btn"
                            title="Remove restored execution options"
                            onClick={() =>
                                setBoards((old) =>
                                    old.map((b) =>
                                        b.id === pInfo.id ? { ...b, sqlOptions: { ...b.sqlOptions, env: undefined } } : b,
                                    ),
                                )
                            }
                        >
                            Restored options ×
                        </button>
                    )}
                    <span className="nw-line-number">
                        Ln {location.position.lineNumber} · Col {location.position.column}
                    </span>
                    <button
                        className="nw-btn"
                        data-testid="sql-time-format"
                        title="Time format / Time zone"
                        onClick={() => showModal(true)}
                    >
                        <LuClock3 />
                        {zone}
                    </button>
                    <button
                        className="nw-icon"
                        title="Query history for this tab"
                        aria-label="Query history for this tab"
                        onClick={() => page('history', { target: pInfo.id })}
                    >
                        <LuHistory />
                    </button>
                    <button
                        className="nw-icon"
                        aria-label="Toggle split direction"
                        title="Toggle split direction"
                        onClick={() => {
                            setVertical(!vertical);
                            setSizes(vertical ? ['38%', '62%'] : ['43%', '57%']);
                        }}
                    >
                        {vertical ? <LuRows2 /> : <LuColumns2 />}
                    </button>
                    <button className="nw-icon" title="Save" aria-label="Save" onClick={pHandleSaveModalOpen}>
                        <LuSave />
                    </button>
                    <button
                        className="nw-icon"
                        aria-label="Save as"
                        title="Save as"
                        data-testid="sql-save-as"
                        onClick={() => setIsSaveModal(true)}
                    >
                        <LuSaveAll />
                    </button>
                </div>
                <div className="nw-sql-split">
                    <SplitPane
                        split={vertical ? 'vertical' : 'horizontal'}
                        onDragEnd={() => pSetDragStat(false)}
                        onDragStart={() => pSetDragStat(true)}
                        sizes={sizes}
                        onChange={setSizes}
                    >
                        <Pane minSize={vertical ? 160 : 65}>
                            <MonacoEditor
                                pIsActiveTab={pIsActiveTab}
                                pText={text}
                                pLang="sql"
                                onChange={updateText}
                                onRunCode={(_, here) => execute('auto', here)}
                                onSelectLine={locate}
                                executionRanges={highlight}
                            />
                        </Pane>
                        <Pane minSize={vertical ? 250 : 160}>
                            <ErrorBoundary name="tab-result:sql" variant="region" resetKeys={[selected]}>
                                <ResultPane
                                    runs={runs}
                                    run={chosen}
                                    busy={busy}
                                    notice={notice}
                                    pin={togglePin}
                                    choose={(id) => {
                                        setLive(false);
                                        select(id);
                                        say('');
                                    }}
                                    live={live}
                                    setLive={setLive}
                                    initialView={pInfo.sqlOptions?.view}
                                    refresh={(r, take) => execute('refresh', location, r, take || r.take)}
                                    profile={(r) => execute('profile', location, r, 5000)}
                                />
                            </ErrorBoundary>
                        </Pane>
                    </SplitPane>
                </div>
            </Page>
            <TimeZoneModal
                isOpen={modal}
                formatInitValue={format}
                zoneInitValue={zone}
                onClose={({ timeFormat, timeZone }) => {
                    setFormat(timeFormat);
                    setZone(timeZone);
                    showModal(false);
                }}
            />
        </>
    );
};
export default Sql;
