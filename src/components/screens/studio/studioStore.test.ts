import { emptySetup, encodeStudio } from './studioModel';
import {
    addSources,
    askStudio,
    changeColumn,
    changeSetup,
    getStudio,
    isStudioChanged,
    loadStudio,
    newStudio,
    openStudio,
    removeSource,
    renameStudio,
    setZoom,
    settleStudio,
} from './studioStore';

const tag = (aTag: string) => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag });
const doc = { id: 'd1', name: 'A.studio', version: 1 };
const content = encodeStudio({ ...emptySetup(), sources: [tag('a')] });

beforeEach(() => newStudio());

it('takes four sources, each once', () => {
    expect(addSources([tag('a'), tag('b'), { ...tag('a'), value: 'V2' }])).toMatchObject({ added: [tag('a'), tag('b')], present: [{ tag: 'a' }], left: [] });
    expect(addSources([tag('c'), tag('d'), tag('e')])).toMatchObject({ added: [tag('c'), tag('d')], left: [tag('e')] });
    removeSource(tag('a'));
    expect(getStudio().setup.sources.map((aSource) => 'tag' in aSource && aSource.tag)).toEqual(['b', 'c', 'd']);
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
