import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CodeView } from '@/components/monaco/CodeView';
import { PreviewPanel, usePreviewBoard } from './DashboardCharts';
import { diffLines, foldRuns } from './diffLines';
import { languageOf } from './documentKinds';
import { isParted, partName, PART_WORDS, partsOf, type PartedKind } from './documentParts';
import { CELL_LANGUAGES } from './DocumentPreview';
import { StudioPreview } from '../studio/StudioPreview';
import { formatCount } from '../history/historyModel';
import { TazChart, useRollups } from './TazCharts';
import { compareVersions, noteText, type PartChange, type VersionDiff } from './compareVersions';
import styles from './Library.module.scss';

const TextChanges = ({ kind, from, to }: { kind: string; from: string; to: string }) => {
    const sLines = useMemo(() => diffLines(from, to), [from, to]);
    const sFolds = useMemo(() => foldRuns(sLines), [sLines]);
    return <CodeView language={languageOf(kind) ?? 'json'} text={sLines} folds={sFolds} data-testid="library-diff" />;
};

const CellChange = ({ how, part, was }: PartChange) => {
    const sLines = useMemo(() => {
        const sText = part.cell?.text ?? '';
        return diffLines(how === 'added' ? '' : (was?.cell?.text ?? sText), how === 'removed' ? '' : sText);
    }, [how, part, was]);
    return <CodeView language={CELL_LANGUAGES[part.cell?.type ?? ''] ?? 'plaintext'} text={sLines} />;
};

/** The parts the two versions differ in, each drawn as it is now, or as it was when it was taken out. */
const PartChanges = ({ kind, from, to, diff }: { kind: PartedKind; from: string; to: string; diff: VersionDiff }) => {
    const { t } = useTranslation();
    const sBoards = useMemo(() => {
        const read = (aContent: string) => {
            try {
                return partsOf(kind, aContent);
            } catch {
                return undefined;
            }
        };
        return { from: read(from), to: read(to) };
    }, [kind, from, to]);
    const sHasGone = diff.parts?.some((aChange) => aChange.how === 'removed');
    const sWas = usePreviewBoard(kind === 'dsh' && sHasGone ? sBoards.from?.dashboard : undefined);
    const sNow = usePreviewBoard(kind === 'dsh' ? sBoards.to?.dashboard : undefined);
    const sRollups = useRollups(kind === 'taz');

    const bodyOf = (aChange: PartChange) => {
        const { how, part } = aChange;
        const sIsGone = how === 'removed';
        if (part.panel) return <PreviewPanel panel={part.panel} board={sIsGone ? sWas : sNow} name={partName(part, t)} />;
        if (part.chart) return <TazChart panel={part.chart} board={(sIsGone ? sBoards.from : sBoards.to)?.dashboard} rollups={sRollups} />;
        const sSetup = (sIsGone ? sBoards.from : sBoards.to)?.setup;
        if (part.source && sSetup) return <StudioPreview setup={sSetup} only={part.source} />;
        return part.cell ? <CellChange {...aChange} /> : null;
    };

    return (
        <div data-testid="library-diff">
            <div className={`${styles.changes} ${kind === 'dsh' && diff.parts && diff.parts.length > 1 ? styles.changesWide : ''}`}>
                {diff.parts?.map((aChange) => (
                    <section key={`${aChange.how}-${aChange.part.id || diff.parts?.indexOf(aChange)}`} className={styles.change} data-how={aChange.how}>
                        <p>
                            <b>{t(`workspace.library.how.${aChange.how}.label`)}</b>
                            <span>{partName(aChange.part, t)}</span>
                            {aChange.note ? <span>{noteText(aChange.note, t)}</span> : null}
                        </p>
                        {bodyOf(aChange)}
                    </section>
                ))}
            </div>
            {diff.kept ? (
                <p className={styles.note}>
                    {t(`workspace.library.diff.${PART_WORDS[kind]}.kept.summary`, { count: diff.kept, countText: formatCount(diff.kept) })}
                </p>
            ) : null}
        </div>
    );
};

/** What turns one version into another; `sameAs` is the version it is told to be the same as when nothing does. */
export const VersionChanges = ({ kind, from, to, sameAs }: { kind: string; from: string; to: string; sameAs: number }) => {
    const { t } = useTranslation();
    const sDiff = useMemo(() => compareVersions(kind, from, to), [kind, from, to]);
    if (!sDiff) return <p className={styles.note}>{t('workspace.library.unchanged.body', { version: sameAs })}</p>;
    if (!isParted(kind)) return <TextChanges key={`${from.length}-${sameAs}`} kind={kind} from={from} to={to} />;
    return <PartChanges kind={kind} from={from} to={to} diff={sDiff} />;
};
