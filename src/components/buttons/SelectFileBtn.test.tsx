// r19 (issue-1544): the "Select file" dialog listed `?filter=*.<type>` from the server, which is case-sensitive,
// so a non-hidden `X.TQL` was missing. The list is now fetched unfiltered and narrowed client-side without case.

import { render, screen, fireEvent } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { gRecentModalPath } from '@/recoil/fileTree';
import { SelectFileBtn } from './SelectFileBtn';
import { getFileList } from '@/api/repository/api';

jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(),
}));

/** The server's listing, its `?filter=*.<ext>` applied the way the server does it: case-sensitive, folders kept (measured). */
const serverListing = (aChildren: any[]) => (aFilter: string) => {
    const sExt = /^\?filter=\*\.(.+)$/.exec(aFilter ?? '')?.[1];
    const sChildren = sExt ? aChildren.filter((aC) => aC.isDir || aC.name.endsWith('.' + sExt)) : aChildren;
    return Promise.resolve({ success: true, data: { isDir: true, children: sChildren } });
};
const listRequestFilters = () => (getFileList as jest.Mock).mock.calls.map((aCall) => aCall[0]);

describe('SelectFileBtn — type list (r19)', () => {
    beforeEach(() => jest.clearAllMocks());

    it('lists X.TQL (case variant) with a.tql and folders; no ?filter= on the list request', async () => {
        (getFileList as jest.Mock).mockImplementation(
            serverListing([
                { name: 'sub', isDir: true, type: 'dir', lastModifiedUnixMillis: 0, size: 0 },
                { name: 'X.TQL', isDir: false, type: '.TQL', lastModifiedUnixMillis: 0, size: 1 },
                { name: 'a.tql', isDir: false, type: '.tql', lastModifiedUnixMillis: 0, size: 1 },
                { name: 'q.sql', isDir: false, type: '.sql', lastModifiedUnixMillis: 0, size: 1 },
            ])
        );
        render(
            <RecoilRoot>
                <SelectFileBtn pType="tql" pCallback={jest.fn()} />
            </RecoilRoot>
        );
        fireEvent.click(screen.getByText('Select file'));
        expect(await screen.findByText('X.TQL')).toBeInTheDocument();
        expect(screen.getByText('a.tql')).toBeInTheDocument();
        expect(screen.getByText('sub')).toBeInTheDocument();
        expect(screen.queryByText('q.sql')).toBeNull();
        expect(listRequestFilters().length).toBeGreaterThan(0);
        expect(listRequestFilters().every((aF) => !String(aF).includes('?filter='))).toBe(true);
    });
});

it('translates the picker while returning the original path and mixed-case filename', async () => {
    const i18n = (await import('@/i18n')).default;
    const { act } = await import('@testing-library/react');
    const callback = jest.fn();
    (getFileList as jest.Mock).mockImplementation(serverListing([{ name: 'X.TQL', isDir: false, type: '.TQL', lastModifiedUnixMillis: 0, size: 1 }]));
    render(<RecoilRoot initializeState={({ set }) => set(gRecentModalPath, "/factory/")}><SelectFileBtn pType="tql" pCallback={callback} /></RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByText('파일 선택'));
        expect(await screen.findByText('X.TQL')).toBeInTheDocument();
        expect(screen.getByText('마지막 수정')).toBeInTheDocument();
        fireEvent.click(screen.getByText('X.TQL'), { detail: 1 });
        fireEvent.click(screen.getByText('확인'));
        expect(callback).toHaveBeenCalledWith('factory/X.TQL');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates file modification time on language change without changing the selected path', async () => {
    const i18n = (await import('@/i18n')).default;
    const { act } = await import('@testing-library/react');
    const callback = jest.fn();
    const item = { name: 'X.TQL', isDir: false, type: '.TQL', lastModifiedUnixMillis: Date.now() - 120_000, size: 42 };
    (getFileList as jest.Mock).mockImplementation(serverListing([item]));
    render(<RecoilRoot initializeState={({ set }) => set(gRecentModalPath, '/factory/')}><SelectFileBtn pType="tql" pCallback={callback} /></RecoilRoot>);
    try {
        fireEvent.click(screen.getByText('Select file'));
        expect(await screen.findByText('2min ago')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('2분 전')).toBeInTheDocument();
        fireEvent.click(screen.getByText('X.TQL'), { detail: 1 });
        fireEvent.click(screen.getByText('확인'));
        expect(callback).toHaveBeenCalledWith('factory/X.TQL');
        expect(item.size).toBe(42);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
