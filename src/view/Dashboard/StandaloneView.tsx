import { RecoilRoot } from 'recoil';
import DashboardView from './DashboardView';

export default function StandaloneView() {
    return <RecoilRoot><DashboardView /></RecoilRoot>;
}
