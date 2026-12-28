import i18n from '@/i18n';
// issue #1570 F-103 — a failed reference list read left an empty panel with no word of it, and a
// Quick install the server refused ({success:false, reason}) produced no toast at all.

jest.mock('@/api/repository/api', () => ({ getReferenceList: jest.fn(), postFileList: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/utils/UpdateTree', () => ({ TreeFetchDrilling: jest.fn(() => Promise.resolve({ tree: {} })) }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() } }));
jest.mock('./RefeList', () => ({ __esModule: true, default: ({ pValue }: any) => <div data-testid="ref-group">{pValue.label}</div> }));

import { renderHook, act, render, screen, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { RecoilRoot, useRecoilState } from 'recoil';
import { ReferenceSide } from './index';
import { fetchReferences, useQuickInstall } from './referenceActions';
import { getReferenceList, postFileList } from '@/api/repository/api';
import { gSelectedExtension } from '@/recoil/recoil';
import { getFiles } from '@/api/repository/fileTree';
import { Toast } from '@/design-system/components';

const LIST = { success: true, data: { refs: [{ label: 'REFERENCES', items: [] }, { label: 'SDK', items: [] }] } };
const NETWORK = Object.assign(new Error('Network Error'), { isAxiosError: true, name: 'AxiosError' });
const HTTP500 = { status: 500, statusText: 'Internal Server Error', headers: {}, data: { success: false, reason: 'refs unavailable' } };

beforeEach(() => jest.clearAllMocks());

describe('fetchReferences', () => {
    it.each([
        ['network failure', NETWORK, 'Network Error'],
        ['HTTP 500', HTTP500, 'refs unavailable'],
    ])('%s is an error, not an empty list', async (_label, aRes, aReason) => {
        (getReferenceList as jest.Mock).mockResolvedValue(aRes);
        await expect(fetchReferences()).rejects.toThrow(aReason);
    });
    it('a list still loads', async () => {
        (getReferenceList as jest.Mock).mockResolvedValue(LIST);
        await expect(fetchReferences()).resolves.toHaveLength(2);
    });
});

describe('ReferenceSide', () => {
    it('translates an empty reference list after the first read', async () => {
        (getReferenceList as jest.Mock).mockResolvedValueOnce({ success: true, data: { refs: [] } });
        render(<ReferenceSide />);
        expect(await screen.findByText('No references')).toBeInTheDocument();
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByText('참고 자료가 없습니다')).toBeInTheDocument();
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it('translates only a missing reference list reason on retry', async () => {
        const reason = 'Failed to load the reference list.';
        (getReferenceList as jest.Mock).mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: false, reason });
        render(<ReferenceSide />);
        expect(await screen.findByTestId('reference-load-error')).toHaveTextContent(reason);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByTestId('reference-load-error')).toHaveTextContent('참고 자료 목록을 불러오지 못했습니다.');
            await act(async () => { fireEvent.click(screen.getByTestId('reference-load-error-retry')); });
            expect(screen.getByTestId('reference-load-error')).toHaveTextContent(reason);
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it('shows the failure with a retry that loads the list', async () => {
        (getReferenceList as jest.Mock).mockResolvedValueOnce(HTTP500).mockResolvedValue(LIST);
        await act(async () => {
            render(<ReferenceSide />);
        });
        expect(screen.getByTestId('reference-load-error')).toHaveTextContent("Couldn't load · refs unavailable");

        await act(async () => {
            fireEvent.click(screen.getByTestId('reference-load-error-retry'));
        });
        expect(screen.queryByTestId('reference-load-error')).not.toBeInTheDocument();
        expect(screen.getAllByTestId('ref-group')).toHaveLength(2);
    });
});

describe('Quick install', () => {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(RecoilRoot, null, children);
    const install = async () => {
        (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
        const { result } = renderHook(() => useQuickInstall(), { wrapper });
        await act(async () => {
            await result.current.install({ title: 'Tutorials', type: 'url', address: 'https://github.com/machbase/neo-tutorials' } as any);
        });
    };

    it('translates a clone refusal without a server reason', async () => {
        (postFileList as jest.Mock).mockResolvedValue({ success: false });
        await i18n.changeLanguage('ko');
        try {
            await install();
            expect(Toast.error).toHaveBeenCalledWith('빠른 설치 실패: 복제하지 못했습니다.', { content: expect.anything() });
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it('a refused clone tells the user why', async () => {
        (postFileList as jest.Mock).mockResolvedValue({ success: false, reason: 'authentication required: Repository not found.' });
        await install();
        expect(Toast.error).toHaveBeenCalledWith('Quick install failed: authentication required: Repository not found.', { content: expect.anything() });
        expect(Toast.success).not.toHaveBeenCalled();
    });

    it('a clone that succeeds still says where it went', async () => {
        (postFileList as jest.Mock).mockResolvedValue({ success: true });
        await install();
        expect(Toast.success).toHaveBeenCalledWith('Creating in neo-tutorials folder', { content: expect.anything() });
        expect(Toast.error).not.toHaveBeenCalled();
    });

    it.each([
        ['still on the panel it was started from', 'REFERENCE', 'EXPLORER'],
        ['on another panel by then', 'TIMER', 'TIMER'],
        ['with the panel closed by then', '', ''],
    ])('a clone that ends %s', async (_label, aPanelMeanwhile, aExpected) => {
        let sFinish: (aResult: unknown) => void = () => undefined;
        (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
        (postFileList as jest.Mock).mockReturnValue(new Promise((resolve) => (sFinish = resolve)));
        const { result } = renderHook(() => ({ quick: useQuickInstall(), panel: useRecoilState(gSelectedExtension) }), { wrapper });
        act(() => result.current.panel[1]('REFERENCE'));
        let sInstall: Promise<void> = Promise.resolve();
        await act(async () => {
            sInstall = result.current.quick.install({ title: 'Tutorials', type: 'url', address: 'https://github.com/machbase/neo-tutorials' });
        });
        expect(postFileList).toHaveBeenCalledTimes(1);
        act(() => result.current.panel[1](aPanelMeanwhile));
        await act(async () => {
            sFinish({ success: true });
            await sInstall;
        });
        expect(result.current.panel[0]).toBe(aExpected);
        expect(Toast.success).toHaveBeenCalled();
    });
});
