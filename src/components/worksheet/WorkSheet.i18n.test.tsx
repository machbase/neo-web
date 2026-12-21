import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { WorkSheet } from './WorkSheet';

jest.mock('./WorkSheetEditor', () => ({ WorkSheetEditor: ({ pData }: any) => <div>{pData.contents}</div> }));
jest.mock('@/components/database/targetDatabase', () => ({ useTabTargetDatabase: () => ({ databases: [], targetDatabase: null, setTargetDatabase: jest.fn(), reload: jest.fn() }), TargetDatabaseChip: () => null }));
jest.mock('../modal/TimeZoneModal', () => ({ TimeZoneModal: () => null }));

it('shows a Korean error while preserving the other cell and cancelled deletion', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const sheet = [null, { id: 'sql-1', contents: 'SELECT * FROM TAG' }];
        render(<RecoilRoot><WorkSheet pIsActiveTab pId="sheet" pSheet={sheet} pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} /></RecoilRoot>);
        expect(screen.getByText('이 셀을 불러올 수 없습니다.')).toBeInTheDocument();
        expect(screen.getByText(/셀이 null이며 올바른 셀이 아닙니다/)).toBeInTheDocument();
        expect(screen.getByText('SELECT * FROM TAG')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '셀 삭제' }));
        const dialog = screen.getByTestId('worksheet-delete-cell-dialog');
        fireEvent.click(within(dialog).getByTestId('cancel'));
        expect(screen.getByText('이 셀을 불러올 수 없습니다.')).toBeInTheDocument();
        expect(screen.getByText('SELECT * FROM TAG')).toBeInTheDocument();
        expect(sheet).toEqual([null, { id: 'sql-1', contents: 'SELECT * FROM TAG' }]);
    } finally {
        log.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
