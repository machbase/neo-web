import { carryDraft, changeDraft, clearDrafts, dropDraft, readDraft, settleDraft } from './drafts';

const sDoc = { id: 'd1', version: 2, content: 'A' };
let mockUser = 'SYS';
jest.mock('@/api/repository/sysTable', () => ({ accountName: () => mockUser }));
beforeEach(() => {
    mockUser = 'SYS';
    clearDrafts();
});

it('keeps what was typed until it is as saved again', () => {
    changeDraft(sDoc, 'AB');
    expect(readDraft('d1')).toEqual({ base: 2, text: 'AB' });
    changeDraft(sDoc, 'A');
    expect(readDraft('d1')).toBeUndefined();
});

it('stays on the version it was made from when a newer one comes', () => {
    changeDraft(sDoc, 'AB');
    changeDraft({ ...sDoc, version: 3, content: 'C' }, 'ABC');
    expect(readDraft('d1')).toEqual({ base: 2, text: 'ABC' });
});

it('goes on from a saved version with what was typed meanwhile, and from a new name', () => {
    changeDraft(sDoc, 'AB');
    settleDraft('d1', 3, 'AB');
    expect(readDraft('d1')).toBeUndefined();
    changeDraft(sDoc, 'ABC');
    settleDraft('d1', 3, 'AB');
    expect(readDraft('d1')).toEqual({ base: 3, text: 'ABC' });
    carryDraft('d1', 4);
    expect(readDraft('d1')?.base).toBe(4);
    // another version came in between
    carryDraft('d1', 6);
    expect(readDraft('d1')?.base).toBe(4);
    dropDraft('d1');
    expect(readDraft('d1')).toBeUndefined();
});

it('is not shown to another account, and is there when its own is back', () => {
    changeDraft(sDoc, 'AB');
    mockUser = 'DEMO';
    expect(readDraft('d1')).toBeUndefined();
    mockUser = 'SYS';
    expect(readDraft('d1')?.text).toBe('AB');
});
