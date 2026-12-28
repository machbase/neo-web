import { useCallback, useEffect, useRef, useState } from 'react';
import { startRecording } from '@/api/repository/queryHistory';
import type { SetupFailure, SetupStep } from '@/api/repository/sysTableSetup';
import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';

export interface RecordingStart {
    steps: SetupStep[];
    /** It had stopped, and is checked to go on. */
    again: boolean;
    state: 'running' | 'done' | 'failed';
    failure?: SetupFailure;
}

/** Starts the recording and holds how that went, while the screen shows it. `aOnDone` runs once it records. */
export function useRecordingStart(aActive: boolean, aOnDone: () => void) {
    const [sStart, setStart] = useState<RecordingStart | null>(null);
    const sActive = useRef(aActive);
    sActive.current = aActive;

    // a result is shown once; a failure stays until it is dealt with, unless there is a list to go back to
    useEffect(() => {
        if (!aActive) setStart((aStart) => (aStart?.state === 'done' || (aStart?.state === 'failed' && aStart.again) ? null : aStart));
    }, [aActive]);

    const start = async (aAgain: boolean) => {
        if (sStart?.state === 'running') return;
        const sWasShape = sStart?.failure?.cause === 'shape';
        setStart({ steps: [], again: aAgain, state: 'running' });
        // cancelled with its session: another login reads for itself
        const sResult = await startRecording((aSteps) => setStart({ steps: aSteps, again: aAgain, state: 'running' })).catch(() => undefined);
        if (!sResult) return setStart(null);
        if (sResult.ok) {
            setStart(sActive.current ? { steps: sResult.steps, again: aAgain, state: 'done' } : null);
            return aOnDone();
        }
        setStart({ steps: sResult.steps, again: aAgain, state: 'failed', failure: sResult.failure });
        if (sWasShape && sResult.failure.cause === 'shape') showTranslatedToast(Toast.error, (t) => t('workspace.history-start.still-different.error'));
    };

    return { start: sStart, begin: start, dismiss: useCallback(() => setStart(null), []) };
}
