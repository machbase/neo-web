// issue #1610 — one refresh for both lists, a New for each, and each list's own state
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabBoards } from '@/features/tabs/runtime';
import { getKeyList } from '@/api/repository/key';
import { getApiTokens } from '@/api/repository/token';
import { SecurityKeySide } from './index';

jest.mock('@/api/repository/key', () => ({ getKeyList: jest.fn() }));
jest.mock('@/api/repository/token', () => ({ getApiTokens: jest.fn() }));

const TOKEN = { id: 1, name: 'ci', user: 'sys', hint: 'nt_1_ab****cd', notAfter: 4102444800 };
const Kinds = () => <output data-testid="kinds">{useTabBoards().map((aBoard) => aBoard.type).join()}</output>;
const mount = () => act(async () => void render(<TabsTestRoot><SecurityKeySide /><Kinds /></TabsTestRoot>));

beforeEach(() => {
    (getApiTokens as jest.Mock).mockReset().mockResolvedValue({ success: true, data: [TOKEN] });
    (getKeyList as jest.Mock).mockReset().mockResolvedValue({ success: true, data: [] });
});

test('nothing says "none" or counts 0 before the lists are read', async () => {
    (getApiTokens as jest.Mock).mockReturnValue(new Promise(() => undefined));
    (getKeyList as jest.Mock).mockResolvedValue({ success: false, reason: 'boom', data: [] });
    await mount();
    expect(screen.queryByText('No tokens issued')).not.toBeInTheDocument();
    expect(screen.queryByText('No certificates issued')).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.getByTestId('security-certificate-load-error')).toHaveTextContent("Couldn't load · boom");
});

test('one refresh reads both; a failure stays with its own list', async () => {
    await mount();
    expect(screen.getByText('No certificates issued')).toBeInTheDocument();
    (getApiTokens as jest.Mock).mockResolvedValue({ success: false, reason: 'boom', data: [] });
    await act(async () => void fireEvent.click(screen.getByTestId('security-token-refresh')));
    expect(getApiTokens).toHaveBeenCalledTimes(2);
    expect(getKeyList).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('security-token-ci')).toBeInTheDocument();
    expect(screen.getByTestId('security-token-load-error')).toHaveTextContent('Not refreshed · boom · as of');
    expect(screen.queryByTestId('security-certificate-load-error')).not.toBeInTheDocument();
});

test.each([
    ['security-new-token', 'TOKENS', 'token'],
    ['security-new-certificate', 'CERTIFICATES', 'key'],
])('%s, beside its list\'s name, opens a new one without folding the list', async (aTestId, aName, aKind) => {
    await mount();
    const sNew = screen.getByTestId(aTestId);
    const sName = screen.getByRole('button', { name: new RegExp(`^${aName}`) });
    expect(sName).not.toContainElement(sNew);
    expect(sName.compareDocumentPosition(sNew) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // Tab: the name, then +
    await act(async () => void fireEvent.click(sNew));
    expect(screen.getByTestId('kinds').textContent?.split(',')).toContain(aKind);
    expect(sName).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(sName);
    expect(sName).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId(aTestId)).toBeInTheDocument();
});

test('both News stay while the lists are read and when they fail', async () => {
    (getApiTokens as jest.Mock).mockReturnValue(new Promise(() => undefined));
    (getKeyList as jest.Mock).mockResolvedValue({ success: false, reason: 'boom', data: [] });
    await mount();
    expect(screen.getByRole('button', { name: 'New token' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New certificate' })).toBeInTheDocument();
});
