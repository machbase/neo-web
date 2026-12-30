import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuDownload, LuPlay, LuPlus, LuSquare } from 'react-icons/lu';
import type { WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { MonacoEditor, type EditorHandle } from '@/components/monaco/MonacoEditor';
import { Markdown } from '@/components/worksheet/Markdown';
import { Button, Pane, Screen, SplitPane } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import type { LocationType } from '@/utils/TQL/SqlSplitHelper';
import { getWindowOs } from '@/utils/utils';
import { addCsvRow, csvValue, scanCsv } from './csvText';
import { CsvTable } from './CsvTable';
import { MARKDOWN_CSS } from './DocumentPreview';
import { languageOf } from './documentKinds';
import { jsonTable } from './jsonTable';
import { ResultTable, RunResult } from './RunResult';
import type { ExportSource } from './SaveResultModal';
import { Segment } from './Segment';
import type { TableData } from './tqlOutput';
import { TimeButton } from './TimeButton';
import type { TimeSetting } from './tqlTime';
import { SQL_TIME, TQL_TIME, type DocRun, type useDocRuns } from './useDocRuns';
import { useIsFresh } from './useNewDocument';
import library from './Library.module.scss';
import styles from './DocumentEditor.module.scss';

const RUN_KEY = getWindowOs() ? 'Ctrl Enter' : '⌘ Enter';
/** How long a pause in the typing is, before what is typed is drawn. */
const PREVIEW_DELAY = 300;

export interface DocumentEditorProps {
    view: WorkspaceDocView;
    /** What it holds now, saved or not. */
    text: string;
    onChange: (aText: string) => void;
    run: DocRun | undefined;
    /** How its runs write times, once it was set. */
    time: TimeSetting | undefined;
    runs: Omit<ReturnType<typeof useDocRuns>, 'runs' | 'times'>;
    onExport: (aSource: Omit<ExportSource, 'name'>) => void;
    /** How the editor and the result share the height, from document to document. */
    sizes: (string | number)[];
    onSizes: (aSizes: (string | number)[]) => void;
}

type Common = Pick<DocumentEditorProps, 'view' | 'text' | 'onChange'>;
type Run = (aText: string, aAt?: LocationType) => void;

interface TextPaneProps extends Common {
    onRun?: Run;
    /** Asks where the cursor is; nothing before the editor was ever in use. */
    cursor?: React.MutableRefObject<() => LocationType | undefined>;
}

/** The editor. It takes the focus only when it is given it, or the document was just made: one is often looked at with the arrow keys in the list. */
const TextPane = ({ view, text, onChange, onRun, cursor }: TextPaneProps) => {
    const [sIsUsed, setIsUsed] = useState(useIsFresh(view.id));
    const sEditor = useRef<EditorHandle | null>(null);
    if (cursor)
        cursor.current = () => {
            const position = sEditor.current?.getPosition();
            const selection = sEditor.current?.getSelection();
            return sIsUsed && position && selection ? { position, selection } : undefined;
        };
    return (
        <div className={styles.editor} onFocusCapture={() => setIsUsed(true)}>
            <MonacoEditor
                editorRef={sEditor}
                pIsActiveTab={sIsUsed}
                pText={text}
                pLang={languageOf(view.kind) ?? 'plaintext'}
                onChange={(aText) => onChange(aText ?? '')}
                onRunCode={(aText, aAt) => onRun?.(aText, aAt)}
                onSelectLine={() => undefined}
            />
        </div>
    );
};

const Tools = ({ children }: { children: ReactNode }) => <div className={styles.tools}>{children}</div>;
const outlined = `${library.action} ${library.outlined}`;

const Script = ({ view, text, onChange, run, time, runs, onExport, sizes, onSizes }: DocumentEditorProps) => {
    const { t } = useTranslation();
    const cursor = useRef<() => LocationType | undefined>(() => undefined);
    const sIsSql = view.kind === 'sql';
    const sIsRunning = !!run?.since;
    const sTime = time ?? (sIsSql ? SQL_TIME : TQL_TIME);
    const sIsTimeChanged = !!run?.time && (run.time.format !== sTime.format || run.time.zone !== sTime.zone);
    const start = (aText: string, aAt?: LocationType, aIsAll = false) => void (sIsSql ? runs.runSql(view.id, aText, aAt, aIsAll) : runs.runTql(view.id, aText));
    return (
        <>
            <Tools>
                {sIsRunning ? (
                    <Button variant="secondary" size="sm" className={outlined} icon={<LuSquare size={15} />} onClick={() => runs.stop(view.id)} data-testid="library-stop">
                        {t('workspace.library.run.stop.label')}
                    </Button>
                ) : (
                    <Button variant="secondary" size="sm" className={outlined} icon={<LuPlay size={15} />} onClick={() => start(text, cursor.current())} data-testid="library-run">
                        {t(sIsSql ? 'workspace.library.run.statement.label' : 'workspace.library.run.script.label')}
                    </Button>
                )}
                {sIsSql ? (
                    <Button variant="secondary" size="sm" className={outlined} disabled={sIsRunning} onClick={() => start(text, undefined, true)} data-testid="library-run-all">
                        {t('workspace.library.run.all.label')}
                    </Button>
                ) : null}
                <TimeButton time={sTime} isScript={!sIsSql} onChange={(aTime) => runs.setTime(view.id, aTime)} />
                <span className={styles.meta}>{t(sIsSql ? 'workspace.library.run.statement.hint' : 'workspace.library.run.script.hint', { key: RUN_KEY })}</span>
            </Tools>
            <div className={styles.bench}>
                <SplitPane split="horizontal" sizes={sizes} onChange={onSizes}>
                    <Pane minSize={80}>
                        <TextPane view={view} text={text} onChange={onChange} onRun={start} cursor={cursor} />
                    </Pane>
                    <Pane minSize={140}>
                        <RunResult
                            run={run}
                            hint={RUN_KEY}
                            isTimeChanged={sIsTimeChanged}
                            onPick={(aPart) => runs.pick(view.id, aPart)}
                            onHead={(aIsHeaded) => runs.headCsv(view.id, aIsHeaded)}
                            onMore={() => void runs.readMore(view.id)}
                            onExport={onExport}
                        />
                    </Pane>
                </SplitPane>
            </div>
        </>
    );
};

const SaveAs = ({ table, onExport }: { table: TableData | undefined; onExport: DocumentEditorProps['onExport'] }) => {
    const { t } = useTranslation();
    return (
        <Button variant="secondary" size="sm" className={`${outlined} ${styles.last}`} icon={<LuDownload size={15} />} disabled={!table?.rows.length} onClick={() => table && onExport({ table })} data-testid="library-save-as">
            {t('workspace.library.export.convert.title')}
        </Button>
    );
};

const useViews = () => {
    const { t } = useTranslation();
    return {
        label: t('workspace.library.mode.aria-label'),
        table: [
            ['table', t('workspace.library.view.table.label')],
            ['text', t('workspace.library.view.text.label')],
        ] as const,
        page: [
            ['text', t('text-editor.edit.label')],
            ['both', t('workspace.library.view.both.label')],
            ['page', t('workspace.library.view.preview.label')],
        ] as const,
    };
};

const Csv = ({ view, text, onChange, onExport }: DocumentEditorProps) => {
    const { t } = useTranslation();
    const sViews = useViews();
    // a blank one has no table to start from
    const [sView, setView] = useState<string>(() => (text.trim() ? 'table' : 'text'));
    const sScan = useMemo(() => scanCsv(text), [text]);
    const table = (): TableData => {
        const [sHead, ...sRest] = sScan.lines.map(({ fields }) => Array.from({ length: sScan.columns }, (_, i) => csvValue(text, fields[i])));
        return { columns: sHead ?? [], types: [], rows: sRest };
    };
    const sIsTable = sView === 'table';
    return (
        <>
            <Tools>
                <Segment label={sViews.label} value={sView} options={sViews.table} onChange={setView} testId="library-view" />
                {sIsTable && !sScan.isBroken && sScan.lines.length ? (
                    <Button variant="secondary" size="sm" className={outlined} icon={<LuPlus size={15} />} onClick={() => onChange(addCsvRow(text, sScan.columns))} data-testid="library-add-row">
                        {t('workspace.library.csv.add-row.label')}
                    </Button>
                ) : null}
                <Button
                    variant="secondary"
                    size="sm"
                    className={`${outlined} ${styles.last}`}
                    icon={<LuDownload size={15} />}
                    disabled={sScan.isBroken || sScan.lines.length < 2}
                    onClick={() => onExport({ table: table() })}
                    data-testid="library-save-as"
                >
                    {t('workspace.library.export.convert.title')}
                </Button>
            </Tools>
            <div className={styles.sheet}>
                {!sIsTable ? (
                    <TextPane view={view} text={text} onChange={onChange} />
                ) : sScan.isBroken ? (
                    <NoTable title={t('workspace.library.view.no-table.title')} onText={() => setView('text')}>
                        {t('workspace.library.csv.broken.body')}
                    </NoTable>
                ) : (
                    <CsvTable text={text} scan={sScan} onChange={onChange} />
                )}
            </div>
        </>
    );
};

const NoTable = ({ title, children, onText }: { title: string; children: ReactNode; onText: () => void }) => {
    const { t } = useTranslation();
    return (
        <Screen.State
            variant="error"
            title={title}
            actions={
                <Button variant="secondary" size="sm" className={outlined} onClick={onText}>
                    {t('workspace.library.view.show-text.label')}
                </Button>
            }
        >
            {children}
        </Screen.State>
    );
};

const Json = ({ view, text, onChange, onExport }: DocumentEditorProps) => {
    const { t } = useTranslation();
    const sViews = useViews();
    const sTable = useMemo(() => jsonTable(text), [text]);
    // a list opens as a table; anything else has none to open as
    const [sView, setView] = useState<string>(() => (typeof sTable === 'string' ? 'text' : 'table'));
    return (
        <>
            <Tools>
                <Segment label={sViews.label} value={sView} options={sViews.table} onChange={setView} testId="library-view" />
                <SaveAs table={typeof sTable === 'string' ? undefined : sTable} onExport={onExport} />
            </Tools>
            <div className={styles.sheet}>
                {sView === 'text' ? (
                    <TextPane view={view} text={text} onChange={onChange} />
                ) : typeof sTable === 'string' ? (
                    <NoTable title={t('workspace.library.view.no-table.title')} onText={() => setView('text')}>
                        {t(`workspace.library.json.${sTable}.body`)}
                    </NoTable>
                ) : (
                    <ResultTable table={sTable} />
                )}
            </div>
        </>
    );
};

const Preview = ({ kind, text }: { kind: string; text: string }) => {
    const { t } = useTranslation();
    const sIsActive = useActiveTabKind() === 'library';
    const [sShown, setShown] = useState(text);
    useEffect(() => {
        const sTimer = setTimeout(() => setShown(text), PREVIEW_DELAY);
        return () => clearTimeout(sTimer);
    }, [text]);
    // no scripts, and nothing of this page in reach
    if (kind === 'html') return <iframe className={styles.frame} sandbox="" srcDoc={sShown} title={t('workspace.library.view.preview.label')} data-testid="library-html" />;
    return (
        <div className={styles.page} data-testid="library-markdown">
            <Markdown pIdx={0} pType="mrk" pContents={sShown} pExtraCss={MARKDOWN_CSS} isActiveTab={sIsActive} />
        </div>
    );
};

const Written = ({ view, text, onChange }: DocumentEditorProps) => {
    const sViews = useViews();
    const [sView, setView] = useState<string>('both');
    return (
        <>
            <Tools>
                <Segment label={sViews.label} value={sView} options={sViews.page} onChange={setView} testId="library-view" />
            </Tools>
            <div className={`${styles.sheet} ${sView === 'both' ? styles.both : ''}`}>
                {sView === 'page' ? null : <TextPane view={view} text={text} onChange={onChange} />}
                {sView === 'text' ? null : <Preview kind={view.kind} text={text} />}
            </div>
        </>
    );
};

const Plain = ({ view, text, onChange }: DocumentEditorProps) => (
    <div className={`${styles.sheet} ${styles.alone}`}>
        <TextPane view={view} text={text} onChange={onChange} />
    </div>
);

const EDITORS: Readonly<Record<string, (aProps: DocumentEditorProps) => ReactNode>> = { sql: Script, tql: Script, csv: Csv, json: Json, md: Written, html: Written };

/** A text document at its latest version, changed and run where it is shown (#1610). */
export const DocumentEditor = (aProps: DocumentEditorProps) => {
    const Editor = EDITORS[aProps.view.kind] ?? Plain;
    return <Editor {...aProps} />;
};
