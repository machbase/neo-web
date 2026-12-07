import { useTranslation } from 'react-i18next';
import { Toast } from '@/design-system/components';
import { useState } from 'react';
import type { DiscoveredJob } from '@/extensions/discovery';
import { recoverJob, type RecoveryAction } from '@/extensions/recovery';

export function JobRecovery({ job, refresh }: { job: DiscoveredJob; refresh?: () => void }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const act = async (action: RecoveryAction) => {
        const question = action === 'reset'
            ? 'Confirm the previous executor and its children have stopped. Clear the job record and its temporary files? Published assets and package files will be preserved.'
            : 'Confirm all executors and services have stopped and any interrupted uninstall hook has been checked. Remove the remaining package files and assets?';
        if (action !== 'recheck' && !window.confirm(question)) return;
        setBusy(true);
        try { setMessage(await recoverJob(job, action, action !== 'recheck')); }
        catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            setMessage(reason);
            // Completing uninstall can remove this card during refresh.
            if (action === 'complete-uninstall') Toast.error(reason);
        }
        finally { setBusy(false); refresh?.(); }
    };
    return (
        <div onClick={event => event.stopPropagation()}>
            <span role="status">{message || ('corrupt' in job ? (job.blocked ? job.reason : `Corrupt job · ${job.installName}.json · ${job.reason}`) : `${job.action} · ${job.outcome} · ${job.stage}`)}</span>
            <div className="app-store-item-actions">
                <button disabled={busy} onClick={() => void act('recheck')}>{t('extension-ui.recheck.label')}</button>
                {(!('corrupt' in job) || !job.blocked) && <button disabled={busy} onClick={() => void act('reset')}>{t('extension-ui.reset.label')}</button>}
                {!('corrupt' in job) && job.action === 'uninstall' && <button disabled={busy} onClick={() => void act('complete-uninstall')}>{t('extension-ui.uninstall.label')}</button>}
            </div>
        </div>
    );
}
