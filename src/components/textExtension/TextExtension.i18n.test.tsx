import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { TextExtension } from './TextExtension';

jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => true }));
jest.mock('react-tooltip', () => ({ Tooltip: ({ content }: { content?: string }) => <span>{content}</span> }));
jest.mock('@/components/monaco/MonacoEditor', () => ({ MonacoEditor: ({ pText }: { pText: string }) => <textarea aria-label="editor" value={pText} readOnly /> }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));

it('translates controls while preserving source, generated URL and save behavior', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    try {
        const save = jest.fn();
        const saveAs = jest.fn();
        const board = { ...createNewBoardTab('tab'), path: '/folder/', name: 'sample.html', type: 'html', code: '<p>SELECT * FROM TAG</p>' };
        render(
            <TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}>
                <TextExtension ownerTabId={board.id} pIsActiveTab pLang="html" pCode={board.code} pHandleSaveModalOpen={save} setIsOpenModal={saveAs} />
            </TabsTestRoot>
        );
        expect(screen.getByLabelText('editor')).toHaveValue('<p>SELECT * FROM TAG</p>');
        expect(screen.getByText('코드 실행')).toBeInTheDocument();
        const buttons = screen.getAllByRole('button');
        fireEvent.click(buttons[0]);
        const url = window.location.origin + '/db/tql/folder/sample.html';
        expect(open).toHaveBeenCalledWith(url, url);
        fireEvent.click(buttons[1]);
        fireEvent.click(buttons[2]);
        fireEvent.click(buttons[3]);
        expect(save).toHaveBeenCalledTimes(1);
        expect(saveAs).toHaveBeenCalledWith(true);
        expect(ClipboardCopy).toHaveBeenCalledWith(url);
        expect(screen.getByText('링크 복사')).toBeInTheDocument();
    } finally {
        open.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
