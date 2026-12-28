import { addImportJob, updateImportJob, type ImportJob } from '@/api/repository/importJobs';

/**
 * Writes a load's record (#1610) behind it, one write at a time: while one is on its way only the latest state is kept
 * for the next. `aOnWrite` is told why a write did not go through, or nothing when it did.
 */
export const createRecorder = (aEvery: number, aOnWrite: (aReason?: string) => void) => {
    let sIsIn = false;
    let sIsBusy = false;
    let sNext: ImportJob | undefined;
    let sWrittenAt = 0;
    const write = async () => {
        if (sIsBusy) return;
        sIsBusy = true;
        while (sNext) {
            const sJob = sNext;
            sNext = undefined;
            sWrittenAt = Date.now();
            const sReason = await (sIsIn ? updateImportJob(sJob) : addImportJob(sJob));
            if (!sReason) sIsIn = true;
            aOnWrite(sReason);
        }
        sIsBusy = false;
    };
    return {
        put: (aJob: ImportJob) => {
            sNext = aJob;
            void write();
        },
        /** It has been a while since the last write. */
        isDue: () => Date.now() - sWrittenAt >= aEvery,
    };
};
