import { useMemo, type ReactNode } from 'react';
import { CodeView } from '@/components/monaco/CodeView';
import { readDshContent, validateBoardContent } from '@/components/newBoard/openFileContent';
import { decodeTaz } from '@/features/tabs/codecs/tazCodec';
import { languageOf } from './documentKinds';
import styles from './Library.module.scss';

const CELL_LANGUAGES: Readonly<Record<string, string>> = { sql: 'sql', tql: 'tql', shell: 'go' };
const textOf = (aValue: unknown) => (typeof aValue === 'string' ? aValue : aValue == null ? '' : JSON.stringify(aValue, null, 4));

const Parts = ({ items }: { items: { title: string; kind?: string; detail?: string }[] }) => (
    <ul className={styles.parts}>
        {items.map((aItem, aIndex) => (
            <li key={aIndex}>
                <b>{aItem.title}</b>
                {aItem.kind ? <span>{aItem.kind}</span> : null}
                {aItem.detail ? <code>{aItem.detail}</code> : null}
            </li>
        ))}
    </ul>
);

const unique = (aValues: unknown[]) => [...new Set(aValues.filter((aValue): aValue is string => typeof aValue === 'string' && aValue !== ''))].join(', ');

/** What a version holds: its text in the editor's colours, or the panels, charts and cells it is made of. */
const contentOf = (aKind: string, aContent: string): ReactNode => {
    if (aKind === 'dsh') {
        const sParsed = JSON.parse(aContent);
        const sShapeError = validateBoardContent('dsh', sParsed);
        if (sShapeError) throw new Error(sShapeError);
        const sPanels = readDshContent(sParsed).dashboard.panels as any[];
        if (!sPanels.length) return <p className={styles.note}>This dashboard has no panels.</p>;
        return <Parts items={sPanels.map((aPanel) => ({ title: aPanel?.title || 'Untitled panel', kind: aPanel?.type, detail: unique((aPanel?.blockList ?? []).map((aBlock: any) => aBlock?.table)) }))} />;
    }
    if (aKind === 'taz') {
        const { panels } = decodeTaz(aContent);
        if (!panels.length) return <p className={styles.note}>This board has no charts.</p>;
        return (
            <Parts
                items={panels.map((aPanel) => ({
                    title: aPanel.title,
                    kind: unique(aPanel.query.tagSet.map((aSeries) => aSeries.table)),
                    detail: unique(aPanel.query.tagSet.map((aSeries) => aSeries.sourceTagName)),
                }))}
            />
        );
    }
    if (aKind === 'wrk') {
        const sCells = JSON.parse(aContent)?.data;
        if (!Array.isArray(sCells)) throw new Error('Not a worksheet file: "data" is missing.');
        if (!sCells.length) return <p className={styles.note}>This worksheet has no cells.</p>;
        return (
            <div className={styles.cells}>
                {sCells.map((aCell, aIndex) => {
                    const sLanguage = CELL_LANGUAGES[aCell?.type];
                    const sText = textOf(aCell?.contents);
                    return sLanguage ? <CodeView key={aIndex} language={sLanguage} text={sText} /> : <p key={aIndex}>{sText}</p>;
                })}
            </div>
        );
    }
    return <CodeView language={languageOf(aKind) ?? 'json'} text={aContent} />;
};

export const DocumentPreview = ({ kind, content }: { kind: string; content: string }) => {
    const sBody = useMemo(() => {
        try {
            return contentOf(kind, content);
        } catch (aError) {
            // damaged, or not of its kind: what it holds, as it is
            return (
                <>
                    <p className={styles.note}>{`This version cannot be shown as a ${kind} document: ${aError instanceof Error ? aError.message : String(aError)}`}</p>
                    <CodeView language="json" text={content} />
                </>
            );
        }
    }, [kind, content]);
    return <>{sBody}</>;
};
