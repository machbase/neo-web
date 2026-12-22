import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSearch, LuTag } from 'react-icons/lu';
import type { CatalogRange, CatalogTable, CatalogTag } from '@/api/repository/catalog';
import { describeSource, isFileSource, sourceKey, type StudioFile, type StudioSource, type StudioTagRef } from '@/api/repository/studio';
import { listStageFiles, type StageFile } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { Modal } from '@/design-system/components';
import icons from '@/utils/icons';
import { TaggedText } from '@/i18n/TaggedText';
import { useShortTime } from '@/utils/shortTime';
import { formatAgo, formatCount, formatRange, localZone } from '../catalog/catalogModel';
import { useRead } from '../catalog/useRead';
import { formatSize } from '../history/historyModel';
import { PickList, type PickRow } from '../shared/PickList';
import { StageModal } from '../shared/StageModal';
import { extensionOf, stageLabel } from '../stages/stageModel';
import { MAX_SOURCES, sharedPeriod } from './studioModel';
import { useTagRows } from './useTagRows';
import dialog from '../shared/Dialog.module.scss';
import { sourceErrorText } from './sourceErrorText';
import list from '../shared/PickList.module.scss';

/** Files listed at once. */
const LISTED_FILES = 200;

export interface AddSourceModalProps {
    sources: readonly StudioSource[];
    /** When the ones that are in have values. */
    ranges: readonly CatalogRange[];
    onAdd: (aSources: readonly StudioSource[]) => void;
    onClose: () => void;
}

type Picked = { key: string; range?: CatalogRange } & ({ source: StudioTagRef; tag: CatalogTag } | { source: StudioFile; file: StageFile });
type Period = { range?: CatalogRange; error?: string } | 'reading';

const tagRef = ({ database, user, name }: CatalogTable, { name: tag }: CatalogTag): StudioTagRef => ({ database, user, table: name, tag });
const fileRef = ({ stage, path }: StageFile): StudioFile => ({ stage, path });

