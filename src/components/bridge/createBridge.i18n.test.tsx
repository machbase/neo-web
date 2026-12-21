import { act, fireEvent, render, screen } from '@testing-library/react';
import { detailFields } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { bridgeServerName, genBridge, getBridge } from '@/api/repository/bridge';
import { CreateBridge } from './createBridge';

jest.mock('@/api/repository/bridge', () => ({
    bridgeServerName: jest.fn((name: string) => name.trim().toLowerCase()),
    genBridge: jest.fn(),
    getBridge: jest.fn(),
}));

const draft = { id: 'draft', type: 'bridge', path: '', panels: [], range_bgn: '', range_end: '', ...detailFields('BRIDGE') };

test.each([true, false])('updates only an app-generated bridge error (local=%s)', async local => {
    jest.mocked(genBridge).mockClear().mockResolvedValue(local ? { success: false } as never : { success: false, reason: 'Failed to create bridge' } as never);
    render(<TabsTestRoot initialBoards={[draft]}><CreateBridge ownerTabId={draft.id} /></TabsTestRoot>);
    fireEvent.change(screen.getByTestId('bridge-name'), { target: { value: 'my_bridge' } });
    fireEvent.change(screen.getByTestId('bridge-path'), { target: { value: 'tcp://host:1883' } });
    await act(async () => { fireEvent.click(screen.getByTestId('bridge-create-submit')); });
    expect(screen.getByText('Failed to create bridge')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(local ? '브리지를 만들지 못했습니다' : 'Failed to create bridge')).toBeInTheDocument();
        expect(screen.getByTestId('bridge-path')).toHaveValue('tcp://host:1883');
        expect(genBridge).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('uses the active language for completion and list-refresh toasts after switching mid-request', async () => {
    jest.mocked(bridgeServerName).mockImplementation((name: string) => name.trim().toLowerCase());
    jest.mocked(genBridge).mockReset().mockResolvedValue({ success: true } as never);
    let resolveList!: (value: unknown) => void;
    jest.mocked(getBridge).mockReset().mockReturnValue(new Promise(resolve => { resolveList = resolve; }) as never);
    const successSpy = jest.spyOn(Toast, 'success').mockImplementation(() => '' as never);
    const errorSpy = jest.spyOn(Toast, 'error').mockImplementation(() => '' as never);
    try {
        render(<TabsTestRoot initialBoards={[draft]}><CreateBridge ownerTabId={draft.id} /></TabsTestRoot>);
        fireEvent.change(screen.getByTestId('bridge-name'), { target: { value: 'Demo' } });
        fireEvent.change(screen.getByTestId('bridge-path'), { target: { value: 'tcp://host:1883' } });
        fireEvent.click(screen.getByTestId('bridge-create-submit'));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { resolveList({ success: false, reason: '', data: [] }); });
        expect(errorSpy).toHaveBeenCalledWith('브리지를 불러오지 못했습니다', expect.objectContaining({ id: 'bridge-list' }));
        expect(successSpy).toHaveBeenCalledWith("브리지 'demo'을(를) 만들었습니다", expect.objectContaining({ id: 'bridge-create' }));
        const notices = render(<div>
            {errorSpy.mock.calls[0][1]?.content ?? errorSpy.mock.calls[0][0]}
            {successSpy.mock.calls[0][1]?.content ?? successSpy.mock.calls[0][0]}
        </div>);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(notices.container).toHaveTextContent("Bridge 'demo' created");
        expect(notices.container).toHaveTextContent('Failed to load bridges');
        expect(genBridge).toHaveBeenCalledTimes(1);
    } finally {
        successSpy.mockRestore();
        errorSpy.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
