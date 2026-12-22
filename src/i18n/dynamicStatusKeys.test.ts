import en from './locales/en.json';
import ko from './locales/ko.json';
import type { AppFrameFailure } from '@/components/appView/useAppFrameHealth';
import type { CatalogState } from '@/components/side/AppStore/catalogState';
import type { DataViewerHandoffError } from '@/components/dataViewer/handoffError';

// Exhaustive records make a newly added state a type error until its translations are checked.
const frameFailures: Record<AppFrameFailure, true> = { timeout: true, resource: true, blank: true };
const catalogStates: Record<Exclude<CatalogState, 'online'>, true> = { offline: true, failed: true };
const viewerErrors: Record<Extract<DataViewerHandoffError, { kind: 'viewer' }>['key'], true> = {
    'valid-range': true,
    'open-analyzer-failed': true,
};

it.each([['English', en], ['Korean', ko]] as const)('provides all dynamic status messages in %s', (_language, resource) => {
    for (const failure of Object.keys(frameFailures) as AppFrameFailure[]) {
        expect(resource['app-frame'][failure].title).toEqual(expect.any(String));
        expect(resource['app-frame'][failure].description).toEqual(expect.any(String));
    }
    for (const state of Object.keys(catalogStates) as Array<keyof typeof catalogStates>) {
        expect(resource['catalog-status'][state].message).toEqual(expect.any(String));
    }
    for (const key of Object.keys(viewerErrors) as Array<keyof typeof viewerErrors>) {
        expect(resource['viewer-controls'][key].error).toEqual(expect.any(String));
    }
});
