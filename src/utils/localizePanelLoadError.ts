import type en from '@/i18n/locales/en.json';
import type { PanelLoadError } from './CheckDataCompatibility';
import type { PanelValidationIssue } from './panelValidator';

type Translate = (key: string, options?: { value: string }) => string;
const keys = {
    'missing-type': 'missing-type',
    'unknown-chart': 'unknown-chart',
    'missing-field': 'missing-field',
} satisfies Record<PanelValidationIssue['code'], keyof (typeof en)['dashboard-errors']>;

/** Only issues from our validator are local. Plain strings can come from a server. */
export const localizePanelLoadError = (reason: PanelLoadError | string, t: Translate): string => {
    if (typeof reason === 'string') return reason;
    if (reason.kind === 'external') return reason.message;
    return reason.issues.map(({ code, params }) => t(`dashboard-errors.${keys[code]}.error`, params)).join(' ');
};
