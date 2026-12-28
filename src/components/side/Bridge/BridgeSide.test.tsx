import i18n from '@/i18n';
// issue #1610 — a subscriber list that fails alone took the subscriber rows away without a word
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getBridge, getSubr } from '@/api/repository/bridge';
import { Toast } from '@/design-system/components';
import { BridgeSide } from './index';

jest.mock('@/api/repository/bridge', () => ({ getBridge: jest.fn(), getSubr: jest.fn(), getSubrItem: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

const ok = (aData: unknown[]) => ({ success: true, data: aData });
const FAILED = { success: false, reason: 'boom', data: [] };
const BRIDGES = [
    { name: 'mq', type: 'mqtt', path: '' },
    { name: 'db', type: 'sqlite', path: '' },
];
const mount = () => act(async () => void render(<TabsTestRoot><BridgeSide /></TabsTestRoot>));
const refresh = () => act(async () => void fireEvent.click(screen.getByTestId('bridge-refresh')));

beforeEach(() => {
    jest.clearAllMocks();
    (getBridge as jest.Mock).mockReset().mockResolvedValue(ok(BRIDGES));
    (getSubr as jest.Mock).mockReset().mockResolvedValue(ok([{ id: 1, name: 'line_a', bridge: 'mq' }]));
});

test("each bridge says its kind in words", async () => {
    await mount();
    expect(screen.getByTestId('bridge-item-mq')).toHaveTextContent('mqMQTT');
    expect(screen.getByTestId('bridge-item-db')).toHaveTextContent('dbSQLite');
});

test('an empty bridge list changes language without another request', async () => {
    (getBridge as jest.Mock).mockResolvedValueOnce(ok([]));
    (getSubr as jest.Mock).mockResolvedValueOnce(ok([]));
    await mount();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('브리지가 없습니다')).toBeInTheDocument();
        expect(getBridge).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('a failed subscriber read keeps the subscriber rows and says so', async () => {
    await mount();
    (getSubr as jest.Mock).mockResolvedValueOnce(FAILED);
    await refresh();
    expect(screen.getByText('line_a')).toBeInTheDocument();
    expect(screen.getByTestId('bridge-load-error')).toHaveTextContent('Not refreshed · Subscribers: boom · as of');

    // and one that answers "none" does remove them
    (getSubr as jest.Mock).mockResolvedValueOnce(ok([]));
    await refresh();
    expect(screen.queryByText('line_a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bridge-load-error')).not.toBeInTheDocument();
});

test('a failed bridge read keeps the whole tree', async () => {
    await mount();
    (getBridge as jest.Mock).mockResolvedValueOnce(FAILED);
    await refresh();
    expect(screen.getByTestId('bridge-item-mq')).toBeInTheDocument();
    expect(screen.getByText('line_a')).toBeInTheDocument();
    expect(screen.getByTestId('bridge-load-error')).toHaveTextContent('Not refreshed · boom · as of');
    // regress SIDE-BRIDGE-003 reads this toast
    expect(Toast.error).toHaveBeenCalledWith('boom', expect.objectContaining({ testId: 'bridge-list-error-toast' }));
});

test.each([
    [true, '구독자를 불러오지 못했습니다'],
    [false, 'Failed to load subscribers'],
])('only the local subscriber failure follows the language (fallback %s)', async (fallbackUsed, message) => {
    (getSubr as jest.Mock).mockResolvedValueOnce({ success: false, reason: 'Failed to load subscribers', data: [], fallbackUsed });
    await mount();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('bridge-load-error')).toHaveTextContent(`구독자: ${message}`);
        expect(getSubr).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('bridge-item-mq')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
