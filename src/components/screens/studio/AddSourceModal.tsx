import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSearch, LuTable, LuTag } from 'react-icons/lu';
import type { CatalogRange, CatalogTable, CatalogTag } from '@/api/repository/catalog';
import { baseSourceKey, describeSource, isTagSource, sourceKey, type StudioSource, type StudioTableRef, type TimeTable } from '@/api/repository/studio';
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
import { extensionOf, failureText, stageLabel } from '../stages/stageModel';
import { MAX_SOURCES, sharedPeriod, type Missing } from './studioModel';
import { searchNote, useStageSearch, withFound } from '../stages/useStageSearch';
import { unusedValues, useTableRows } from './useTableRows';
import { useTagRows } from './useTagRows';
import dialog from '../shared/Dialog.module.scss';
import { sourceErrorWords } from './sourceErrorText';
import { isCurUserEqualAdmin } from '@/utils';
import list from '../shared/PickList.module.scss';

/** Files listed at once. */
const LISTED_FILES = 200;

export interface AddSourceModalProps {
    sources: readonly StudioSource[];
    /** When the ones that are in have values. */
    ranges: readonly CatalogRange[];
    missing?: Missing;
    onAdd: (aSources: readonly StudioSource[]) => void;
    onClose: () => void;
}

type Picked = { key: string; source: StudioSource; range?: CatalogRange } & (
    | { kind: 'tags'; tag: CatalogTag }
    | { kind: 'tables'; table: TimeTable }
    | { kind: 'files'; file: StageFile }
);
type Period = { range?: CatalogRange; error?: StatementError } | 'reading';

const tableRef = ({ database, user, name }: CatalogTable): StudioTableRef => ({ database, user, table: name });

