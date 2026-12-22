import type { TFunction } from 'i18next';

// Create and detail must always describe the same behavior.
export const continueOnErrorText = (t: TFunction) => ({
    title: t('timer-ui.continue-on-error.label'),
    description: t('timer-ui.continue-on-error.description'),
});

export const timerStateLabel = (word: string, t: TFunction) => {
    switch (word) {
        case 'STOP': return t('timer-ui.state.stop.label');
        case 'RUNNING': return t('timer-ui.state.running.label');
        case 'STARTING': return t('timer-ui.state.starting.label');
        case 'FAILED': return t('timer-ui.state.failed.label');
        default: return word;
    }
};
