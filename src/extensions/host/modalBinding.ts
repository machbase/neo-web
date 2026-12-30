import type { Modal as HostModal } from '@/design-system/components/Modal';

// The application supplies the translated controls before rendering. Importing them in the SDK
// would pull react-i18next and its translation engine into every extension's dependency graph.
export let getHostModal: () => typeof HostModal;

export function bindHostModal(resolve: () => typeof HostModal): void {
    getHostModal = resolve;
}
