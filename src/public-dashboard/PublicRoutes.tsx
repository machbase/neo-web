import { useTranslation } from 'react-i18next';
import { Routes as Switch, Route } from 'react-router-dom';
import DashboardView from './components/Dashboard/DashboardView';

export const PublicRoutes = () => {
    const { t } = useTranslation();
    return (
        <Switch>
            <Route path="/*" element={<DashboardView />} />
            
            <Route path="/" element={
                <div style={{ 
                    display: 'flex', 
                    justifyContent: 'center', 
                    alignItems: 'center', 
                    height: '100vh',
                    background: 'var(--neo-bg-primary, #1e1e1e)',
                    color: 'var(--neo-text-primary, #fff)'
                }}>
                    <div style={{ textAlign: 'center' }}>
                        <h2>{t('common-controls.public.title')}</h2>
                        <p>{t('common-controls.public-help.hint')}</p>
                    </div>
                </div>
            } />
        </Switch>
    );
};