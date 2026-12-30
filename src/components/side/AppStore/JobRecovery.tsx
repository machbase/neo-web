import { useTranslation } from 'react-i18next';
import { Toast } from '@/design-system/components';
import { useState } from 'react';
import type { DiscoveredJob } from '@/extensions/discovery';
import { canContinueUpdate } from '@/extensions/jobs';
import { packageSession } from '@/extensions/packageSession';
import { FAILED_JOB_PREFIX, recoverJob, type RecoveryAction } from '@/extensions/recovery';

export function JobRecovery({ job, refresh }: { job: DiscoveredJob; refresh?: (removed?: string) => void }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const act = async (action: RecoveryAction) => {
        const question = action === 'continue-update'
            ? 'Confirm the previous executor has stopped. Continue the copied update and run the remaining package steps?'
            : action === 'reset'
            ? 'Confirm the previous executor and its children have stopped. Clear the job record and its temporary files? Published assets and package files will be preserved.'
            : 'Confirm all executors and services have stopped and any interrupted uninstall hook has been checked. Remove the remaining package files and assets?';
        if (action !== 'recheck' && !window.confirm(question)) return;
        setBusy(true);
        const session = job.session ?? packageSession();
        let removed: string | undefined;
        try {
            const message = await recoverJob(job, action, action !== 'recheck', () => { removed = job.installName; });
            setMessage(message);
            // A completed re-check removes the job controls on the next catalog refresh.
            if (session === packageSession() && action === 'recheck' && message.startsWith(FAILED_JOB_PREFIX)) {
                Toast.error(message);
            }
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            setMessage(reason);
            // Recovery can remove this card during refresh.
            if (session === packageSession() && (action === 'complete-uninstall' || action === 'continue-update')) Toast.error(reason);
        } finally {
            setBusy(false);
            if (session === packageSession()) refresh?.(removed);
        }
    };
    return (
        <div onClick={event => event.stopPropagation()}>
            <span role="status">{message || ('corrupt' in job ? (job.blocked ? job.reason : `Corrupt job · ${job.installName}.json · ${job.reason}`) : `${job.action} · ${job.outcome} · ${job.stage}`)}</span>
            <div className="app-store-item-actions">
                <button disabled={busy} onClick={() => void act('recheck')}>{t('extension-ui.recheck.label')}</button>
                {(!('corrupt' in job) || !job.blocked) && <button disabled={busy} onClick={() => void act('reset')}>{t('extension-ui.reset.label')}</button>}
                {!('corrupt' in job) && canContinueUpdate(job) && (
                    <button disabled={busy} onClick={() => void act('continue-update')}>{t('extension-ui.continue-update.label')}</button>
                )}
                {!('corrupt' in job) && job.action === 'uninstall' && <button disabled={busy} onClick={() => void act('complete-uninstall')}>{t('extension-ui.uninstall.label')}</button>}
            </div>
        </div>
    );
}
