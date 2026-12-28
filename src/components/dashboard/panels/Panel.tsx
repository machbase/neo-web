import RuntimePanel from './RuntimePanel';
import EditorPanelHeader from './EditorPanelHeader';
import { authenticatedPanel } from './authenticatedPanel';

export default function Panel(props: any) {
    const surface = props.pIsPreview ? 'preview' : props.pIsView ? 'standalone' : 'main';
    return <RuntimePanel {...props} {...authenticatedPanel(surface)} EditorHeader={props.pIsView || props.pReadOnly ? undefined : EditorPanelHeader} />;
}
