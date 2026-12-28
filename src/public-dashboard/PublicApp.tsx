import { BoardStartup, useBoardStartup } from '@/dashboardRuntime/boardStartup';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import { PublicRoutes } from './PublicRoutes';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchRollupVersion, getRollupTableList } from './api/repository/machiot';
import { gRollupTableList } from './recoil/recoil';
import { ErrorBoundary, ErrorCard } from '@/design-system/components';
import { useShareAvailability } from '@/hooks/useShareAvailability';

const PublicAppContent = () => {
    const { t } = useTranslation();
    const setRollupTabls = useSetRecoilState(gRollupTableList);

    const startup = useBoardStartup(fetchRollupVersion, getRollupTableList, true, setRollupTabls, null);

    useEffect(() => {
        const originalTitle = document.title;
        document.title = `${originalTitle} - ${t('common-controls.public-view.title')}`;
        return () => {
            document.title = originalTitle;
        };
    }, [t]);

    return (
        <div id="public-app-root">
            {/* Stops a failure here at the public view instead of the app-wide screen, whose "Go to Login"
                means nothing to someone opening a shared link and signs out a viewer who is logged in.
                The card gets the viewport: the root here only takes its content's width. */}
            <ErrorBoundary name="region:public-board" variant="region" fallbackStyle={{ width: '100vw', height: '100vh' }}>
                <BoardStartup.Provider value={startup}><PublicRoutes /></BoardStartup.Provider>
            </ErrorBoundary>
        </div>
    );
};

const PublicApp = () => {
    // A shared board reads `/db/*` without a login, which a server with HTTP token auth on answers with 401
    // (#1576, until #1559). Asked before anything is read: then only this notice, and no board, rollup or
    // license request goes out. Nothing is drawn while asking.
    const { t } = useTranslation();
    const sShareAvailable = useShareAvailability();
    if (sShareAvailable === undefined) return null;
    if (!sShareAvailable) {
        return <ErrorCard name="region:public-board-unavailable" variant="region" title={t('common-controls.public-view-unavailable.error')} message="" fallbackStyle={{ width: '100vw', height: '100vh' }} />;
    }
    return (
        <RecoilRoot>
            <PublicAppContent />
        </RecoilRoot>
    );
};

export default PublicApp;
