import { RegistryStore } from '@/extensions/registryStore';
import { requestRegistry } from '@/extensions/registryQuery';
import type { ExtensionSurface } from '@/extensions/base/types';

const authenticated = () => requestRegistry('authenticated');
const main = new RegistryStore('main', authenticated);
const standalone = new RegistryStore('standalone', authenticated);
const publicView = new RegistryStore('public', () => requestRegistry('public'));

export function getRegistryStore(surface: ExtensionSurface): RegistryStore {
    if (surface === 'public') return publicView;
    if (surface === 'standalone') return standalone;
    return main;
}
