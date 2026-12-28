import { useEffect, useMemo, useRef, useState } from 'react';
import { listImportJobs, recordsImportJobs, type ImportJob } from '@/api/repository/importJobs';
import { StatementError } from '@/api/repository/sysTable';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { useRead } from '../catalog/useRead';
import i18n from '@/i18n';
import { DEFAULT_LANGUAGE } from '@/i18n/languages';
import { goalOf, isLoading, jobStatus, savedRows, sumOf, useImport, type LoadState } from '../import/importStore';
import { say } from '../import/text';
import { groupOf, lookOf, type ShownLoad } from './loadsModel';

const REREAD_MS = 5000;
/** A write of this window's load is on its way. */
const REREAD_DUE_MS = 1000;

const isGoing = ({ status }: Pick<ImportJob, 'status'>) => status === 'running' || status === 'stopping';

const liveSpec = (aSpec: unknown, aLoad: LoadState) => {
    const sBase = aSpec && typeof aSpec === 'object' ? { ...(aSpec as Record<string, unknown>) } : {};
    if (aLoad.cleared) sBase.cleared = aLoad.cleared;
    else delete sBase.cleared;
    if (aLoad.cause) sBase.cause = aLoad.cause;
    else delete sBase.cause;
    return sBase;
};

/** A load of this window as it is now, or how it ended: its row is written only every few seconds, and may miss its end. */
const withLive = (aJob: ImportJob, aLoad: LoadState): ShownLoad => {
    const sSaved = savedRows(aLoad);
    const sRefused = sumOf(aLoad, 'refused');
    const sUnknown = sumOf(aLoad, 'unknown');
    const sRows = { isMine: true, saved: sSaved, left: sumOf(aLoad, 'left'), refused: sRefused, unknown: sUnknown };
    const sSpec = liveSpec(aJob.spec, aLoad);
    if (!isLoading(aLoad))
        return {
            ...aJob,
            ...sRows,
            spec: sSpec,
            look: jobStatus(aLoad),
            message: aLoad.reason && say(aLoad.reason, i18n.getFixedT(DEFAULT_LANGUAGE)),
            finishedAt: aJob.createdAt + aLoad.ms,
        };
    const sDealt = sSaved + sRefused + sUnknown;
    const sSpeed = aLoad.ms ? (sDealt / aLoad.ms) * 1000 : 0;
    return {
        ...aJob,
        ...sRows,
        spec: sSpec,
        look: aLoad.status === 'stopping' ? 'stopping' : 'running',
        isClearing: aLoad.status === 'clearing',
        canStop: aLoad.status === 'running',
        speed: sSpeed || undefined,
        msLeft: sSpeed ? ((aLoad.total - sDealt) / sSpeed) * 1000 : undefined,
        done: sSaved / Math.max(goalOf(aLoad), 1),
        updatedAt: Math.max(aJob.updatedAt, Date.now()),
    };
};

/** The account's recorded loads, newest first: read each time the screen is come back to, and while one goes on. */
export const useLoads = () => {
    const sIsActive = useActiveTabKind() === 'loads';
    const [sTimes, setTimes] = useState(0);
    const sWasActive = useRef(sIsActive);
    useEffect(() => {
        if (sIsActive && !sWasActive.current) setTimes((aTimes) => aTimes + 1);
        sWasActive.current = sIsActive;
    }, [sIsActive]);
    const { data, error, loading, reload } = useRead(recordsImportJobs() ? String(sTimes) : null, async () => {
        const sRead = await listImportJobs();
        if (sRead.status === 'error') throw new StatementError(sRead.reason);
        return { jobs: sRead.status === 'ok' ? sRead.jobs : [], readAt: Date.now() };
    });
    const { load } = useImport();
    const loads = useMemo(
        () =>
            data?.jobs.map(
                (aJob): ShownLoad =>
                    load?.job === aJob.id && (isLoading(load) || isGoing(aJob)) ? withLive(aJob, load) : { ...aJob, look: lookOf(aJob, data.readAt), isMine: false },
            ),
        [data, load],
    );
    const sRow = data?.jobs.find(({ id }) => id === load?.job);
    // the row of this window's load is not in the list yet, or does not tell of its end. One that could not be written is not waited for
    const sIsDue = !!load && !load.unrecorded && (isLoading(load) ? !sRow : !!sRow && isGoing(sRow));
    const sEvery = !loads ? 0 : sIsDue ? REREAD_DUE_MS : loads.some((aLoad) => groupOf(aLoad) === 'going') ? REREAD_MS : 0;
    const sIsReading = useRef(loading);
    sIsReading.current = loading;
    useEffect(() => {
        if (!sEvery || !sIsActive) return;
        const sTimer = setInterval(() => {
            // another read begun before the answer would throw that answer away
            if (!sIsReading.current && document.visibilityState !== 'hidden') reload();
        }, sEvery);
        return () => clearInterval(sTimer);
    }, [sEvery, sIsActive, reload]);
    // an empty list that could not be read again says nothing of whether there is one now
    const sHasFailed = useRef(false);
    if (error || !loading) sHasFailed.current = !!error;
    const sIsUnknown = !!loads && !loads.length && sHasFailed.current;
    return { loads: !recordsImportJobs() ? [] : sIsUnknown ? undefined : loads, error, loading, reload };
};
