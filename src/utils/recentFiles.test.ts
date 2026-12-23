import { renderHook } from '@testing-library/react';
import { documentLocation, getRecentDocuments, getRecentFiles, recordRecentFile, removeRecentFile, renameRecentFile, restoreRecentFile, useRecentFilesAndDocuments } from './recentFiles';

// jest only lets a mock factory read variables whose name starts with `mock`.
let mockUser = 'sys';
jest.mock('@/utils', () => ({ getUserName: () => mockUser }));

describe('recentFiles', () => {
    beforeEach(() => {
        localStorage.clear();
        mockUser = 'sys';
    });

    it('puts the latest file first and does not repeat it', () => {
        recordRecentFile({ name: 'a.sql', path: '/' });
        recordRecentFile({ name: 'b.tql', path: '/dir/' });
        recordRecentFile({ name: 'a.sql', path: '/' });
        expect(getRecentFiles().map((aFile) => aFile.path + aFile.name)).toEqual(['/a.sql', '/dir/b.tql']);
    });

    it('treats the same name in another folder as another file', () => {
        recordRecentFile({ name: 'a.sql', path: '/one/' });
        recordRecentFile({ name: 'a.sql', path: '/two/' });
        expect(getRecentFiles()).toHaveLength(2);
    });

    it('keeps the eight most recent', () => {
        for (let i = 0; i < 10; i++) recordRecentFile({ name: `f${i}.sql`, path: '/' });
        const sList = getRecentFiles();
        expect(sList).toHaveLength(8);
        expect(sList[0].name).toBe('f9.sql');
        expect(sList.at(-1)?.name).toBe('f2.sql');
    });

    it('removes a file', () => {
        recordRecentFile({ name: 'a.sql', path: '/' });
        recordRecentFile({ name: 'b.sql', path: '/' });
        removeRecentFile({ name: 'a.sql', path: '/' });
        expect(getRecentFiles().map((aFile) => aFile.name)).toEqual(['b.sql']);
    });

    it('puts a removed file back at its place in time, unless it was opened again', () => {
        const sFiles = [3, 2, 1].map((openedAt) => ({ name: `f${openedAt}.sql`, path: '/', openedAt }));
        localStorage.setItem('recentFiles:SYS', JSON.stringify(sFiles));
        removeRecentFile(sFiles[1]);
        restoreRecentFile(sFiles[1]);
        expect(getRecentFiles()).toEqual(sFiles);
        recordRecentFile(sFiles[2]);
        restoreRecentFile(sFiles[2]);
        expect(getRecentFiles().map((aFile) => aFile.name)).toEqual(['f1.sql', 'f3.sql', 'f2.sql']);
        expect(getRecentFiles()[0].openedAt).toBeGreaterThan(1);
    });

    it('keeps each account to its own list', () => {
        recordRecentFile({ name: 'mine.sql', path: '/' });
        mockUser = 'other';
        expect(getRecentFiles()).toEqual([]);
        recordRecentFile({ name: 'theirs.sql', path: '/' });
        mockUser = 'SYS';
        expect(getRecentFiles().map((aFile) => aFile.name)).toEqual(['mine.sql']);
    });

    it('returns the same array until the list changes', () => {
        recordRecentFile({ name: 'a.sql', path: '/' });
        expect(getRecentFiles()).toBe(getRecentFiles());
    });

    it('ignores storage it cannot read', () => {
        localStorage.setItem('recentFiles:SYS', '{not json');
        expect(getRecentFiles()).toEqual([]);
        localStorage.setItem('recentFiles:SYS', JSON.stringify([{ name: 'ok.sql', path: '/', openedAt: 1 }, { name: 42 }, null]));
        expect(getRecentFiles().map((aFile) => aFile.name)).toEqual(['ok.sql']);
    });

    describe('documents of My workspace', () => {
        const daily = documentLocation({ id: 'd1', name: 'daily.sql' });

        it('are kept apart from the files, by their ids', () => {
            recordRecentFile({ name: 'daily.sql', path: '/' });
            recordRecentFile(daily);
            recordRecentFile(documentLocation({ id: 'd2', name: 'daily.sql' }));
            expect(getRecentFiles()).toHaveLength(1);
            expect(getRecentDocuments()).toHaveLength(2);
            // another name, the same document
            recordRecentFile(documentLocation({ id: 'd1', name: 'weekly.sql' }));
            expect(getRecentDocuments().map(({ name }) => name)).toEqual(['weekly.sql', 'daily.sql']);
            removeRecentFile(daily);
            expect(getRecentDocuments().map(({ path }) => path)).toEqual(['workspace:d2']);
            expect(getRecentFiles()).toHaveLength(1);
        });

        it('go by a new name at the place they have', () => {
            const sKept = [
                { ...documentLocation({ id: 'd2', name: 'b.sql' }), openedAt: 5 },
                { ...daily, openedAt: 4 },
            ];
            localStorage.setItem('recentDocuments:SYS', JSON.stringify(sKept));
            renameRecentFile(documentLocation({ id: 'd1', name: 'weekly.sql' }));
            expect(getRecentDocuments()).toEqual([sKept[0], { ...sKept[1], name: 'weekly.sql' }]);
            // one that is not there is not added
            renameRecentFile(documentLocation({ id: 'd3', name: 'c.sql' }));
            expect(getRecentDocuments()).toHaveLength(2);
        });

        it('are listed with the files by when they were opened, eight in all, and put back in their place', () => {
            const at = (openedAt: number, aFile: { name: string; path: string }) => ({ ...aFile, openedAt });
            const sDocument = at(6, daily);
            localStorage.setItem('recentFiles:SYS', JSON.stringify([9, 8, 7, 5, 4, 3, 2, 1].map((i) => at(i, { name: `f${i}.sql`, path: '/' }))));
            localStorage.setItem('recentDocuments:SYS', JSON.stringify([sDocument]));
            const names = () => renderHook(() => useRecentFilesAndDocuments()).result.current.map(({ name }) => name);
            const sListed = ['f9.sql', 'f8.sql', 'f7.sql', 'daily.sql', 'f5.sql', 'f4.sql', 'f3.sql', 'f2.sql'];
            expect(names()).toEqual(sListed);
            removeRecentFile(sDocument);
            expect(names()).not.toContain('daily.sql');
            restoreRecentFile(sDocument);
            expect(names()).toEqual(sListed);
        });
    });
});
