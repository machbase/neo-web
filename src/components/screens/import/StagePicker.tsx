import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuSearch } from 'react-icons/lu';
import { lastLoadOf, listImportJobs, type ImportJob } from '@/api/repository/importJobs';
import { listStageFiles, type StageFile, type StageFiles, type StageResult } from '@/api/repository/stages';
import { Button, Modal } from '@/design-system/components';
import { TaggedText } from '@/i18n/TaggedText';
import icons from '@/utils/icons';
import { formatClock, useShortTime } from '@/utils/shortTime';
import { formatSize } from '../history/historyModel';
import { PickList, type PickRow } from '../shared/PickList';
import { StageModal } from '../shared/StageModal';
import { extensionOf, failureText, stageLabel } from '../stages/stageModel';
import { searchNote, useStageSearch, withFound } from '../stages/useStageSearch';
import { importFormatOf, stageSourceOf, type StageSource } from './source';
import { count } from './text';
import dialog from '../shared/Dialog.module.scss';
import list from '../shared/PickList.module.scss';

/** Rows drawn at once: the rest is found by searching. */
const SHOWN_ROWS = 200;

const keyOf = ({ stage, path }: Pick<StageFile, 'stage' | 'path'>) => `${stage}/${path}`;

export interface StagePickerProps {
    /** Ticked when it opens: the files that are chosen now. */
    chosen: readonly StageSource[];
    /** Files of this computer are chosen: these take their place. */
    replaces: boolean;
    onChoose: (aFiles: StageSource[]) => void;
    onClose: () => void;
}

