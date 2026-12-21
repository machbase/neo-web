import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { detailFields } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { genSubr, getBridge } from '@/api/repository/bridge';
import { CreateSubr } from './createSubr';

jest.mock('@/api/repository/bridge', () => ({ genSubr: jest.fn(), getBridge: jest.fn(), getSubr: jest.fn() }));
jest.mock('@/components/buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));
jest.mock('@/components/buttons/OpenFileBtn', () => ({ OpenFileBtn: () => null }));

const draft = { id: 'draft', type: 'subscriber', path: '', panels: [], range_bgn: '', range_end: '', ...detailFields('SUBR'), code: { bridge: { name: 'BridgeA', type: 'mqtt', path: '' }, subr: {} } };

function renderForm() {
    render(
        <TabsTestRoot initialBoards={[draft]}>
            <CreateSubr ownerTabId={draft.id} pInit={draft.code} />
        </TabsTestRoot>
    );
}

test('Korean form keeps subscriber fields, descriptor and server error unchanged', async () => {
    (genSubr as jest.Mock).mockResolvedValue({ success: false, reason: 'MACHCLI-ERR-2025' });
    (getBridge as jest.Mock).mockResolvedValue({ success: false });
    renderForm();
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('구독자')).toBeInTheDocument();
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'MySubscriber' } });
    fireEvent.change(inputs[1], { target: { value: 'sensor/+/data' } });
    fireEvent.change(inputs[2], { target: { value: 'FACTORY.TAG' } });
    await act(async () => { fireEvent.click(screen.getByText('만들기')); });
    expect(genSubr).toHaveBeenCalledWith(expect.objectContaining({ name: 'MySubscriber', bridge: 'BridgeA', topic: 'sensor/+/data', task: 'db/append/FACTORY.TAG:json' }));
    expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('Korean destination selector sends the original TQL script path', async () => {
    (genSubr as jest.Mock).mockResolvedValue({ success: false, reason: 'MACHCLI-ERR-2025' });
    (getBridge as jest.Mock).mockResolvedValue({ success: false });
    renderForm();
    await act(async () => { await i18n.changeLanguage('ko'); });
    const selector = within(screen.getByTestId('subscriber-destination-kind'));
    fireEvent.click(selector.getByTestId('trigger'));
    fireEvent.click(selector.getByTestId('option-TQL%20Script'));
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'MySubscriber' } });
    fireEvent.change(inputs[1], { target: { value: 'sensor/+/data' } });
    fireEvent.change(inputs[2], { target: { value: '/jobs/MyTask.tql' } });
    await act(async () => { fireEvent.click(screen.getByText('만들기')); });
    expect(genSubr).toHaveBeenCalledWith(expect.objectContaining({ name: 'MySubscriber', topic: 'sensor/+/data', task: '/jobs/MyTask.tql' }));
    await act(async () => { await i18n.changeLanguage('en'); });
});

test.each([true, false])('updates only an app-generated subscriber failure (local=%s)', async (local) => {
    (genSubr as jest.Mock).mockClear().mockResolvedValue(local ? { success: false } : { success: false, reason: 'Failed to create subscriber' });
    (getBridge as jest.Mock).mockResolvedValue({ success: false });
    renderForm();
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'MySubscriber' } });
    fireEvent.change(inputs[1], { target: { value: 'sensor/+/data' } });
    fireEvent.change(inputs[2], { target: { value: 'FACTORY.TAG' } });
    await act(async () => { fireEvent.click(screen.getByText('Create')); });
    expect(screen.getByText('Failed to create subscriber')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(local ? '구독자를 만들지 못했습니다' : 'Failed to create subscriber')).toBeInTheDocument();
        expect(inputs[1]).toHaveValue('sensor/+/data');
        expect(genSubr).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