/** Picks tags and stage files to compare (#1610), up to four with the ones that are in. */
export const AddSourceModal = ({ sources, ranges, onAdd, onClose }: AddSourceModalProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const [sKind, setKind] = useState<'tags' | 'files'>('tags');
    const [sTexts, setTexts] = useState({ tags: '', files: '' });
    const [sPicked, setPicked] = useState<readonly Picked[]>([]);
    // a file does not say when its values are without being read: a picked one is
    const [sPeriods, setPeriods] = useState<Readonly<Record<string, Period>>>({});
    const [sIsRegistering, setIsRegistering] = useState(false);
    const sIsGone = useRef(false);
    useEffect(() => {
        sIsGone.current = false;
        return () => {
            sIsGone.current = true;
        };
    }, []);

    const [sBase] = sources;
    const tags = useTagRows(
        sTexts.tags,
        ({ database, user, name }) => !!sBase && !isFileSource(sBase) && sBase.database === database && sBase.user === user && sBase.table === name,
    );
    const files = useRead('files', async () => {
        const sResult = await listStageFiles();
        if (!sResult.ok) throw new StatementError(sResult.reason);
        return sResult.data;
    });

    const sIn = new Set(sources.map(sourceKey));
    const sCount = sources.length + sPicked.length;
    const sNow = Date.now();
    const rangeOf = ({ key, range }: Picked) => {
        const sPeriod = sPeriods[key];
        return typeof sPeriod === 'object' ? sPeriod.range : range;
    };
    /** Whether a source with these times shares some with the others. */
    const isApart = (aKey: string, aRange?: CatalogRange) => {
        const sOthers = [...ranges, ...sPicked.filter(({ key }) => key !== aKey).map(rangeOf)].filter((aOther): aOther is CatalogRange => !!aOther);
        return !!aRange && sOthers.length > 0 && !!sharedPeriod(sOthers, '1h', 'drop').whole && !sharedPeriod([...sOthers, aRange], '1h', 'drop').whole;
    };
    const withState = (aRow: PickRow, aRange?: CatalogRange): PickRow => ({
        ...aRow,
        isIn: sIn.has(aRow.key),
        locked: sCount >= MAX_SOURCES ? t('workspace.studio.most.label', { most: MAX_SOURCES }) : undefined,
        ...(isApart(aRow.key, aRange) ? { note: t('workspace.studio.not-common.label'), warn: true } : {}),
    });

    const tagOf = (aTable: CatalogTable, tag: CatalogTag): Picked => {
        const source = tagRef(aTable, tag);
        return { key: sourceKey(source), source, tag, range: tag.rows ? tag.range : undefined };
    };
    const fileOf = (file: StageFile): Picked => {
        const source = fileRef(file);
        return { key: sourceKey(source), source, file };
    };
    const rowOf = (aOne: Picked): PickRow => {
        if ('file' in aOne) {
            const { path, format, size, modified } = aOne.file;
            return { key: aOne.key, icon: icons(extensionOf(path)), name: path, detail: `${format} · ${formatSize(size)} · ${shortTime(modified)}` };
        }
        const { name, rows, range, unit } = aOne.tag;
        const sLast = rows === 0 ? t('workspace.studio.no-values.label') : range && t('workspace.studio.last-value.label', { time: formatAgo(range[1], sNow) });
        return { key: aOne.key, icon: <LuTag size={15} />, name, detail: [sLast, unit].filter(Boolean).join(' · ') };
    };
    /** A file's row, with its period once it is known. */
    const shown = (aOne: Picked): PickRow => {
        const sRow = rowOf(aOne);
        const sPeriod = isFileSource(aOne.source) ? sPeriods[aOne.key] : undefined;
        if (sPeriod === 'reading') return withState({ ...sRow, note: t('workspace.studio.reading-times.label') });
        if (sPeriod?.error) return withState({ ...sRow, detail: sPeriod.error, note: t('workspace.studio.not-comparable.label'), warn: true });
        return withState(sPeriod ? { ...sRow, detail: sPeriod.range ? formatRange('time', sPeriod.range) : t('workspace.studio.no-values.label') } : sRow, rangeOf(aOne));
    };

    const sText = sTexts[sKind].trim().toLowerCase();
    const sFiles = (files.data?.files ?? []).filter(({ stage, path }) => !sText || `${stage}/${path}`.toLowerCase().includes(sText));
    const sAll: { title: string; items: Picked[] }[] =
        sKind === 'tags'
            ? tags.groups.map(({ table, tags: aTags }) => ({ title: t('workspace.studio.place-table.label', { name: table.name }), items: aTags.map((aTag) => tagOf(table, aTag)) }))
            : [...new Set(sFiles.map(({ stage }) => stage))].map((aStage) => ({
                  title: t('workspace.studio.place-stage.label', { name: stageLabel(aStage) }),
                  items: sFiles
                      .slice(0, LISTED_FILES)
                      .filter(({ stage }) => stage === aStage)
                      .map(fileOf),
              }));
    const sListed = new Map(sAll.flatMap(({ items }) => items.map((aOne) => [aOne.key, aOne] as const)));
    // what is picked stays in sight, whatever is searched for
    const sHidden = sPicked.filter(({ source, key }) => isFileSource(source) === (sKind === 'files') && !sListed.has(key));
    const sGroups = [{ title: t('workspace.studio.picked.title'), items: sHidden }, ...sAll].map(({ title, items }) => ({ title, rows: items.map(shown) }));

    const toggle = (aKey: string) => {
        if (sPicked.some(({ key }) => key === aKey)) return setPicked(sPicked.filter(({ key }) => key !== aKey));
        const sOne = sListed.get(aKey);
        if (!sOne || sCount >= MAX_SOURCES) return;
        setPicked([...sPicked, sOne]);
        if (!isFileSource(sOne.source) || typeof sPeriods[aKey] === 'object') return;
        const put = (aPeriod: Period) => sIsGone.current || setPeriods((aAll) => ({ ...aAll, [aKey]: aPeriod }));
        put('reading');
        describeSource(sOne.source, localZone()).then(
            ({ range }) => put({ range }),
            (aError) => aError instanceof StatementError && put({ error: sourceErrorText(aError) }),
        );
    };

    const retry = (aAgain: () => void) => (
        <button type="button" className={list.link} onClick={aAgain}>
            {t('new-board.try-again.label')}
        </button>
    );
    const empty = () => {
        if (sKind === 'tags') {
            if (tags.error)
                return (
                    <p role="alert">
                        {t('workspace.studio.tags.error')} {retry(tags.reload)} <span>{tags.error}</span>
                    </p>
                );
            if (tags.searching) return <p role="status">{t('workspace.studio.tags-reading.message')}</p>;
            return <p>{t(sText ? 'workspace.library.add.no-match.message' : 'workspace.studio.no-tag-table.message')}</p>;
        }
        if (files.loading) return <p role="status">{t('workspace.studio.files-reading.message')}</p>;
        if (files.error)
            return (
                <p role="alert">
                    {t('workspace.library.add.stages-unusable.error')} {retry(files.reload)} <span>{files.error}</span>
                </p>
            );
        return <p>{t(sText ? 'workspace.library.add.no-match.message' : 'workspace.library.add.no-files.message')}</p>;
    };
    if (sIsRegistering)
        return (
            <StageModal
                pOnClose={() => setIsRegistering(false)}
                pOnDone={() => {
                    setIsRegistering(false);
                    files.reload();
                }}
            />
        );
    const { unread = [], cut = [] } = files.data ?? {};
    const sNotes =
        sKind === 'tags'
            ? [
                  tags.groups.length && tags.error ? t('workspace.studio.tables-unread.error', { reason: tags.error }) : '',
                  tags.groups.length && tags.searching ? t('workspace.studio.searching.message') : tags.isCut ? t('workspace.studio.more-tags.hint') : '',
              ]
            : [
                  sFiles.length > LISTED_FILES ? t('workspace.studio.more-files.hint', { count: sFiles.length - LISTED_FILES, countText: formatCount(sFiles.length - LISTED_FILES) }) : '',
                  cut.length ? t('workspace.studio.files-cut.hint', { names: cut.join(', ') }) : '',
                  ...unread.map(({ stage, reason }) => t('workspace.studio.stage-unread.error', { name: stage, reason })),
              ];

    return (
        <Modal.Root isOpen onClose={onClose} className={list.dialog} data-testid="studio-add-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.studio.add-source.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={list.head}>
                    <div className={list.segment} role="group" aria-label={t('workspace.library.add.sources.aria-label')}>
                        {(
                            [
                                ['tags', t('viewer-controls.tags.label'), tags.count],
                                ['files', t('workspace.library.add.stages.label'), files.data?.files.length],
                            ] as const
                        ).map(([aKind, aLabel, aCount]) => (
                            <button key={aKind} type="button" aria-pressed={aKind === sKind} onClick={() => setKind(aKind)} data-testid={`studio-add-${aKind}`}>
                                {aLabel} <span>{aCount === undefined ? '' : formatCount(aCount)}</span>
                            </button>
                        ))}
                    </div>
                    <label className={list.search}>
                        <LuSearch size={16} aria-hidden />
                        <input
                            key={sKind}
                            type="text"
                            autoFocus
                            value={sTexts[sKind]}
                            placeholder={t(sKind === 'tags' ? 'workspace.studio.search-tags.placeholder' : 'workspace.library.add.search-stages.placeholder')}
                            aria-label={t(sKind === 'tags' ? 'workspace.studio.search-tags.placeholder' : 'workspace.library.add.search-stages.placeholder')}
                            onChange={(aEvent) => setTexts({ ...sTexts, [sKind]: aEvent.target.value })}
                            data-testid="studio-add-search"
                        />
                    </label>
                </div>
                <PickList
                    label={t(sKind === 'tags' ? 'viewer-controls.tags.label' : 'workspace.library.add.stages.label')}
                    groups={sGroups}
                    picked={sPicked.map(({ key }) => key)}
                    onToggle={toggle}
                    empty={empty()}
                    data-testid="studio-add-list"
                />
                <p className={list.note} role="status">
                    {[t('workspace.studio.source-count.message', { most: MAX_SOURCES, now: sCount }), ...sNotes].filter(Boolean).join(' ')}{' '}
                    {sKind === 'files' && files.data ? (
                        <TaggedText
                            i18nKey="workspace.library.add.folder.hint"
                            values={{}}
                            components={{
                                stage: <button type="button" className={list.link} onClick={() => setIsRegistering(true)} data-testid="studio-add-stage" />,
                            }}
                        />
                    ) : null}
                </p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm disabled={!sPicked.length} onClick={() => onAdd(sPicked.map(({ source }) => source))} data-testid="studio-add-confirm">
                    {sPicked.length ? t('workspace.studio.add-count.label', { number: sPicked.length }) : t('group-widget.add.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
