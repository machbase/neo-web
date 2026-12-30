import { Fragment, useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuArrowRight } from 'react-icons/lu';
import { CodeView } from '@/components/monaco/CodeView';
import { GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { PreviewPanel, usePreviewBoard } from './DashboardCharts';
import { diffLines, foldRuns, markWords } from './diffLines';
import { languageOf } from './documentKinds';
import { isParted, partName, PART_WORDS, partsOf, type DocumentPart, type PartedKind, type Place } from './documentParts';
import { CELL_LANGUAGES } from './DocumentPreview';
import { StudioPreview } from '../studio/StudioPreview';
import { formatCount } from '../history/historyModel';
import { TazChart, useRollups } from './TazCharts';
import { compareVersions, type PartChange, type VersionDiff } from './compareVersions';
import { settingChanges, type SettingChange } from './settingChanges';
import styles from './Library.module.scss';

const TextChanges = ({ kind, from, to }: { kind: string; from: string; to: string }) => {
    const sLines = useMemo(() => markWords(diffLines(from, to)), [from, to]);
    const sFolds = useMemo(() => foldRuns(sLines), [sLines]);
    return <CodeView language={languageOf(kind) ?? 'json'} text={sLines} folds={sFolds} data-testid="library-diff" />;
};

const CellChange = ({ how, part, was }: PartChange) => {
    const sLines = useMemo(() => {
        const sText = part.cell?.text ?? '';
        return markWords(diffLines(how === 'added' ? '' : (was?.cell?.text ?? sText), how === 'removed' ? '' : sText));
    }, [how, part, was]);
    return <CodeView language={CELL_LANGUAGES[part.cell?.type ?? ''] ?? 'plaintext'} text={sLines} />;
};

/** What is set differently, each as it was and as it is. */
const Settings = ({ rows }: { rows: readonly SettingChange[] }) => {
    const { t } = useTranslation();
    const valueOf = (aValue: string, isColor?: boolean) =>
        aValue ? (
            <>
                {isColor ? <i style={{ background: aValue }} aria-hidden /> : null}
                {aValue}
            </>
        ) : (
            t('database-ui.none.label')
        );
    return (
        <dl className={styles.settings} data-testid="library-settings">
            {rows.map(({ name, from, to, isColor }, i) => (
                <div key={i}>
                    {name ? <dt>{name}</dt> : null}
                    {to === undefined && from === undefined ? null : (
                        <dd>
                            {from === undefined ? null : (
                                <>
                                    <del>{valueOf(from, isColor)}</del>
                                    <LuArrowRight size={13} role="img" aria-label={t('workspace.library.setting.becomes.label')} />
                                </>
                            )}
                            <ins>{valueOf(to ?? '', isColor)}</ins>
                        </dd>
                    )}
                </div>
            ))}
        </dl>
    );
};

const ROW_GAP = 10;
const heightOf = ({ h }: Place) => `${h * (GRID_LAYOUT_ROW_HEIGHT + ROW_GAP) - ROW_GAP}px`;
const widthOf = ({ w }: Place) => `${Math.round((w / GRID_LAYOUT_COLS) * 100)}%`;
/** How wide and how high a panel was and is; where it went is for the picture to tell. */
const sizeRows = ({ place: aWas }: DocumentPart, { place: aNow }: DocumentPart, t: TFunction): SettingChange[] => {
    if (!aWas || !aNow) return [];
    return [
        { name: t('workspace.library.setting.width.label'), from: widthOf(aWas), to: widthOf(aNow) },
        { name: t('workspace.library.setting.height.label'), from: heightOf(aWas), to: heightOf(aNow) },
    ].filter(({ from, to }) => from !== to);
};

const MAP_HEIGHT = 300;
/** A long board is no narrower than this, and as high as its panels' names need. */
const MAP_WIDTH = 240;
const MAP_ROW = 3.2;
const mapSize = (aRows: number) => {
    // a column of the dashboard is about as wide as a row is high
    const sWidth = (MAP_HEIGHT * GRID_LAYOUT_COLS) / aRows;
    return sWidth < MAP_WIDTH ? { maxWidth: MAP_WIDTH, height: Math.max(MAP_HEIGHT, aRows * MAP_ROW) } : { maxWidth: sWidth, aspectRatio: `${GRID_LAYOUT_COLS} / ${aRows}` };
};

/** Where the panels stand in one version, small. */
const BoardMap = ({ parts, rows, version, markIn }: { parts: readonly DocumentPart[]; rows: number; version: number; markIn: (aPart: DocumentPart) => string | undefined }) => {
    const { t } = useTranslation();
    return (
        <figure>
            <figcaption>{`v${version}`}</figcaption>
            <div
                className={styles.map}
                style={mapSize(rows)}
                role="group"
                aria-label={t('workspace.library.layout.version.aria-label', { version })}
            >
                {parts.map((aPart, i) => {
                    const { x, y, w, h } = aPart.place as Place;
                    const sName = partName(aPart, t);
                    return (
                        <div
                            key={i}
                            data-how={markIn(aPart)}
                            title={sName}
                            style={{ left: `${(x / GRID_LAYOUT_COLS) * 100}%`, top: `${(y / rows) * 100}%`, width: `${(w / GRID_LAYOUT_COLS) * 100}%`, height: `${(h / rows) * 100}%` }}
                        >
                            <span>{sName}</span>
                        </div>
                    );
                })}
            </div>
        </figure>
    );
};

/** Where the panels stood and stand. */
const LayoutChanges = ({ layout: { from, to }, parts, versions }: { layout: NonNullable<VersionDiff['layout']>; parts: readonly PartChange[]; versions: Versions }) => {
    const { t } = useTranslation();
    const sRows = Math.max(1, ...[...from, ...to].map(({ place }) => (place ? place.y + place.h : 0)));
    const sMoved = parts.filter(({ place }) => place);
    /** What became of the panel that stands there in the older version, or in the newer one. */
    const markIn = (aPart: DocumentPart) => {
        const sChange = parts.find(({ part, was }) => part === aPart || was === aPart);
        return sChange && (sChange.place ?? (sChange.how === 'changed' ? undefined : sChange.how));
    };
    return (
        <section className={styles.change} data-whole="" data-testid="library-layout">
            <p>
                <b>{t('workspace.library.layout.title')}</b>
            </p>
            <div className={styles.pair}>
                <BoardMap parts={from} rows={sRows} version={versions.from} markIn={markIn} />
                <BoardMap parts={to} rows={sRows} version={versions.to} markIn={markIn} />
            </div>
            {sMoved.map(({ part, was, place }, i) => (
                <div key={i} className={styles.moved}>
                    <p>
                        <b>{t(`workspace.library.how.${place!}.label`)}</b>
                        <span>{partName(part, t)}</span>
                    </p>
                    {place === 'resized' && was ? <Settings rows={sizeRows(was, part, t)} /> : null}
                </div>
            ))}
        </section>
    );
};

interface Versions {
    from: number;
    to: number;
}

/** The parts the two versions differ in: one that came or went as it is or was, a changed one as it was and as it is. */
const PartChanges = ({ kind, from, to, versions, diff }: { kind: PartedKind; from: string; to: string; versions: Versions; diff: VersionDiff }) => {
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
    const sChanges = useMemo(() => (diff.parts ?? []).filter(({ isPlaceOnly }) => !isPlaceOnly), [diff]);
    const isDrawn = ({ panel, chart, source }: DocumentPart) => !!(panel || chart || source);
    const sWas = usePreviewBoard(kind === 'dsh' && sChanges.some(({ how, part }) => how !== 'added' && part.panel) ? sBoards.from?.dashboard : undefined);
    const sNow = usePreviewBoard(kind === 'dsh' && sChanges.some(({ how, part }) => how !== 'removed' && part.panel) ? sBoards.to?.dashboard : undefined);
    const sRollups = useRollups(kind === 'taz');

    /** `aName` stands over it in place of the part's own, which is told already. */
    const drawn = (aPart: DocumentPart, aSide: 'from' | 'to', aName?: string) => {
        const sSetup = sBoards[aSide]?.setup;
        if (aPart.panel) return <PreviewPanel panel={aPart.panel} board={aSide === 'from' ? sWas : sNow} name={partName(aPart, t)} shownAs={aName} />;
        if (aPart.chart) return <TazChart panel={aPart.chart} name={aName} board={sBoards[aSide]?.dashboard} rollups={sRollups} />;
        return aPart.source && sSetup ? <StudioPreview setup={sSetup} only={aPart.source} name={aName} /> : null;
    };
    const bodyOf = (aChange: PartChange) => {
        const { how, part, was } = aChange;
        // the same words, shown another way
        if (part.cell && !(was?.cell && was.cell.type === part.cell.type && was.cell.text === part.cell.text)) return <CellChange {...aChange} />;
        if (!was) return drawn(part, how === 'removed' ? 'from' : 'to');
        return (
            <>
                <Settings rows={settingChanges(was, part, t)} />
                {isDrawn(part) ? (
                    <div className={styles.pair}>
                        {(['from', 'to'] as const).map((aSide) => (
                            <Fragment key={aSide}>{drawn(aSide === 'from' ? was : part, aSide, `v${versions[aSide]}`)}</Fragment>
                        ))}
                    </div>
                ) : null}
            </>
        );
    };

    return (
        <div data-testid="library-diff">
            {/* what is drawn may be long: the board's own settings and its layout are told first */}
            <div className={`${styles.changes} ${kind === 'dsh' && sChanges.length > 1 ? styles.changesWide : ''}`}>
                {diff.layout && diff.parts?.some(({ how, place, part }) => place || (how !== 'changed' && part.place)) ? (
                    <LayoutChanges layout={diff.layout} parts={diff.parts} versions={versions} />
                ) : null}
                {sChanges.map((aChange) => (
                    <section
                        key={`${aChange.how}-${aChange.part.id || diff.parts?.indexOf(aChange)}`}
                        className={styles.change}
                        data-how={aChange.how}
                        data-whole={aChange.was ? '' : undefined}
                    >
                        <p>
                            <b>{t(`workspace.library.how.${aChange.how}.label`)}</b>
                            {/* a chart that came or went has its name over it */}
                            {!aChange.was && isDrawn(aChange.part) ? null : <span>{partName(aChange.part, t)}</span>}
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
export const VersionChanges = ({ kind, from, to, versions, sameAs }: { kind: string; from: string; to: string; versions: Versions; sameAs: number }) => {
    const { t } = useTranslation();
    const sDiff = useMemo(() => compareVersions(kind, from, to), [kind, from, to]);
    if (!sDiff) return <p className={styles.note}>{t('workspace.library.unchanged.body', { version: sameAs })}</p>;
    if (!isParted(kind)) return <TextChanges key={`${from.length}-${sameAs}`} kind={kind} from={from} to={to} />;
    return <PartChanges kind={kind} from={from} to={to} versions={versions} diff={sDiff} />;
};
