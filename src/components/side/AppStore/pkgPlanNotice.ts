import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import type { TFunction } from 'i18next';
import type { PkgCommandNotice, PkgPlanNotice } from './pkgLifecycle/usePkgCommand';
import type { StrayRemoveNotice } from './pkgLifecycle/useStrayRemove';
import { stepFailureText } from './pkgPlanText';

export function localizePkgCommandNotice(notice: PkgCommandNotice, t: TFunction): { variant: 'warning' | 'success' | 'error'; message: string } {
    switch (notice.kind) {
        case 'pending':
            return { variant: 'warning', message: t('extension-ui.pending.label', { name: notice.name }) };
        case 'check-failed':
            return { variant: 'warning', message: t('extension-ui.check-failed.label') };
        case 'hub-blocked':
            return { variant: 'warning', message: t('pkg-command.hub-blocked.label', { name: notice.name }) };
        case 'running':
            return { variant: 'warning', message: t('pkg-command.running.label', { name: notice.name, amount: notice.amount }) };
        case 'success':
            return { variant: 'success', message: t(`pkg-command.success.${notice.command}.success`, { name: notice.name }) };
        case 'failure':
            return { variant: 'error', message: t(`pkg-command.failure.${notice.command}.error`, { name: notice.name, reason: stepFailureText(notice, t) }) };
    }
}

export function showStrayRemoveNotice(notice: StrayRemoveNotice) {
    switch (notice.kind) {
        case 'not-offered':
            return showTranslatedToast(Toast.warning, t => t('stray-remove.not-offered.label', { dir: notice.dir }));
        case 'removed':
            return showTranslatedToast(Toast.success, t => t('stray-remove.removed.success', { dir: notice.dir }));
        case 'failed':
            return showTranslatedToast(Toast.error, t => t('stray-remove.failed.error', { dir: notice.dir, reason: stepFailureText(notice, t) }));
    }
}

export function showPkgPlanNotice(notice: PkgPlanNotice) {
    if (notice.kind === 'repaired') {
        return showTranslatedToast(Toast.success, t => t('pkg-plan.repair.success', { name: notice.name }));
    }
    if (notice.kind === 'with-dependencies') {
        return showTranslatedToast(Toast.success, t => {
            const result = localizePkgCommandNotice({ ...notice, kind: 'success' }, t).message;
            return t('pkg-plan.with-dependencies.success', { result, count: notice.others });
        });
    }
    const show = notice.kind === 'success' ? Toast.success : notice.kind === 'failure' ? Toast.error : Toast.warning;
    return showTranslatedToast(show, t => localizePkgCommandNotice(notice, t).message);
}
