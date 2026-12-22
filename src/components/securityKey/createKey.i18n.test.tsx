import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { detailFields } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { genKey, getKeyList } from '@/api/repository/key';
import { CreateKey } from './createKey';
import { ClipboardCopy } from '@/utils/ClipboardCopy';

jest.mock('@/api/repository/key', () => ({ genKey: jest.fn(), getKeyList: jest.fn() }));
jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));

const draft = { id: 'draft', type: 'key', path: '', panels: [], range_bgn: '', range_end: '', ...detailFields('CERT') };

function renderForm(initialName?: string) {
    render(
        <TabsTestRoot initialBoards={[draft]}>
            <CreateKey ownerTabId={draft.id} pInitialName={initialName} />
        </TabsTestRoot>
    );
}

test('keeps certificate request fields and the server error in Korean', async () => {
    (genKey as jest.Mock).mockResolvedValue({ success: false, reason: 'MACHCLI-ERR-2025' });
    renderForm();
    fireEvent.change(screen.getByTestId('certificate-name'), { target: { value: 'edge-gw-02' } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('새 인증서')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByTestId('certificate-create-submit')); });
    expect(genKey).toHaveBeenCalledWith({ name: 'edge-gw-02', type: 'ecdsa', notBefore: 0, notAfter: 0, store: true });
    expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('keeps test certificate and key text unchanged after language change', async () => {
    (genKey as jest.Mock).mockResolvedValue({ success: true, id: 5, name: 'edge-gw-02', certificate: 'FAKE CERTIFICATE', privateKey: 'FAKE PRIVATE KEY', serverKey: 'FAKE SERVER KEY' });
    (getKeyList as jest.Mock).mockResolvedValue({ success: true, data: [] });
    renderForm('edge-gw-02');
    await act(async () => { fireEvent.click(screen.getByTestId('certificate-create-submit')); });
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('인증서')).toBeInTheDocument();
    expect(screen.getByText('개인 키')).toBeInTheDocument();
    expect(screen.getByText('서버 키')).toBeInTheDocument();
    expect(screen.getByText('FAKE CERTIFICATE')).toBeInTheDocument();
    expect(screen.getByText('FAKE PRIVATE KEY')).toBeInTheDocument();
    expect(screen.getByText('FAKE SERVER KEY')).toBeInTheDocument();
    const privateKeyBlock = screen.getByText('개인 키').parentElement?.parentElement;
    if (!privateKeyBlock) throw new Error('missing private key block');
    fireEvent.click(within(privateKeyBlock).getByRole('button'));
    expect(ClipboardCopy).toHaveBeenCalledWith('FAKE PRIVATE KEY');
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('translated validation still blocks an invalid certificate name', async () => {
    (genKey as jest.Mock).mockClear();
    renderForm();
    fireEvent.change(screen.getByTestId('certificate-name'), { target: { value: 'Invalid Name' } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('소문자로 시작하고 a-z 0-9 _ . @ -만 사용해야 합니다')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('certificate-create-submit'));
    expect(genKey).not.toHaveBeenCalled();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test.each([true, false])('updates only a local certificate error on language change (local=%s)', async (local) => {
    (genKey as jest.Mock).mockClear().mockResolvedValue(local ? { success: false } : { success: false, reason: 'Failed to issue certificate' });
    renderForm('edge-01');
    await act(async () => { fireEvent.click(screen.getByTestId('certificate-create-submit')); });
    expect(screen.getByText('Failed to issue certificate')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(local ? '인증서를 발급하지 못했습니다' : 'Failed to issue certificate')).toBeInTheDocument();
        expect(screen.getByTestId('certificate-name')).toHaveValue('edge-01');
        expect(genKey).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
