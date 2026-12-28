import RuntimePanel from './RuntimePanel';
import { authenticatedPanel } from './authenticatedPanel';

export default function StandalonePanel(props: any) {
    return <RuntimePanel {...props} {...authenticatedPanel('standalone')} />;
}