/** Picks tags, time-ordered tables and stage files to compare (#1610), up to four including the ones already in. */
export const AddSourceModal = ({ sources, ranges, missing = 'all', onAdd, onClose }: AddSourceModalProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const [sKind, setKind] = useState<Picked['kind']>('tags');
    const [sTexts, setTexts] = useState({ tags: '', tables: '', files: '' });
    const [sPicked, setPicked] = useState<readonly Picked[]>([]);
    // Only read the range of a table column or a file once picked.
    const [sPeriods, setPeriods] = useState<Readonly<Record<string, Period | undefined>>>({});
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
        ({ database, user, name }) => !!sBase && isTagSource(sBase) && sBase.database === database && sBase.user === user && sBase.table === name,
    );
    const tables = useTableRows(sTexts.tables);
    const files = useRead('files', async () => {
        const sResult = await listStageFiles();
        if (!sResult.ok) throw new StatementError(sResult.unanswered ? undefined : sResult.reason);
        return sResult.data;
    });

    const { unread = [], cut = [] } = files.data ?? {};
    const search = useStageSearch(cut, sKind === 'files' ? sTexts.files : '', files.data);
    const sIn = new Set(sources.map(baseSourceKey));
    const sCount = sources.length + sPicked.length;
    const sNow = Date.now();
    const rangeOf = ({ key, range }: Picked) => {
        const sPeriod = sPeriods[key];
        return typeof sPeriod === 'object' ? sPeriod.range : range;
    };
    /** Whether a source with these times shares some with the others. */
    const isApart = (aKey: string, aRange?: CatalogRange) => {
        if (missing === 'all' || !aRange) return false;
        const sOthers = [...ranges, ...sPicked.filter(({ key }) => key !== aKey).map(rangeOf)].filter((aOther): aOther is CatalogRange => !!aOther);
        return sOthers.length > 0 && !!sharedPeriod(sOthers, '1h', 'drop').whole && !sharedPeriod([...sOthers, aRange], '1h', 'drop').whole;
    };
    const withState = (aRow: PickRow, aRange?: CatalogRange): PickRow => ({
        ...aRow,
        locked: sCount >= MAX_SOURCES ? t('workspace.studio.most.label', { most: MAX_SOURCES }) : undefined,
        ...(isApart(aRow.key, aRange) ? { note: t('workspace.studio.not-common.label') } : {}),
    });

    const tagOf = (aTable: CatalogTable, tag: CatalogTag): Picked => {
        const source = { ...tableRef(aTable), tag: tag.name };
        return { kind: 'tags', key: sourceKey(source), source, tag, range: tag.rows ? tag.range : undefined };
    };
    const sText = sTexts[sKind].trim().toLowerCase();
    const tableOf = (table: TimeTable): Picked => {
        const sRef = tableRef(table.table);
        const sUnused = sIn.has(baseSourceKey(sRef)) ? unusedValues(sRef, table.values, sources) : [...table.values];
        const sMatched = sText ? sUnused.find((aCol) => aCol.toLowerCase().includes(sText)) : undefined;
        const value = sMatched ?? sUnused[0];
        const source = { ...sRef, time: table.times[0], value };
        return { kind: 'tables', key: sourceKey(source), source, table };
    };
    const fileOf = (file: StageFile): Picked => {
        const source = { stage: file.stage, path: file.path };
        return { kind: 'files', key: sourceKey(source), source, file };
    };
    const rowOf = (aOne: Picked): PickRow => {
        if (aOne.kind === 'tables') {
            const { table, values } = aOne.table;
            const { time, value } = aOne.source;
            const sValue = value ? `${value} (${values.indexOf(value) + 1}/${values.length})` : values.join(', ');
            const detail = `${table.kind} · ${t('dashboard-chart-options.value.label')} ${sValue} · ${t('sql-chart.kind-time.label')} ${time}`;
            return { key: aOne.key, icon: <LuTable size={15} />, name: table.name, detail };
        }
        if (aOne.kind === 'files') {
            const { path, format, size, modified } = aOne.file;
            return { key: aOne.key, icon: icons(extensionOf(path)), name: path, detail: `${format} · ${formatSize(size)} · ${shortTime(modified)}` };
        }
        const { name, rows, range, unit } = aOne.tag;
        const sLast = rows === 0 ? t('workspace.studio.no-values.label') : range && t('workspace.studio.last-value.label', { time: formatAgo(range[1], sNow) });
        return { key: aOne.key, icon: <LuTag size={15} />, name, detail: [sLast, unit].filter(Boolean).join(' · ') };
    };
    /** A tag or file has no list of alternative value columns until described in the comparison. */
    const shown = (aOne: Picked): PickRow => {
        const isIn = aOne.kind === 'tables' ? !aOne.source.value : sIn.has(baseSourceKey(aOne.source));
        const sRow = { ...rowOf(aOne), isIn };
        const sPeriod = sPeriods[aOne.key];
        if (sPeriod === 'reading') return withState({ ...sRow, note: t('workspace.studio.reading-times.label') });
        if (sPeriod?.error) {
            const { text, reason } = sourceErrorWords(sPeriod.error, t, aOne.source);
            return withState({ ...sRow, detail: text, detailTitle: reason, note: t('workspace.studio.not-comparable.label') });
        }
        // there is nothing in it to read
        if (aOne.kind === 'files' && aOne.file.size === 0) return { ...sRow, locked: t('workspace.stages.file.zero.title') };
        if (!sPeriod) return withState(sRow, aOne.range);
        const sRange = sPeriod.range ? formatRange('time', sPeriod.range) : t('workspace.studio.no-values.label');
        const detail = aOne.kind === 'tables' ? `${aOne.table.table.kind} · ${aOne.source.value} · ${sRange}` : sRange;
        return withState({ ...sRow, detail }, sPeriod.range);
    };

    const sFiles = sKind === 'files' ? withFound(files.data?.files ?? [], search.found.filter((aFile): aFile is StageFile => !!aFile.format)).filter(({ stage, path }) => !sText || `${stage}/${path}`.toLowerCase().includes(sText)) : [];
    const groups = (): { title: string; items: Picked[] }[] => {
        if (sKind === 'tags')
            return tags.groups.map(({ table, tags: aTags }) => ({ title: t('workspace.studio.place-table.label', { name: table.name }), items: aTags.map((aTag) => tagOf(table, aTag)) }));
        const sByTitle = new Map<string, Picked[]>();
        const append = (title: string, item: Picked) => {
            const items = sByTitle.get(title) ?? [];
            items.push(item);
            sByTitle.set(title, items);
        };
        if (sKind === 'tables') {
            for (const entry of tables.tables) append(`${entry.table.database}.${entry.table.user}`, tableOf(entry));
        } else {
            for (const file of sFiles.slice(0, LISTED_FILES)) append(t('workspace.studio.place-stage.label', { name: stageLabel(file.stage) }), fileOf(file));
        }
        return [...sByTitle].map(([title, items]) => ({ title, items }));
    };
    const sAll = groups();
    const sListed = new Map(sAll.flatMap(({ items }) => items.map((aOne) => [aOne.key, aOne] as const)));
    // what is picked stays in sight, whatever is searched for
    const sHidden = sPicked.filter(({ kind, key }) => kind === sKind && !sListed.has(key));
    const sGroups = [{ title: t('workspace.studio.picked.title'), items: sHidden }, ...sAll].map(({ title, items }) => ({ title, rows: items.map(shown) }));

    const toggle = (aKey: string) => {
        if (sPicked.some(({ key }) => key === aKey)) return setPicked(sPicked.filter(({ key }) => key !== aKey));
        const sOne = sListed.get(aKey);
        if (!sOne || sCount >= MAX_SOURCES) return;
        setPicked([...sPicked, sOne]);
        const sPeriod = sPeriods[aKey];
        if (sOne.kind === 'tags' || sPeriod === 'reading' || (sPeriod && !sPeriod.error)) return;
        const put = (aPeriod?: Period) => sIsGone.current || setPeriods((aAll) => ({ ...aAll, [aKey]: aPeriod }));
        put('reading');
        describeSource(sOne.source, localZone()).then(
            ({ range }) => put({ range }),
            // As in useRead, a session cancellation is not a server error.
            (aError) => put(aError instanceof StatementError ? { error: aError } : undefined),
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
            if (sText) return <p>{t('workspace.library.add.no-match.message')}</p>;
            return <p>{t(isCurUserEqualAdmin() ? 'workspace.studio.no-tag-table.message' : 'workspace.studio.no-tag-table-allowed.message')}</p>;
        }
        if (sKind === 'tables') {
            if (tables.loading) return <p role="status">{t('workspace.catalog.loading.message')}</p>;
            if (tables.error)
                return (
                    <p role="alert">
                        {t('workspace.catalog.load.error')} {retry(tables.reload)} <span>{tables.error}</span>
                    </p>
                );
            return <p>{t(sText ? 'workspace.catalog.no-tables-match.message' : 'workspace.studio.no-time-table.message')}</p>;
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
    const sCutNote = searchNote(cut, sTexts.files, search, t);
    const sNotes = [t('workspace.studio.source-count.message', { most: MAX_SOURCES, now: sCount })];
    if (sKind === 'tags') {
        if (tags.groups.length && tags.error) sNotes.push(t('workspace.studio.tables-unread.error', { reason: tags.error }));
        if (tags.groups.length && tags.searching) sNotes.push(t('workspace.studio.searching.message'));
        else if (tags.isCut) sNotes.push(t('workspace.studio.more-tags.hint'));
    } else if (sKind === 'files') {
        const count = sFiles.length - LISTED_FILES;
        if (count > 0) sNotes.push(t('workspace.studio.more-files.hint', { count, countText: formatCount(count) }));
        if (sCutNote) sNotes.push(`${cut.map(stageLabel).join(', ')}: ${sCutNote}`);
        for (const { stage, ...failure } of unread) sNotes.push(t('workspace.studio.stage-unread.error', { name: stage, reason: failureText(failure, t) }));
    }
    const sTabs = {
        tags: { label: t('viewer-controls.tags.label'), count: tags.count, search: t('workspace.studio.search-tags.placeholder') },
        tables: { label: t('workspace.catalog.tables.label'), count: tables.count, search: t('workspace.catalog.list-search.placeholder') },
        files: { label: t('workspace.library.add.stages.label'), count: files.data?.files.length, search: t('workspace.library.add.search-stages.placeholder') },
    };

    return (
        <Modal.Root isOpen onClose={onClose} className={`${list.dialog} ${dialog.ground}`} data-testid="studio-add-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.studio.add-source.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={list.head}>
                    <div className={list.segment} role="group" aria-label={t('workspace.library.add.sources.aria-label')}>
                        {(['tags', 'tables', 'files'] as const).map((aKind) => {
                            const { label, count } = sTabs[aKind];
                            return (
                                <button key={aKind} type="button" aria-pressed={aKind === sKind} onClick={() => setKind(aKind)} data-testid={`studio-add-${aKind}`}>
                                    {label} <span>{count === undefined ? '' : formatCount(count)}</span>
                                </button>
                            );
                        })}
                    </div>
                    <label className={list.search}>
                        <LuSearch size={16} aria-hidden />
                        <input
                            key={sKind}
                            type="text"
                            autoFocus
                            value={sTexts[sKind]}
                            placeholder={sTabs[sKind].search}
                            aria-label={sTabs[sKind].search}
                            onChange={(aEvent) => setTexts({ ...sTexts, [sKind]: aEvent.target.value })}
                            data-testid="studio-add-search"
                        />
                    </label>
                </div>
                <PickList
                    label={sTabs[sKind].label}
                    groups={sGroups}
                    picked={sPicked.map(({ key }) => key)}
                    onToggle={toggle}
                    empty={empty()}
                    data-testid="studio-add-list"
                />
                <p className={list.note} role="status">
                    {sNotes.join(' ')}{' '}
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
