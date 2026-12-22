import type { Issue } from '@/utils/domainIssue';

export type PanelValidationIssue = Issue<'missing-type'> | Issue<'unknown-chart' | 'missing-field', { value: string }>;

/** English diagnostics remain available to logging and existing non-UI callers. */
export function panelDiagnostic(issue: PanelValidationIssue): string {
    switch (issue.code) {
        case 'missing-type': return 'Missing required field: type';
        case 'unknown-chart': return `Unknown chart type: '${issue.params.value}'`;
        case 'missing-field': return `Missing required field with no default: ${issue.params.value}`;
    }
}

export class PanelValidationError extends Error {
    constructor(readonly issues: PanelValidationIssue[]) {
        super(issues.map(panelDiagnostic).join(' '));
        this.name = 'PanelValidationError';
    }
}

export interface PanelValidationResult {
    panel: any;
    repaired: boolean;
    repairedKeys: string[];
    errors: string[];
    issues: PanelValidationIssue[];
    valid: boolean;
}

export interface RequiredKeyDef {
    key: string;
    default?: any;
    defaultFactory?: () => any;
}
