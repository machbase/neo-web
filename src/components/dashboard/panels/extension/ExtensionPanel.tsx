import { useTranslation } from 'react-i18next';
import { useMemo } from 'react';
import { ErrorBoundary, ErrorCard } from '@/design-system/components/ErrorBoundary';
import type { ExtensionPanelContext, ExtensionPanelDefinition, ExtensionSettings, ExtensionSurface } from '@/extensions/types';
import { host, isPanelDefinition, panelContext, panelModuleMessage, usePanelModule } from '../../extensions/usePanelModule';
import { usePanelTime } from '../../extensions/usePanelTime';

interface Props {
    board: ExtensionPanelContext['board'];
    panel: ExtensionPanelContext['panel'] & { extension?: { installName?: string; typeId?: string; settings?: ExtensionSettings } };
    surface: ExtensionSurface;
}

function PublishedView({ board, panel, surface, definition: { View } }: Props & { definition: ExtensionPanelDefinition }) {
    const time = usePanelTime(panel.id, surface === 'preview');
    const extension = panel.extension;
    // A package can never mutate the saved board by writing to a prop.
    const settings = useMemo(() => JSON.parse(JSON.stringify(extension?.settings ?? {})), [extension?.settings]);
    return <View settings={settings} context={panelContext(board, panel, surface)} time={time} host={host} />;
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

export default function ExtensionPanel(props: Props) {
    const { installName, typeId } = props.panel.extension ?? {};
    return <ExtensionPanelView key={JSON.stringify([props.surface, installName, typeId])} {...props} />;
}
