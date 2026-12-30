import RuntimePanel from '@/components/dashboard/panels/RuntimePanel';
import { publicPanel } from './publicPanel';

export default function PublicPanel(props: any) {
    return <RuntimePanel {...props} {...publicPanel} />;
}
