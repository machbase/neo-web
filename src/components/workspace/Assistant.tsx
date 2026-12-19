import { useEffect, useState } from 'react';
import { LuArrowUpRight, LuBot, LuCpu, LuSparkles } from 'react-icons/lu';
import { sqlIdentifierPath } from '@/utils/queryText';
import { workspaceApi } from './api';
import { columnSql, parseColumns, tableSource, useGrid, useTables } from './catalog';
import { intents, interpret, draftSQL, toScript, type Analysis, type Intent } from './draft';
import { TablePicker } from './TablePicker';
import { useWorkspace, type Source, type WorkspacePage } from './workspace';
import { PageTitle, Empty } from './ui';

const prompts = [
    'Average by tag over the last 24 hours',
    'Show recent readings for the last 30 minutes',
    '어제 1호 펌프의 진동이 급증한 구간과 같은 시각의 온도를 보여 줘',
];
export function Assistant({ active, info }: { active: boolean; info: WorkspacePage }) {
    const [prompt, ask] = useState('');
    const [language, lang] = useState('SQL');
    const [analysis, edit] = useState<Analysis>();
    const [draft, set] = useState('');
    const [model, configure] = useState('');
    const [remote, send] = useState(false);
    const [busy, wait] = useState(false);
    const [reason, fail] = useState('');
    const [value, setValue] = useState('');
    const { tables, select, key, table, error } = useTables(active, 0, info.table);
    const { sql, open } = useWorkspace();
    const { data, error: columnsError } = useGrid(table ? columnSql(table) : undefined);
    const columns = parseColumns(data);
    const source = table && columns.length ? tableSource(table, columns) : undefined;
    const stat =
        source?.name && source.time && table
            ? sqlIdentifierPath(table.db, table.owner, 'V$' + table.name + '_STAT')
            : undefined;
    const { data: tags, error: tagError } = useGrid(
        stat ? 'SELECT NAME FROM ' + stat + ' ORDER BY NAME LIMIT 500' : undefined,
    );
    const schema = source?.table + ' (' + columns.map((c) => c.name + ' ' + c.type).join(', ') + ')';
    useEffect(() => {
        const ctrl = new AbortController();
        workspaceApi<{ model: string }>('assistant', 'GET', undefined, ctrl.signal)
            .then((r) => configure(r.model))
            .catch(() => configure(''));
        return () => ctrl.abort();
    }, []);
    const reset = () => {
        edit(undefined);
        set('');
        fail('');
    };
    const update = (patch: Partial<Analysis>) => {
        if (analysis) {
            edit({ ...analysis, ...patch, warning: 'tag' in patch || 'other' in patch ? undefined : analysis.warning });
            set('');
            fail('');
        }
    };
    const selected: Source | undefined =
        source && analysis
            ? {
                  ...source,
                  tag: analysis.tag,
                  value: value || source.value,
                  start: analysis.start,
                  end: analysis.end,
                  aggregate: ['avg', 'min', 'max', 'sum'].includes(analysis.intent) ? analysis.intent : 'avg',
              }
            : undefined;
    const generate = async () => {
        if (!source || !prompt.trim()) return;
        set('');
        fail('');
        try {
            if (remote) {
                wait(true);
                const response = await workspaceApi<{ code: string }>('assistant', 'POST', { prompt, language, schema });
                set(response.code);
            } else {
                const parsed = analysis || interpret(prompt, tags?.rows.map((r) => String(r[0])) || []);
                edit(parsed);
                if (parsed.warning) return;
                if (parsed.other && !parsed.tag) throw new Error('Choose a primary tag before adding a comparison.');
                set(toScript(draftSQL({ ...source, value: value || source.value }, parsed), language));
            }
        } catch (e) {
            fail(String(e));
        } finally {
            wait(false);
        }
    };
    return (
        <>
            <PageTitle
                title="Query assistant"
                group="Analyze"
                description="Turn a question into an editable draft. Nothing runs until you choose Run in the editor."
            />
            <div className="nw-assistant">
                <div className="nw-card nw-stack">
                    <h2>
                        <LuBot />
                        Ask about your data
                    </h2>
                    <div className="nw-fields">
                        <label>
                            Data source
                            <TablePicker
                                disabled={busy}
                                items={tables}
                                value={key}
                                label="Data source"
                                onChange={(s) => {
                                    select(s);
                                    reset();
                                    setValue('');
                                }}
                            />
                        </label>
                        <label>
                            Output
                            <select
                                disabled={busy}
                                value={language}
                                onChange={(e) => {
                                    lang(e.target.value);
                                    reset();
                                }}
                            >
                                <option>SQL</option>
                                <option>TQL</option>
                            </select>
                        </label>
                    </div>
                    {source && <small>{schema}</small>}
                    {(error || tagError || columnsError) && <p className="nw-error">{error || tagError || columnsError}</p>}
                    <label>
                        Question
                        <textarea
                            rows={4}
                            disabled={busy}
                            maxLength={4096}
                            placeholder="Which pump had the highest vibration yesterday?"
                            value={prompt}
                            onChange={(e) => {
                                ask(e.target.value);
                                reset();
                            }}
                        />
                    </label>
                    <div className="nw-prompts">
                        {prompts.map((p) => (
                            <button
                                key={p}
                                disabled={busy}
                                onClick={() => {
                                    ask(p);
                                    reset();
                                }}
                            >
                                {p}
                            </button>
                        ))}
                    </div>
                    <div className="nw-assistant-mode">
                        <LuCpu />
                        <div>
                            <b>{remote ? model : 'Offline · English / 한국어'}</b>
                            <p>
                                {remote
                                    ? 'Send only the question, selected schema and language to the configured model. No measurement rows are sent.'
                                    : 'Local templates support recent values, count, min, max, average and a peak ±1 minute. No external request.'}
                            </p>
                        </div>
                    </div>
                    {model && (
                        <label className="nw-check">
                            <input
                                type="checkbox"
                                disabled={busy}
                                checked={remote}
                                onChange={(e) => {
                                    send(e.target.checked);
                                    reset();
                                }}
                            />
                            Use configured model · {model}
                        </label>
                    )}
                    <button className="nw-btn primary" disabled={!source || !prompt.trim() || busy} onClick={generate}>
                        <LuSparkles />
                        {busy ? 'Generating…' : remote ? 'Send and generate' : 'Generate draft'}
                    </button>
                </div>
                <div className="nw-card nw-stack">
                    <h2>Review {language}</h2>
                    {analysis && source && (
                        <>
                            <div className="nw-fields">
                                <label>
                                    Operation
                                    <select
                                        value={analysis.intent}
                                        onChange={(e) => update({ intent: e.target.value as Intent })}
                                    >
                                        {Object.entries(intents).map(([k, v]) => (
                                            <option key={k} value={k}>
                                                {v}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Measurement
                                    <select
                                        value={value || source.value || ''}
                                        onChange={(e) => {
                                            setValue(e.target.value);
                                            set('');
                                        }}
                                    >
                                        <option value="">Default</option>
                                        {columns
                                            .filter((c) => [4, 8, 12, 16, 20, 104, 108, 112].includes(c.code))
                                            .map((c) => (
                                                <option key={c.name}>{c.name}</option>
                                            ))}
                                    </select>
                                </label>
                            </div>
                            {source.name && (
                                <div className="nw-fields">
                                    <label>
                                        Primary tag
                                        <input
                                            placeholder="All tags"
                                            list="nw-assist-tags"
                                            value={analysis.tag || ''}
                                            onChange={(e) => update({ tag: e.target.value })}
                                        />
                                    </label>
                                    <label>
                                        Compare tag
                                        <input
                                            list="nw-assist-tags"
                                            value={analysis.other || ''}
                                            onChange={(e) => update({ other: e.target.value })}
                                        />
                                    </label>
                                    <datalist id="nw-assist-tags">
                                        {tags?.rows.map((row) => <option key={String(row[0])}>{String(row[0])}</option>)}
                                    </datalist>
                                </div>
                            )}
                            {analysis.warning && <p className="nw-warn">{analysis.warning}</p>}
                            <p>
                                {source.time
                                    ? new Date(analysis.start).toLocaleString() +
                                      ' – ' +
                                      new Date(analysis.end).toLocaleString() +
                                      ' · ' +
                                      Intl.DateTimeFormat().resolvedOptions().timeZone
                                    : 'No timestamp column. The query covers the entire table.'}
                            </p>
                            {analysis.intent === 'peak' && (
                                <small>
                                    The peak is the highest value in this window. The query includes readings within one
                                    minute of that point.
                                </small>
                            )}
                            {!draft && !analysis.warning && (
                                <button className="nw-btn" onClick={generate}>
                                    Update draft
                                </button>
                            )}
                        </>
                    )}
                    {reason && <p className="nw-error">{reason}</p>}
                    {!draft && !analysis && !reason && <Empty>Choose a table and ask a question to preview the code.</Empty>}
                    {draft && (
                        <>
                            <pre data-testid="query-draft">{draft}</pre>
                            <p>
                                {remote
                                    ? 'Model output may be incorrect. Verify the source, filters, and actions before running.'
                                    : 'The preview is limited to 200 rows. Review the fields and time bounds above.'}
                            </p>
                            <button
                                className="nw-btn"
                                onClick={() =>
                                    language === 'SQL'
                                        ? sql(draft, 'Draft.sql', { source: selected })
                                        : open({ type: 'tql', code: draft, name: 'Draft.tql', sourceContext: selected })
                                }
                            >
                                Open in {language} editor <LuArrowUpRight />
                            </button>
                        </>
                    )}
                </div>
            </div>
        </>
    );
}
