import { dashboardPanels } from '@/components/dashboard/extensions/dashboardPanels';

export const extensionPoints = { [dashboardPanels.id]: dashboardPanels } as const;
