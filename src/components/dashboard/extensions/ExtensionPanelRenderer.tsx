import { useTranslation } from 'react-i18next';
import { useCallback, useMemo } from 'react';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { ErrorBoundary, ErrorCard } from '@/design-system/components/ErrorBoundary';
import type { ExtensionPanelContext, ExtensionPanelDefinition, ExtensionSettings, ExtensionSurface } from '@/extensions/types';
import { isPanelDefinition, panelModuleMessage, usePanelModule } from '@/dashboardRuntime/usePanelModule';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';

interface Props {
    board: ExtensionPanelContext['board'];
    panel: ExtensionPanelContext['panel'] & { extension?: { installName?: string; typeId?: string; settings?: ExtensionSettings } };
    surface: ExtensionSurface;
}

function PublishedView({ board, panel, surface, definition: { View } }: Props & { definition: ExtensionPanelDefinition }) {
    const extension = panel.extension;
    const installName = extension?.installName;
    const isSuspended = useCallback(() => !!installName && getRegistryStore(surface).isSuspended(installName), [surface, installName]);
    // A package can never mutate the saved board by writing to a prop, and a parent dashboard redraw keeps the same View element.
    const view = useMemo(() => {
        const settings = JSON.parse(JSON.stringify(extension?.settings ?? {}));
        return <View settings={settings} />;
    }, [View, extension?.settings]);
    return (
        <ExtensionPanelProvider board={board} panel={panel} surface={surface} isSuspended={isSuspended} timeEnabled={surface !== 'preview'}>
            {view}
        </ExtensionPanelProvider>
    );
}

function ExtensionPanelView({ board, panel, surface }: Props) {
    const extension = panel.extension;
    const { t } = useTranslation();
    const { state, retry, ownerKey } = usePanelModule(surface, extension?.installName, extension?.typeId);
    const name = `extension-panel:${panel.id}`;
    if (state.status === 'loading') return <div role="status">{t('extension-ui.loading.label')}</div>;
    if (state.status === 'loaded' && isPanelDefinition(state.definition)) {
        return (
            <ErrorBoundary name={name} variant="unit" resetKeys={[ownerKey, state.url, extension?.settings]}>
                <PublishedView key={JSON.stringify([ownerKey, state.url])} board={board} panel={panel} surface={surface} definition={state.definition} />
            </ErrorBoundary>
        );
    }
    const actions = retry && [{ label: t('extension-ui.retry.label'), testId: 'retry-extension', onClick: retry }];
    return <ErrorCard name={name} variant="unit" title={t('extension-ui.unavailable.label')} message={panelModuleMessage(state)} actions={actions} />;
}

export default function ExtensionPanelRenderer(props: Props) {
    const { installName, typeId } = props.panel.extension ?? {};
    return <ExtensionPanelView key={JSON.stringify([props.surface, installName, typeId])} {...props} />;
}
