import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { rpcCall, RpcTransportError } from '@/api/repository/rpc';
import RpcProbe from './RpcProbe';

jest.mock('@/api/repository/rpc', () => ({ ...jest.requireActual('@/api/repository/rpc'), rpcCall: jest.fn() }));
jest.mock('@/api/repository/server', () => ({ rpcServerInfoGet: jest.fn(), rpcServerCertificateGet: jest.fn() }));
jest.mock('@/api/repository/session', () => ({ rpcSessionList: jest.fn(), rpcSessionStat: jest.fn(), rpcSessionLimitGet: jest.fn() }));
jest.mock('@/api/repository/proxy', () => ({ rpcProxyList: jest.fn() }));
jest.mock('@/api/repository/service', () => ({ rpcServicePortList: jest.fn() }));

beforeEach(() => { jest.mocked(rpcCall).mockReset(); });

it('translates controls while retaining RPC method, parameters and response', async () => {
    (rpcCall as jest.Mock).mockResolvedValue({ jsonrpc: '2.0', result: { sql: 'SELECT * FROM TAG', message: 'server response' } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RpcProbe />);
        const method = screen.getByPlaceholderText('메서드 (예: bridge.list)');
        const params = screen.getByPlaceholderText('매개변수 (JSON 배열, 예: ["name"])');
        fireEvent.change(method, { target: { value: ' custom.method ' } });
        fireEvent.change(params, { target: { value: '["TQL", 3]' } });
        fireEvent.click(screen.getAllByRole('button', { name: '호출' })[7]);
        await waitFor(() => expect(rpcCall).toHaveBeenCalledWith('custom.method', ['TQL', 3]));
        expect(await screen.findByText(/server response/)).toHaveTextContent('SELECT * FROM TAG');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('reports invalid parameters without sending a request', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RpcProbe />);
        fireEvent.change(screen.getByPlaceholderText('매개변수 (JSON 배열, 예: ["name"])'), { target: { value: '{"name": "SQL"}' } });
        fireEvent.click(screen.getAllByRole('button', { name: '호출' })[7]);
        expect(screen.getByText('매개변수 해석 오류: 매개변수는 JSON 배열이어야 합니다')).toBeInTheDocument();
        expect(rpcCall).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates the missing WebSocket caller only for a local failure and keeps the method and parameters', async () => {
    const raw = '[rpc:lsp.metadata] WebSocket JSON-RPC caller is not registered';
    const params = '[{"language":"sql"}]';
    const call = jest.mocked(rpcCall);
    call.mockImplementationOnce(jest.requireActual('@/api/repository/rpc').rpcCall)
        .mockRejectedValueOnce(new RpcTransportError(raw))
        .mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: raw } });
    render(<RpcProbe />);
    const button = screen.getAllByRole('button', { name: i18n.t('rpc-probe.call.label') }).at(-1)!;
    fireEvent.change(screen.getByDisplayValue('bridge.list'), { target: { value: 'lsp.metadata' } });
    fireEvent.change(screen.getByDisplayValue('[]'), { target: { value: params } });
    fireEvent.click(button);
    await screen.findByText(raw);
    try {
        for (const [lang, text] of Object.entries({ ko: '등록되지 않았습니다', ja: '登録されていません', zh: '未注册' })) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getByText(/\[rpc:lsp\.metadata\]/)).toHaveTextContent(text);
        }
        expect(call).toHaveBeenCalledTimes(1);
        expect(screen.getByDisplayValue(params)).toBeInTheDocument();
        fireEvent.click(button);
        await screen.findByText(raw);
        fireEvent.click(button);
        const response = await screen.findByText(/"code": -32000/);
        expect(JSON.parse(response.textContent!).error.message).toBe(raw);
        expect(call).toHaveBeenCalledTimes(3);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates a serialization failure without changing the exception', async () => {
    (rpcCall as jest.Mock).mockResolvedValue({ jsonrpc: '2.0', result: { toJSON() { throw new Error('RAW: 42'); } } });
    render(<RpcProbe />);
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('rpc-probe.call.label') }).at(-1)!);
    await screen.findByText(/stringify failed: RAW: 42/);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(/문자열 변환 실패: RAW: 42/)).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
