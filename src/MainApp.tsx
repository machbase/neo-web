import { RecoilRoot } from 'recoil';
import { useLocation } from 'react-router-dom';
import { defaultTabStore, TabStoreProvider } from '@/features/tabs/store/TabStoreContext';
import { TabSessionExitBridge } from '@/features/tabs/runtime/TabSessionExitBridge';
import { setMonacoConfig } from './plugin/monaco';
import Home from '@/view/Home/Home';
import RpcProbe from '@/components/rpcProbe/RpcProbe';
import { isRpcProbeRoute } from '@/utils/boardRoute';

setMonacoConfig();

export default function MainApp() {
    const { pathname } = useLocation();
    return (
        <TabStoreProvider store={defaultTabStore}>
            <RecoilRoot>
                <TabSessionExitBridge />
                {isRpcProbeRoute(pathname) ? <RpcProbe /> : <Home />}
            </RecoilRoot>
        </TabStoreProvider>
    );
}
