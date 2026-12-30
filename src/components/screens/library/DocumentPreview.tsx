import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CodeView } from '@/components/monaco/CodeView';
import { Markdown } from '@/components/worksheet/Markdown';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { PreviewPanel, usePreviewBoard } from './DashboardCharts';
import { endingOf, languageOf } from './documentKinds';
import { isParted, partName, partsErrorText, partsOf, type DocumentParts, type PartedKind } from './documentParts';
import { StudioPreview } from '../studio/StudioPreview';
import { TazChart, useRollups } from './TazCharts';
import styles from './Library.module.scss';

export const CELL_LANGUAGES: Readonly<Record<string, string>> = { mrk: 'markdown', sql: 'sql', tql: 'tql', shell: 'go' };

// the screen's text, on the screen's own background (the markdown's stylesheet is inside its shadow root)
export const MARKDOWN_CSS =
    '.markdown-body{padding:0;color:var(--neo-text-secondary, #c4c4c4);font-family:inherit;font-size:13px;line-height:20px;background:none}' +
    '.markdown-body :is(p,ul,ol,h1,h2,h3,h4){max-width:720px}' +
    '.markdown-body :is(h1,h2,h3,h4){color:var(--neo-text-primary, #f1f1f1);margin:16px 0 4px;padding:0;border:0;font-size:15px;font-weight:500;line-height:22px}' +
    // the server wraps the text in an article and a div: the space above the first and below the last is the page's
    '.markdown-body :is(article,article>div)>:first-child{margin-top:0}.markdown-body :is(article,article>div)>:last-child{margin-bottom:0}';

const NO_PARTS: Readonly<Record<PartedKind, string>> = {
    dsh: 'workspace.library.no-panels.message',
    taz: 'workspace.library.no-charts.message',
    wrk: 'workspace.library.no-cells.message',
    analysis: 'workspace.library.no-sources.message',
};

const Dashboard = ({ parts, dashboard }: DocumentParts) => {
    const { t } = useTranslation();
    const sBoard = usePreviewBoard(dashboard);
    return (
        <div className={styles.charts}>
            {parts.map((aPart) => (
                <PreviewPanel key={aPart.id} panel={aPart.panel} board={sBoard} name={partName(aPart, t)} />
            ))}
        </div>
    );
};

const Board = ({ parts, dashboard }: DocumentParts) => {
    const sRollups = useRollups(true);
    return (
        <div className={styles.tazCharts}>
            {parts.map((aPart) => (aPart.chart ? <TazChart key={aPart.id} panel={aPart.chart} board={dashboard} rollups={sRollups} /> : null))}
        </div>
    );
};

const Worksheet = ({ parts }: DocumentParts) => {
    const sIsActive = useActiveTabKind() === 'library';
    return (
        <div className={styles.cells}>
            {parts.map(({ cell }, aIndex) =>
                !cell ? null : cell.type === 'mrk' ? (
                    <Markdown key={aIndex} pIdx={aIndex} pType="mrk" pContents={cell.text} pExtraCss={MARKDOWN_CSS} isActiveTab={sIsActive} />
                ) : CELL_LANGUAGES[cell.type] ? (
                    <CodeView key={aIndex} language={CELL_LANGUAGES[cell.type]} text={cell.text} />
                ) : (
                    <p key={aIndex}>{cell.text}</p>
                ),
            )}
        </div>
    );
};

const Analysis = ({ setup }: DocumentParts) => (setup ? <StudioPreview setup={setup} /> : null);

const VIEWS = { dsh: Dashboard, taz: Board, wrk: Worksheet, analysis: Analysis } as const;

/** What a version holds: its text in the editor's colors, or the panels, charts and cells it is made of. */
export const DocumentPreview = ({ kind, content }: { kind: string; content: string }) => {
    const { t } = useTranslation();
    const sRead = useMemo(() => {
        if (!isParted(kind)) return undefined;
        try {
            return { parts: partsOf(kind, content) };
        } catch (aError) {
            return { error: aError };
        }
    }, [kind, content]);

    if (!isParted(kind) || !sRead) return <CodeView language={languageOf(kind) ?? 'json'} text={content} />;
    if (!sRead.parts)
        // damaged, or not of its kind: what it holds, as it is
        return (
            <>
                <p className={styles.note}>{t('workspace.library.preview.error', { kind: `.${endingOf(kind)}`, reason: partsErrorText(sRead.error, t) })}</p>
                <CodeView language="json" text={content} />
            </>
        );
    if (!sRead.parts.parts.length) return <p className={styles.note}>{t(NO_PARTS[kind])}</p>;
    const View = VIEWS[kind];
    return <View {...sRead.parts} />;
};
