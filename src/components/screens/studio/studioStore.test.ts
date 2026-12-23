import { emptySetup, encodeStudio } from './studioModel';
import {
    addSources,
    askStudio,
    changeColumn,
    changeColumnAt,
    changeSetup,
    getStudio,
    getStudioDraftId,
    getStudioUncertainNames,
    isStudioChanged,
    isStudioUncertainDoc,
    loadStudio,
    markStudioUncertainDoc,
    markStudioUncertainName,
    newStudio,
    openStudio,
    removeSource,
    removeSourceAt,
    renameStudio,
    resolveSource,
    setZoom,
    settleStudio,
} from './studioStore';

const tag = (aTag: string, aValue?: string) => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag, ...(aValue ? { value: aValue } : {}) });
const doc = { id: 'd1', name: 'A.studio', version: 1 };
const content = encodeStudio({ ...emptySetup(), sources: [tag('a')] });

beforeEach(() => newStudio());

it('takes four sources, allows distinct value columns of the same source, and deduplicates exact matches', () => {
    expect(addSources([tag('a', 'V1'), tag('b'), tag('a', 'V1'), tag('a', 'V2')])).toMatchObject({
        added: [tag('a', 'V1'), tag('b'), tag('a', 'V2')],
        present: [tag('a', 'V1')],
        left: [],
    });
    // Adding unresolved base duplicate is treated as already present
    expect(addSources([tag('a')])).toMatchObject({ added: [], present: [tag('a')], left: [] });
    expect(addSources([tag('c'), tag('d')])).toMatchObject({ added: [tag('c')], left: [tag('d')] });
    removeSource(tag('a', 'V1'));
    expect(getStudio().setup.sources).toEqual([tag('b'), tag('a', 'V2'), tag('c')]);
});

it('remaps diff indices on source removal and prevents duplicate column collisions', () => {
    addSources([tag('a', 'V1'), tag('b', 'V1'), tag('c', 'V1')]);
    changeSetup({ diff: { left: 2, right: 1, metric: 'max' } });
    expect(getStudio().setup.diff).toEqual({ left: 2, right: 1, metric: 'max' });
    // Removing index 0 shifts left/right down by 1
    removeSourceAt(0);
    expect(getStudio().setup.diff).toEqual({ left: 1, right: 0, metric: 'max' });
    // Removing one of the diff endpoints clears custom diff back to default
    removeSourceAt(0);
    expect(getStudio().setup.diff).toBeUndefined();

    newStudio();
    addSources([tag('a', 'V1'), tag('a', 'V2')]);
    // Changing index 1 to V1 would collide with index 0 — ignored
    changeColumnAt(1, { value: 'V1' });
    expect(getStudio().setup.sources[1].value).toBe('V2');
    // Changing index 1 to V3 works
    changeColumnAt(1, { value: 'V3' });
    expect(getStudio().setup.sources[1].value).toBe('V3');

    // Resolving an unresolved duplicate removes the redundant slot and remaps diff cleanly
    newStudio();
    addSources([tag('a'), tag('a', 'V1'), tag('b', 'V1')]);
    changeSetup({ diff: { left: 2, right: 1, metric: 'max' } });
    resolveSource(tag('a'), { value: 'V1' });
    expect(getStudio().setup.sources).toEqual([tag('a', 'V1'), tag('b', 'V1')]);
    expect(getStudio().setup.diff).toEqual({ left: 1, right: 0, metric: 'max' });
});

it('tracks per-draft uncertain names and ignores stale settleStudio after switching drafts', () => {
    addSources([tag('a')]);
    const sFirstDraft = getStudioDraftId();
    markStudioUncertainName('Report.studio', sFirstDraft);
    markStudioUncertainDoc(doc, sFirstDraft);
    expect(getStudioUncertainNames()).toEqual(['Report.studio']);
    expect(isStudioUncertainDoc(doc)).toBe(true);

    newStudio();
    expect(getStudioDraftId()).not.toBe(sFirstDraft);
    expect(getStudioUncertainNames()).toEqual([]);
    expect(isStudioUncertainDoc(doc)).toBe(false);
    expect(settleStudio(doc, content, sFirstDraft)).toBe(false);
    expect(getStudio().doc).toBeUndefined();
});

it('knows what is not saved, and does not count the part looked at', () => {
    loadStudio(doc, content);
    setZoom([1, 2]);
    expect(isStudioChanged(getStudio())).toBe(false);
    changeColumn(tag('a'), { value: 'V2' });
    expect(getStudio().zoom).toEqual([1, 2]);
    expect(isStudioChanged(getStudio())).toBe(true);
    changeSetup({ period: '6h' });
    expect(getStudio().zoom).toBeUndefined();
    settleStudio({ ...doc, version: 2 }, encodeStudio(getStudio().setup));
    expect(isStudioChanged(getStudio())).toBe(false);
});

it('asks before a document takes the place of changes', () => {
    addSources([tag('z')]);
    openStudio(doc, content);
    expect(getStudio()).toMatchObject({ asked: { doc }, setup: { sources: [tag('z')] } });
    askStudio(undefined);
    newStudio();
    openStudio(doc, content);
    expect(getStudio()).toMatchObject({ doc, setup: { sources: [tag('a')] } });
    // the version that is here already keeps its changes
    changeSetup({ period: '6h' });
    openStudio(doc, content);
    expect(getStudio()).toMatchObject({ doc, setup: { period: '6h' } });
    expect(getStudio().asked).toBeUndefined();
});

it('follows its document to another name, and past a version it has not seen only by asking', () => {
    loadStudio(doc, content);
    renameStudio({ ...doc, name: 'B.studio', version: 2 });
    expect(getStudio().doc).toEqual({ id: 'd1', name: 'B.studio', version: 2 });
    renameStudio({ ...doc, name: 'C.studio', version: 4 });
    expect(getStudio().doc).toEqual({ id: 'd1', name: 'C.studio', version: 2 });
    renameStudio({ ...doc, id: 'other', version: 3 });
    expect(getStudio().doc?.id).toBe('d1');
});

it('comes back after a reload of the page, for the same account only', () => {
    loadStudio(doc, content);
    changeSetup({ period: '24h' });
    const reload = () => {
        let sAgain: ReturnType<typeof getStudio>;
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            sAgain = require('./studioStore').getStudio();
        });
        return sAgain!;
    };
    expect(reload()).toMatchObject({ doc, setup: { period: '24h', sources: [tag('a')] } });
    const sKept = JSON.parse(sessionStorage.getItem('neo.studio')!);
    sessionStorage.setItem('neo.studio', JSON.stringify({ ...sKept, user: 'someone else' }));
    expect(reload()).toEqual({ setup: emptySetup() });
});
