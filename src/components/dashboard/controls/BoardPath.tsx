import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { boardRoute } from '@/utils/boardRoute';
import type { BoardFileError } from '@/dashboardRuntime/boardFile';

export function BoardPath({ View }: { View: React.ComponentType<{ path: string }> }) {
    const { pathname } = useLocation();
    const route = boardRoute(pathname);
    const { t } = useTranslation();
    if (route.kind === 'invalid') return <div role="alert">{t('extension-ui.invalid-path.label')}</div>;
    const path = route.kind === 'other' ? pathname.slice(1) : route.path;
    if (!path) return <BoardHelp />;
    return <View key={path} path={path} />;
}

export function BoardHelp() {
    const { t } = useTranslation();
    return <div><h2>{t('common-controls.public.title')}</h2><p>{t('common-controls.public-help.hint')}</p></div>;
}

export function BoardError({ error }: { error: BoardFileError }) {
    const { t } = useTranslation();
    return <div role="alert" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', position: 'fixed', inset: '16px' }}>
        {error === 'invalid' ? <span data-testid="dashboard-unreadable">{t('dashboard-view.damaged-file.error')}</span>
            : error === 'missing' ? <span data-testid="dashboard-not-found">{t('dashboard-errors.not-found.error')}</span>
            : <span data-testid="dashboard-load-error">{t('open-file-error.open-failed.error')}</span>}
    </div>;
}
