import { panelSpec, type PanelFamily } from '@/utils/dashboardTypes/panelSpecs';

export type EditorPanelDefinition =
    | { family: 'extension'; editor: 'module'; validateBlocks: false }
    | { family: 'tql'; editor: 'query'; validateBlocks: false }
    | { family: 'series' | 'text' | 'geomap'; editor: 'rows'; validateBlocks: true };

const editorByFamily = {
    extension: { family: 'extension', editor: 'module', validateBlocks: false },
    tql: { family: 'tql', editor: 'query', validateBlocks: false },
    geomap: { family: 'geomap', editor: 'rows', validateBlocks: true },
    text: { family: 'text', editor: 'rows', validateBlocks: true },
    series: { family: 'series', editor: 'rows', validateBlocks: true },
} as const satisfies Record<PanelFamily, EditorPanelDefinition>;

export function editorFor(type: string): EditorPanelDefinition {
    return editorByFamily[panelSpec(type)?.family ?? 'series'];
}
