import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { enteredFormulaErrorDetails } from '@/utils/fileRequestResult';

export const showFormulaError = (response: unknown) => {
    const details = enteredFormulaErrorDetails(response);
    showTranslatedToast(Toast.error, t => {
        const prefix = t('panel-block.formula-invalid.error');
        if (!details) return prefix;
        return `${prefix} ${details.fallbackUsed ? t('line-chart.load-failed.error') : details.reason}`;
    }, { testId: 'dashboard-panel-editor-toast' });
};