/** Files of a stage to import (#1610): of one stage and one format, as they go into one table and are read one way. */
export const StagePicker = ({ chosen, replaces, onChoose, onClose }: StagePickerProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const [sStages, setStages] = useState<StageResult<StageFiles>>();
    const [sJobs, setJobs] = useState<readonly ImportJob[]>([]);
    const [sPicked, setPicked] = useState<readonly string[]>(() => chosen.map(keyOf));
    const [sQuery, setQuery] = useState('');
    const [sIsRegistering, setIsRegistering] = useState(false);

    const sIsLive = useRef(true);
    const load = async () => {
        setStages(undefined);
        const sResult = await listStageFiles(importFormatOf).catch(() => undefined);
        if (sResult && sIsLive.current) setStages(sResult);
    };
    useEffect(() => {
        sIsLive.current = true;
        void load();
        // what was loaded before is only a note on the rows: they do not wait for it
        void listImportJobs()
            .then((aRead) => sIsLive.current && aRead.status === 'ok' && setJobs(aRead.jobs))
            .catch(() => undefined);
        return () => {
            sIsLive.current = false;
        };
    }, []);

    const { unread, cut } = sStages?.ok ? sStages.data : { unread: [], cut: [] };
    const search = useStageSearch(cut, sQuery, sStages);

    if (sIsRegistering)
        return (
            <StageModal
                pOnClose={() => setIsRegistering(false)}
                pOnDone={() => {
                    setIsRegistering(false);
                    void load();
                }}
            />
        );

    const sFiles = withFound(
        sStages?.ok ? sStages.data.files : [],
        search.found.flatMap((aFile) => {
            const format = importFormatOf(aFile.path);
            return format ? [{ ...aFile, format }] : [];
        }),
    );
    const sChosen = sFiles.filter((aFile) => sPicked.includes(keyOf(aFile)));
    const sFirst = sChosen[0];
    const sText = sQuery.trim().toLowerCase();
    // a picked file stays in sight whatever is searched for
    const sFound = sFiles.filter(
        (aFile) => sPicked.includes(keyOf(aFile)) || `${aFile.path}\n${stageLabel(aFile.stage)}\n${aFile.format}`.toLowerCase().includes(sText),
    );
    const sShown = [...sFound].sort((a, b) => Number(sPicked.includes(keyOf(b))) - Number(sPicked.includes(keyOf(a)))).slice(0, SHOWN_ROWS);
    const sMore = sFound.length - sShown.length;

    const loadedText = (aTime: number) =>
        new Date(aTime).toDateString() === new Date().toDateString()
            ? t('workspace.import.picker.loaded-today.label', { time: formatClock(aTime) })
            : t('workspace.import.picker.loaded.label', { time: shortTime(aTime) });
    const row = (aFile: StageFile): PickRow => {
        const sLoad = lastLoadOf(sJobs, aFile.stage, aFile.path);
        return {
            key: keyOf(aFile),
            icon: icons(extensionOf(aFile.path)),
            name: aFile.path,
            detail: `${aFile.format} · ${formatSize(aFile.size)} · ${shortTime(aFile.modified)}`,
            note: sLoad ? loadedText(sLoad.createdAt) : undefined,
            locked:
                sFirst && sFirst.stage !== aFile.stage
                    ? t('workspace.import.picker.other-stage.label')
                    : sFirst && sFirst.format !== aFile.format
                      ? t('workspace.import.picker.other-format.label')
                      : undefined,
        };
    };
    const sGroups = [...new Set(sFiles.map(({ stage }) => stage))].map((aStage) => ({
        title: stageLabel(aStage),
        rows: sFound.filter((aFile) => aFile.stage === aStage && sShown.includes(aFile)).map(row),
    }));

    const none = () => {
        if (!sStages) return <p role="status">{t('workspace.import.picker.loading.message')}</p>;
        if (!sStages.ok)
            return (
                <p role="alert">
                    {t('workspace.import.picker.unavailable.error')} <span>{failureText(sStages, t)}</span>
                </p>
            );
        return <p>{sText ? t('workspace.import.picker.no-match.message') : t('workspace.import.picker.empty.message')}</p>;
    };
    const sNote = searchNote(cut, sQuery, search, t);

    return (
        <Modal.Root isOpen onClose={onClose} className={`${list.dialog} ${dialog.ground}`} data-testid="import-stage-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.import.choose-stage.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={list.head}>
                    <label className={list.search}>
                        <LuSearch size={16} aria-hidden />
                        <input
                            type="text"
                            autoFocus
                            value={sQuery}
                            placeholder={t('workspace.import.picker.search.placeholder')}
                            aria-label={t('workspace.import.picker.search.placeholder')}
                            onChange={(aEvent) => setQuery(aEvent.target.value)}
                            data-testid="import-stage-search"
                        />
                    </label>
                </div>
                <PickList
                    label={t('workspace.import.picker.list.aria-label')}
                    groups={sGroups}
                    picked={sPicked}
                    onToggle={(aKey) => setPicked(sPicked.includes(aKey) ? sPicked.filter((aOther) => aOther !== aKey) : [...sPicked, aKey])}
                    empty={none()}
                    data-testid="import-stage-list"
                />
                {sMore > 0 ? <p className={list.note}>{t('workspace.import.picker.more.message', { count: sMore, countText: count(sMore) })}</p> : null}
                {sNote ? <p className={list.note}>{`${cut.map(stageLabel).join(', ')}: ${sNote}`}</p> : null}
                {unread.map(({ stage, ...failure }) => (
                    <p key={stage} className={list.note} role="alert">
                        {t('workspace.import.picker.unread.error', { stage: stageLabel(stage), reason: failureText(failure, t) })}
                    </p>
                ))}
                {sStages?.ok ? (
                    <p className={list.note}>
                        {replaces && sChosen.length ? `${t('workspace.import.picker.replaces.message')} ` : ''}
                        <TaggedText
                            i18nKey="workspace.import.picker.rule.hint"
                            values={{}}
                            components={{
                                register: (
                                    <button type="button" className={list.link} onClick={() => setIsRegistering(true)} data-testid="import-stage-register" />
                                ),
                            }}
                        />
                    </p>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Button
                    disabled={!sChosen.length}
                    onClick={() => {
                        onChoose(sChosen.map(stageSourceOf));
                        onClose();
                    }}
                    data-testid="import-stage-confirm"
                >
                    {sChosen.length ? t('workspace.import.picker.confirm.label', { count: sChosen.length }) : t('workspace.import.choose.label')}
                </Button>
            </Modal.Footer>
        </Modal.Root>
    );
};
