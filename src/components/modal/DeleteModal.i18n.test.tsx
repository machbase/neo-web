import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { gDeleteFileList } from '@/recoil/fileTree';
import { FileType, FileTreeType, Type } from '@/utils/fileTreeParser';
import { DeleteModal } from './DeleteModal';

const file = { name: 'A.SQL', path: '/', type: Type.FILE } as FileType;
const folder = { name: 'docs', path: '/', type: Type.DIRECTORY, dirs: [] } as FileTreeType;
const changeLanguage = (language: string) => act(async () => { await i18n.changeLanguage(language); });

const showDelete = (target: FileType | FileTreeType, selected?: (FileType | FileTreeType)[]) => {
    const callback = jest.fn();
    render(
        <RecoilRoot initializeState={({ set }) => set(gDeleteFileList, selected as any)}>
            <DeleteModal setIsOpen={jest.fn()} pFileInfo={target} pCallback={callback} />
        </RecoilRoot>
    );
    return callback;
};

it('shows the unmodified file name and passes the original delete choice in Korean', async () => {
    try {
        await changeLanguage('ko');
        const callback = showDelete(file);
        expect(screen.getByText('A.SQL')).toBeInTheDocument();
        expect(screen.getByTestId('file-delete-dialog')).toHaveTextContent('선택한 파일 1개를 삭제하시겠습니까? (A.SQL)');
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('file-delete-confirm'));
        expect(callback).toHaveBeenCalledWith(false);
    } finally {
        await changeLanguage('en');
    }
});

it('keeps a folder name that looks like a file and the recursive-delete choice', async () => {
    try {
        await changeLanguage('ko');
        const callback = showDelete({ ...folder, name: 'Docs.SQL' });
        expect(screen.getByText('Docs.SQL')).toBeInTheDocument();
        expect(screen.getByTestId('file-delete-dialog')).toHaveTextContent('선택한 폴더 1개를 삭제하시겠습니까? (Docs.SQL)');
        fireEvent.click(screen.getByRole('checkbox', { name: '하위 항목도 함께 삭제' }));
        fireEvent.click(screen.getByTestId('file-delete-confirm'));
        expect(callback).toHaveBeenCalledWith(true);
    } finally {
        await changeLanguage('en');
    }
});

it('counts a file and a folder once each even when the context item is a separate copy', async () => {
    const selected = [file, folder];
    const callback = showDelete({ ...file }, selected);
    try {
        const dialog = screen.getByTestId('file-delete-dialog');
        expect(dialog).toHaveTextContent('Are you sure you want to delete these 2 selected items? (A.SQL, docs)');
        await changeLanguage('ko');
        expect(dialog).toHaveTextContent('선택한 항목 2개를 삭제하시겠습니까? (A.SQL, docs)');
        fireEvent.click(screen.getByRole('checkbox', { name: '하위 항목도 함께 삭제' }));
        await changeLanguage('en');
        expect(screen.getByRole('checkbox')).toBeChecked();
        fireEvent.click(screen.getByTestId('file-delete-confirm'));
        expect(callback).toHaveBeenCalledWith(true);
        expect(selected).toEqual([file, folder]);
    } finally {
        await changeLanguage('en');
    }
});

it('includes an unselected context item and distinguishes equal names in different paths', () => {
    showDelete({ ...folder, name: file.name, path: '/other/' }, [file]);
    expect(screen.getByTestId('file-delete-dialog')).toHaveTextContent('Are you sure you want to delete these 2 selected items? (A.SQL, A.SQL)');
});

it.each([
    { target: file, second: 'a.sql', type: 'files', korean: '파일' },
    { target: folder, second: 'docs3', type: 'folders', korean: '폴더' },
])('uses the plural prompt for multiple $type', async ({ target, second, type, korean }) => {
    showDelete({ ...target, name: second }, [target]);
    try {
        const dialog = screen.getByTestId('file-delete-dialog');
        const names = `(${target.name}, ${second})`;
        expect(dialog).toHaveTextContent(`Are you sure you want to delete these 2 ${type}? ${names}`);
        await changeLanguage('ko');
        expect(dialog).toHaveTextContent(`선택한 ${korean} 2개를 삭제하시겠습니까? ${names}`);
    } finally {
        await changeLanguage('en');
    }
});
